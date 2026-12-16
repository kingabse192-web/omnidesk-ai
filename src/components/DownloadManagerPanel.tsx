import React, { useState, useEffect } from 'react';
import {
  Download,
  Pause,
  Play,
  X,
  RotateCw,
  CheckCircle,
  AlertCircle,
  HardDrive,
  Clock,
  Zap,
} from 'lucide-react';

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

interface DownloadManagerPanelProps {
  onModelRegistered?: () => void;
}

export const DownloadManagerPanel: React.FC<DownloadManagerPanelProps> = ({ onModelRegistered }) => {
  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [modelsDir, setModelsDir] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const fetchDownloads = async () => {
    try {
      const resp = await fetch('/api/models/downloads');
      if (resp.ok) {
        const data = await resp.json();
        setJobs(data.jobs || []);
        if (data.modelsDir) setModelsDir(data.modelsDir);
      }
    } catch (err) {
      console.warn('Failed to fetch downloads:', err);
    }
  };

  useEffect(() => {
    fetchDownloads();
    // Poll every 1 second when downloads are running
    const interval = setInterval(fetchDownloads, 1200);
    return () => clearInterval(interval);
  }, []);

  const handlePause = async (id: string) => {
    try {
      await fetch(`/api/models/downloads/${id}/pause`, { method: 'POST' });
      fetchDownloads();
    } catch {}
  };

  const handleResume = async (id: string) => {
    try {
      await fetch(`/api/models/downloads/${id}/resume`, { method: 'POST' });
      fetchDownloads();
    } catch {}
  };

  const handleCancel = async (id: string) => {
    try {
      await fetch(`/api/models/downloads/${id}/cancel`, { method: 'POST' });
      fetchDownloads();
    } catch {}
  };

  const handleRetry = async (id: string) => {
    try {
      await fetch(`/api/models/downloads/${id}/retry`, { method: 'POST' });
      fetchDownloads();
    } catch {}
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const gb = bytes / (1024 ** 3);
    if (gb >= 0.1) return `${gb.toFixed(2)} GB`;
    const mb = bytes / (1024 ** 2);
    return `${mb.toFixed(1)} MB`;
  };

  const formatSpeed = (bytesPerSec: number) => {
    if (!bytesPerSec || bytesPerSec <= 0) return '0 MB/s';
    const mb = bytesPerSec / (1024 ** 2);
    return `${mb.toFixed(2)} MB/s`;
  };

  const formatEta = (seconds: number | null) => {
    if (seconds === null || seconds === undefined || seconds <= 0) return '--';
    if (seconds < 60) return `${seconds}s`;
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

  if (jobs.length === 0) {
    return (
      <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 text-center text-xs text-zinc-400 space-y-2">
        <Download className="w-6 h-6 text-zinc-600 mx-auto" />
        <p className="font-medium text-zinc-300">No Active or Recent Downloads</p>
        <p className="text-zinc-500 max-w-sm mx-auto">
          Search the Hugging Face Hub below to discover open-source GGUF models and stream them directly into your local model library ({modelsDir || 'data/models'}).
        </p>
      </div>
    );
  }

  return (
    <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-3">
      <div className="flex items-center justify-between border-b border-zinc-800 pb-2.5">
        <div className="flex items-center space-x-2">
          <Download className="w-4 h-4 text-indigo-400" />
          <h3 className="font-semibold text-xs text-zinc-100">Local Model Download Manager</h3>
          <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
            {jobs.filter(j => j.status === 'downloading').length} active
          </span>
        </div>
        <div className="text-[10px] text-zinc-500 font-mono truncate max-w-xs">
          Target: {modelsDir || 'data/models'}
        </div>
      </div>

      <div className="space-y-3">
        {jobs.map(job => {
          const isDownloading = job.status === 'downloading';
          const isPaused = job.status === 'paused';
          const isCompleted = job.status === 'completed';
          const isFailed = job.status === 'failed';

          return (
            <div
              key={job.id}
              className="bg-zinc-950/80 border border-zinc-800 rounded-lg p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-xs text-zinc-200 truncate font-mono" title={job.filename}>
                    {job.filename}
                  </div>
                  <div className="text-[10px] text-zinc-500 font-mono truncate">
                    Repo: {job.repoId}
                  </div>
                </div>

                <div className="flex items-center space-x-1.5 shrink-0">
                  {isDownloading && (
                    <button
                      onClick={() => handlePause(job.id)}
                      className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors cursor-pointer"
                      title="Pause download"
                    >
                      <Pause className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {isPaused && (
                    <button
                      onClick={() => handleResume(job.id)}
                      className="p-1.5 rounded bg-indigo-600 hover:bg-indigo-500 text-white transition-colors cursor-pointer"
                      title="Resume download"
                    >
                      <Play className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {isFailed && (
                    <button
                      onClick={() => handleRetry(job.id)}
                      className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors cursor-pointer"
                      title="Retry download"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {!isCompleted && (
                    <button
                      onClick={() => handleCancel(job.id)}
                      className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 text-red-400 hover:text-red-300 transition-colors cursor-pointer"
                      title="Cancel and remove download"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {isCompleted && (
                    <span className="flex items-center space-x-1 text-[11px] text-emerald-400 font-medium px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-800/80">
                      <CheckCircle className="w-3 h-3" />
                      <span>Ready</span>
                    </span>
                  )}
                </div>
              </div>

              {/* Progress bar */}
              <div className="space-y-1">
                <div className="w-full bg-zinc-900 rounded-full h-1.5 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      isCompleted
                        ? 'bg-emerald-500'
                        : isFailed
                        ? 'bg-red-500'
                        : isPaused
                        ? 'bg-amber-500'
                        : 'bg-indigo-500'
                    }`}
                    style={{ width: `${Math.max(1, job.progressPercent)}%` }}
                  />
                </div>

                <div className="flex items-center justify-between text-[10px] text-zinc-400 font-mono">
                  <div className="flex items-center space-x-2">
                    <span>
                      {formatBytes(job.downloadedBytes)} / {job.totalBytes > 0 ? formatBytes(job.totalBytes) : 'Unknown size'} ({job.progressPercent}%)
                    </span>
                    {isDownloading && (
                      <span className="flex items-center space-x-1 text-indigo-400">
                        <Zap className="w-2.5 h-2.5" />
                        <span>{formatSpeed(job.speedBytesPerSec)}</span>
                      </span>
                    )}
                  </div>

                  <div>
                    {isDownloading && (
                      <span className="flex items-center space-x-1 text-zinc-400">
                        <Clock className="w-2.5 h-2.5" />
                        <span>ETA: {formatEta(job.remainingSeconds)}</span>
                      </span>
                    )}
                    {isPaused && <span className="text-amber-400">Paused</span>}
                    {isFailed && <span className="text-red-400">Error: {job.error}</span>}
                    {isCompleted && <span className="text-emerald-400">Downloaded to disk</span>}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
