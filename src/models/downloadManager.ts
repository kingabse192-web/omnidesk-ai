import fs from 'fs';
import path from 'path';
import { parseGGUFHeader } from './gguf';
import { resolveAppDataDir } from '../storage/appDataStore';
import { outboundNetworkController } from '../security/networkPolicy';

export interface DownloadJob {
  id: string;
  repoId: string;
  filename: string;
  downloadUrl: string;
  targetPath: string;
  partPath: string;
  status: 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled';
  progressPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  remainingSeconds: number | null;
  startedAt: number;
  completedAt?: number;
  error?: string;
}

class DownloadManager {
  private jobs: Map<string, DownloadJob> = new Map();
  private abortControllers: Map<string, AbortController> = new Map();
  private lastBytesMap: Map<string, { bytes: number; timestamp: number }> = new Map();
  private modelsDir: string;
  private onModelCompletedCallback?: (modelInfo: any) => void;

  constructor() {
    this.modelsDir = path.join(resolveAppDataDir(), 'models');
    if (!fs.existsSync(this.modelsDir)) {
      fs.mkdirSync(this.modelsDir, { recursive: true });
    }
  }

  public setModelsDir(dir: string): void {
    this.modelsDir = path.resolve(dir);
    if (!fs.existsSync(this.modelsDir)) {
      fs.mkdirSync(this.modelsDir, { recursive: true });
    }
  }

  public setOnModelCompleted(cb: (modelInfo: any) => void) {
    this.onModelCompletedCallback = cb;
  }

  public getModelsDir(): string {
    return this.modelsDir;
  }

  public isPathInsideManagedModelsDir(targetPath: string): boolean {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedRoot = path.resolve(this.modelsDir);
    return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
  }

  public getJobs(): DownloadJob[] {
    return Array.from(this.jobs.values()).map(job => ({ ...job }));
  }

  public getJob(id: string): DownloadJob | undefined {
    const job = this.jobs.get(id);
    return job ? { ...job } : undefined;
  }

  public async startDownload(params: {
    repoId: string;
    filename: string;
    downloadUrl?: string;
    targetDir?: string;
  }): Promise<DownloadJob> {
    const { repoId, filename } = params;
    const safeFilename = path.basename(filename);
    const downloadId = `dl_${repoId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${safeFilename.replace(/[^a-zA-Z0-9._-]/g, '_')}`;

    const existing = this.jobs.get(downloadId);
    if (existing && existing.status === 'downloading') {
      return existing;
    }

    const targetDir = params.targetDir ? path.resolve(params.targetDir) : this.modelsDir;
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }

    const finalPath = path.join(targetDir, safeFilename);
    const partPath = path.join(targetDir, `${safeFilename}.part`);

    if (fs.existsSync(finalPath) && (!existing || existing.status !== 'failed')) {
      const stats = fs.statSync(finalPath);
      if (stats.size > 1024) {
        const job: DownloadJob = {
          id: downloadId,
          repoId,
          filename: safeFilename,
          downloadUrl: params.downloadUrl || `https://huggingface.co/${repoId}/resolve/main/${safeFilename}`,
          targetPath: finalPath,
          partPath,
          status: 'completed',
          progressPercent: 100,
          downloadedBytes: stats.size,
          totalBytes: stats.size,
          speedBytesPerSec: 0,
          remainingSeconds: 0,
          startedAt: Date.now(),
          completedAt: Date.now(),
        };
        this.jobs.set(downloadId, job);
        return job;
      }
    }

    const downloadUrl = params.downloadUrl || `https://huggingface.co/${repoId}/resolve/main/${safeFilename}`;
    outboundNetworkController.assertAllowed({
      category: 'model_download',
      url: downloadUrl,
      method: 'GET',
    });

    const initialBytes = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;

    const job: DownloadJob = {
      id: downloadId,
      repoId,
      filename: safeFilename,
      downloadUrl,
      targetPath: finalPath,
      partPath,
      status: 'downloading',
      progressPercent: 0,
      downloadedBytes: initialBytes,
      totalBytes: 0,
      speedBytesPerSec: 0,
      remainingSeconds: null,
      startedAt: Date.now(),
    };

    this.jobs.set(downloadId, job);
    this.lastBytesMap.set(downloadId, { bytes: initialBytes, timestamp: Date.now() });

    this.executeStreamingDownload(job, initialBytes);

    return job;
  }

  private async executeStreamingDownload(job: DownloadJob, resumeOffset: number) {
    const controller = new AbortController();
    this.abortControllers.set(job.id, controller);

    try {
      const headers: Record<string, string> = {
        'User-Agent': 'OmniDesk-AI/2.0-Downloader',
      };

      if (resumeOffset > 0) {
        headers['Range'] = `bytes=${resumeOffset}-`;
      }

      const response = await fetch(job.downloadUrl, {
        headers,
        signal: controller.signal,
      });

      if (!response.ok && response.status !== 206) {
        throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      }

      const contentLengthHeader = response.headers.get('content-length');
      const contentRangeHeader = response.headers.get('content-range');

      let totalBytes = 0;
      if (contentRangeHeader) {
        const match = contentRangeHeader.match(/\/(\d+)/);
        if (match) totalBytes = parseInt(match[1], 10);
      } else if (contentLengthHeader) {
        totalBytes = parseInt(contentLengthHeader, 10) + (response.status === 206 ? resumeOffset : 0);
      }

      // If server returned 200 instead of 206, restart cleanly at 0
      const effectiveResume = response.status === 206 ? resumeOffset : 0;
      if (effectiveResume === 0 && resumeOffset > 0) {
        job.downloadedBytes = 0;
      }
      job.totalBytes = totalBytes || job.downloadedBytes;

      const fileStream = fs.createWriteStream(job.partPath, {
        flags: effectiveResume > 0 ? 'a' : 'w',
      });

      if (!response.body) {
        throw new Error('Response body is null');
      }

      const reader = response.body.getReader();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        if (value) {
          fileStream.write(Buffer.from(value));
          job.downloadedBytes += value.length;

          const now = Date.now();
          const last = this.lastBytesMap.get(job.id);
          if (last && now - last.timestamp >= 500) {
            const timeDiffSec = (now - last.timestamp) / 1000;
            const bytesDiff = job.downloadedBytes - last.bytes;
            job.speedBytesPerSec = Math.round(bytesDiff / timeDiffSec);

            if (job.totalBytes > 0) {
              job.progressPercent = Math.min(100, Math.round((job.downloadedBytes / job.totalBytes) * 1000) / 10);
              const remainingBytes = job.totalBytes - job.downloadedBytes;
              if (job.speedBytesPerSec > 0) {
                job.remainingSeconds = Math.round(remainingBytes / job.speedBytesPerSec);
              }
            }

            this.lastBytesMap.set(job.id, { bytes: job.downloadedBytes, timestamp: now });
          }
        }
      }

      await new Promise<void>((resolve, reject) => {
        fileStream.on('error', reject);
        fileStream.end(() => resolve());
      });

      // Validate GGUF magic header before finalizing
      const fd = fs.openSync(job.partPath, 'r');
      const magicBuf = Buffer.alloc(4);
      fs.readSync(fd, magicBuf, 0, 4, 0);
      fs.closeSync(fd);
      if (magicBuf.toString('ascii') !== 'GGUF') {
        throw new Error('Downloaded file is not a valid GGUF binary (missing GGUF magic header).');
      }

      if (fs.existsSync(job.partPath)) {
        fs.renameSync(job.partPath, job.targetPath);
      }

      job.status = 'completed';
      job.progressPercent = 100;
      job.completedAt = Date.now();
      job.speedBytesPerSec = 0;
      job.remainingSeconds = 0;

      if (fs.existsSync(job.targetPath)) {
        const stats = fs.statSync(job.targetPath);
        job.totalBytes = stats.size;
        job.downloadedBytes = stats.size;

        try {
          const rfd = fs.openSync(job.targetPath, 'r');
          const headerBuffer = Buffer.alloc(Math.min(stats.size, 32768));
          fs.readSync(rfd, headerBuffer, 0, headerBuffer.length, 0);
          fs.closeSync(rfd);

          const modelInfo = parseGGUFHeader(headerBuffer, job.filename, job.targetPath, stats.size);
          if (modelInfo && this.onModelCompletedCallback) {
            this.onModelCompletedCallback(modelInfo);
          }
        } catch (err: any) {
          console.warn('[DownloadManager] GGUF header parse warning on completed file:', err.message);
        }
      }
    } catch (err: any) {
      if (err.name === 'AbortError') {
        if (job.status !== 'paused') {
          job.status = 'cancelled';
        }
      } else {
        job.status = 'failed';
        job.error = err.message || 'Download error';
      }
      job.speedBytesPerSec = 0;
      job.remainingSeconds = null;
    } finally {
      this.abortControllers.delete(job.id);
    }
  }

  public pauseDownload(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'downloading') return false;

    job.status = 'paused';
    job.speedBytesPerSec = 0;
    job.remainingSeconds = null;

    const controller = this.abortControllers.get(id);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(id);
    }
    return true;
  }

  public resumeDownload(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status !== 'paused') return false;

    outboundNetworkController.assertAllowed({
      category: 'model_download',
      url: job.downloadUrl,
      method: 'GET',
    });

    job.status = 'downloading';
    job.error = undefined;
    const initialBytes = fs.existsSync(job.partPath) ? fs.statSync(job.partPath).size : 0;
    job.downloadedBytes = initialBytes;
    this.lastBytesMap.set(job.id, { bytes: initialBytes, timestamp: Date.now() });

    this.executeStreamingDownload(job, initialBytes);
    return true;
  }

  public cancelDownload(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;

    job.status = 'cancelled';
    job.speedBytesPerSec = 0;
    job.remainingSeconds = null;

    const controller = this.abortControllers.get(id);
    if (controller) {
      controller.abort();
      this.abortControllers.delete(id);
    }

    if (fs.existsSync(job.partPath)) {
      try {
        fs.unlinkSync(job.partPath);
      } catch {}
    }

    this.jobs.delete(id);
    return true;
  }

  public retryDownload(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job) return false;

    outboundNetworkController.assertAllowed({
      category: 'model_download',
      url: job.downloadUrl,
      method: 'GET',
    });

    if (fs.existsSync(job.partPath)) {
      try {
        fs.unlinkSync(job.partPath);
      } catch {}
    }

    job.downloadedBytes = 0;
    job.progressPercent = 0;
    job.status = 'downloading';
    job.error = undefined;
    this.lastBytesMap.set(job.id, { bytes: 0, timestamp: Date.now() });

    this.executeStreamingDownload(job, 0);
    return true;
  }
}

export const downloadManager = new DownloadManager();
