import React, { useState, useEffect } from 'react';
import {
  Search,
  Download,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Layers,
  HardDrive,
  Cpu,
  CheckCircle,
  Filter,
  RefreshCw,
  FolderDown,
  AlertCircle,
} from 'lucide-react';

interface ModelDiscoveryHubProps {
  onStartDownload: (repoId: string, filename: string, downloadUrl?: string) => Promise<void>;
  downloadingIds?: Record<string, boolean>;
  onOpenPrivacyTab?: () => void;
}

interface HuggingFaceRepo {
  id: string;
  author: string;
  downloads: number;
  likes: number;
  lastModified?: string;
  tags: string[];
  pipeline_tag?: string;
  description?: string;
}

interface GGUFFileItem {
  filename: string;
  sizeBytes: number;
  sizeGb: number;
  sizeMb: number;
  quantization: string;
  downloadUrl: string;
}

const CATEGORIES = [
  { id: 'all', label: 'All Models' },
  { id: 'coding', label: 'Coding & Dev' },
  { id: 'reasoning', label: 'Reasoning & Math' },
  { id: 'chat', label: 'Chat & Instruction' },
  { id: 'vision', label: 'Vision & Multimodal' },
  { id: 'general', label: 'General Purpose' },
  { id: 'embedding', label: 'Embeddings' },
];

const ARCHITECTURES = [
  { id: '', label: 'All Architectures' },
  { id: 'llama', label: 'Llama 3 / 3.1' },
  { id: 'qwen', label: 'Qwen 2.5 / 3' },
  { id: 'mistral', label: 'Mistral / Mixtral' },
  { id: 'deepseek', label: 'DeepSeek R1/V3' },
  { id: 'gemma', label: 'Gemma 2' },
  { id: 'phi', label: 'Phi 3 / 3.5' },
];

const QUANTIZATIONS = [
  { id: '', label: 'All Quants' },
  { id: 'Q4_K_M', label: 'Q4_K_M (Recommended)' },
  { id: 'Q5_K_M', label: 'Q5_K_M (High Quality)' },
  { id: 'Q8_0', label: 'Q8_0 (Maximum Precision)' },
  { id: 'Q3_K_M', label: 'Q3_K_M (Low Memory)' },
  { id: 'Q2_K', label: 'Q2_K (Compact)' },
];

export const ModelDiscoveryHub: React.FC<ModelDiscoveryHubProps> = ({
  onStartDownload,
  downloadingIds = {},
  onOpenPrivacyTab,
}) => {
  const [query, setQuery] = useState('qwen coder gguf');
  const [activeCategory, setActiveCategory] = useState('all');
  const [selectedArch, setSelectedArch] = useState('');
  const [selectedQuant, setSelectedQuant] = useState('');
  const [sortBy, setSortBy] = useState('downloads');
  const [repos, setRepos] = useState<HuggingFaceRepo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [blockedByPolicy, setBlockedByPolicy] = useState(false);

  // Expanded file trees: repoId -> files list
  const [expandedRepo, setExpandedRepo] = useState<string | null>(null);
  const [repoFiles, setRepoFiles] = useState<Record<string, GGUFFileItem[]>>({});
  const [loadingFilesFor, setLoadingFilesFor] = useState<string | null>(null);

  const performSearch = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    setBlockedByPolicy(false);
    try {
      const params = new URLSearchParams({
        q: query,
        category: activeCategory,
        architecture: selectedArch,
        quantization: selectedQuant,
        sort: sortBy,
        limit: '18',
      });

      const resp = await fetch(`/api/models/huggingface/search?${params.toString()}`);
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        if (data.code === 'NETWORK_BLOCKED_BY_POLICY' || data.offlineBlocked) {
          setBlockedByPolicy(true);
        }
        throw new Error(data.error || `HTTP ${resp.status}`);
      }
      setRepos(data.models || []);
    } catch (err: any) {
      setErrorMessage(err.message || 'Failed to search Hugging Face Hub');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    performSearch();
  }, [activeCategory, selectedArch, selectedQuant, sortBy]);

  const toggleRepoFiles = async (repoId: string) => {
    if (expandedRepo === repoId) {
      setExpandedRepo(null);
      return;
    }

    setExpandedRepo(repoId);

    // If files not yet cached, fetch from /api/models/huggingface/tree
    if (!repoFiles[repoId]) {
      setLoadingFilesFor(repoId);
      try {
        const resp = await fetch(`/api/models/huggingface/tree?repo_id=${encodeURIComponent(repoId)}`);
        if (resp.ok) {
          const data = await resp.json();
          setRepoFiles(prev => ({ ...prev, [repoId]: data.files || [] }));
        }
      } catch (err) {
        console.warn('Failed to load repo files:', err);
      } finally {
        setLoadingFilesFor(null);
      }
    }
  };

  return (
    <div className="space-y-4">
      {/* Search Header */}
      <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center space-x-2">
              <Download className="w-4 h-4 text-indigo-400" />
              <span>Hugging Face GGUF Model Hub (LM Studio Experience)</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Browse real repositories, inspect actual GGUF file sizes on disk, and stream models directly into your local library.
            </p>
          </div>

          <div className="flex items-center space-x-2 w-full lg:w-auto">
            <div className="relative flex-1 lg:w-80">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
              <input
                type="text"
                value={query}
                onChange={e => setQuery(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && performSearch()}
                placeholder="Search Qwen, Llama 3, Mistral, DeepSeek..."
                className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-9 pr-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
              />
            </div>
            <button
              onClick={performSearch}
              disabled={isLoading}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0"
            >
              {isLoading ? 'Searching...' : 'Search'}
            </button>
          </div>
        </div>

        {/* Categories Pills */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-zinc-800/80 pt-3">
          {CATEGORIES.map(cat => (
            <button
              key={cat.id}
              onClick={() => setActiveCategory(cat.id)}
              className={`px-3 py-1 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                activeCategory === cat.id
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'bg-zinc-950 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
              }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        {/* Filters Bar: Architecture, Quantization, Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-zinc-400 border-t border-zinc-800/60">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center space-x-1.5">
              <Filter className="w-3.5 h-3.5 text-zinc-500" />
              <span>Architecture:</span>
              <select
                value={selectedArch}
                onChange={e => setSelectedArch(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-200 text-xs focus:outline-none"
              >
                {ARCHITECTURES.map(arch => (
                  <option key={arch.id} value={arch.id}>
                    {arch.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center space-x-1.5">
              <span>Quantization:</span>
              <select
                value={selectedQuant}
                onChange={e => setSelectedQuant(e.target.value)}
                className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-200 text-xs focus:outline-none font-mono"
              >
                {QUANTIZATIONS.map(q => (
                  <option key={q.id} value={q.id}>
                    {q.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center space-x-1.5">
            <span>Sort by:</span>
            <select
              value={sortBy}
              onChange={e => setSortBy(e.target.value)}
              className="bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-zinc-200 text-xs focus:outline-none"
            >
              <option value="downloads">Most Downloads</option>
              <option value="likes">Most Likes</option>
              <option value="lastModified">Recently Updated</option>
            </select>
          </div>
        </div>
      </div>

      {/* Error state */}
      {errorMessage && (
        <div className="p-3 rounded-lg bg-red-950/40 border border-red-800/80 text-red-300 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-2">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <div className="flex items-center space-x-2">
            {blockedByPolicy && onOpenPrivacyTab && (
              <button
                onClick={onOpenPrivacyTab}
                className="px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-100 font-medium cursor-pointer"
              >
                Open Network & Privacy
              </button>
            )}
            <button
              onClick={performSearch}
              className="px-2.5 py-1 rounded bg-red-900/60 hover:bg-red-800/80 text-white font-medium cursor-pointer"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {/* Loading state */}
      {isLoading && (
        <div className="py-12 text-center text-xs text-zinc-400 space-y-2">
          <RefreshCw className="w-6 h-6 animate-spin text-indigo-400 mx-auto" />
          <p>Connecting to Hugging Face model registry...</p>
        </div>
      )}

      {/* Empty state */}
      {!isLoading && repos.length === 0 && (
        <div className="py-12 text-center text-xs text-zinc-400 bg-zinc-900/30 border border-zinc-800 rounded-xl p-8 space-y-2">
          <Search className="w-6 h-6 text-zinc-600 mx-auto" />
          <p className="font-medium text-zinc-300">No matching GGUF repositories found</p>
          <p className="text-zinc-500">Try broadening your search term or selecting "All Categories".</p>
        </div>
      )}

      {/* Model Cards Grid */}
      {!isLoading && repos.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {repos.map(item => {
            const shortName = item.id.split('/').pop() || item.id;
            const isExpanded = expandedRepo === item.id;
            const files = repoFiles[item.id] || [];
            const isLoadingFiles = loadingFilesFor === item.id;

            return (
              <div
                key={item.id}
                className="bg-zinc-900/50 border border-zinc-800 hover:border-zinc-700/80 rounded-xl p-4 flex flex-col justify-between transition-all space-y-3"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-semibold text-xs text-zinc-100 truncate" title={item.id}>
                        {shortName}
                      </h4>
                      <p className="text-[10px] text-zinc-400 font-mono">by {item.author}</p>
                    </div>

                    <div className="flex items-center space-x-1 shrink-0">
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 font-mono">
                        {(item.downloads || 0).toLocaleString()} DLs
                      </span>
                    </div>
                  </div>

                  {item.description && (
                    <p className="text-[11px] text-zinc-400 line-clamp-2 leading-relaxed">
                      {item.description}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-1 pt-1">
                    {(item.tags || []).slice(0, 4).map(t => (
                      <span key={t} className="text-[9px] px-1.5 py-0.5 rounded bg-zinc-950 text-zinc-400 border border-zinc-800 font-mono">
                        {t}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Card Actions & File Expander */}
                <div className="space-y-2 pt-2 border-t border-zinc-800/80">
                  <div className="flex items-center justify-between">
                    <a
                      href={`https://huggingface.co/${item.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] text-zinc-400 hover:text-indigo-400 flex items-center space-x-1"
                    >
                      <span>HuggingFace</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>

                    <button
                      onClick={() => toggleRepoFiles(item.id)}
                      className="flex items-center space-x-1 px-2.5 py-1 bg-zinc-800 hover:bg-zinc-700 text-zinc-200 rounded text-xs font-medium transition-colors cursor-pointer"
                    >
                      <HardDrive className="w-3 h-3 text-indigo-400" />
                      <span>{isExpanded ? 'Hide GGUF Files' : 'Inspect GGUF Files'}</span>
                      {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                    </button>
                  </div>

                  {/* Expanded GGUF Files Drawer */}
                  {isExpanded && (
                    <div className="mt-2 pt-2 border-t border-zinc-800 bg-zinc-950/90 rounded-lg p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[10px] font-semibold text-zinc-400 uppercase tracking-wider">
                        <span>Available Quantizations & Sizes</span>
                        {isLoadingFiles && <RefreshCw className="w-3 h-3 animate-spin text-indigo-400" />}
                      </div>

                      {isLoadingFiles && (
                        <p className="text-[11px] text-zinc-500 py-2 text-center">Loading actual repository tree...</p>
                      )}

                      {!isLoadingFiles && files.length === 0 && (
                        <p className="text-[11px] text-zinc-500 py-2 text-center">
                          No direct .gguf files in root tree. Check the Hugging Face repo for subdirectories.
                        </p>
                      )}

                      {!isLoadingFiles && files.length > 0 && (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                          {files.map(file => {
                            const isDownloading = downloadingIds[file.filename] === true;
                            return (
                              <div
                                key={file.filename}
                                className="flex items-center justify-between p-2 rounded bg-zinc-900 border border-zinc-800/80 text-[11px] gap-2"
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-zinc-200 truncate" title={file.filename}>
                                    {file.filename}
                                  </div>
                                  <div className="flex items-center space-x-2 text-[10px] text-zinc-400 font-mono">
                                    <span className="text-indigo-400 font-bold">{file.quantization}</span>
                                    <span>•</span>
                                    <span>{file.sizeGb > 0 ? `${file.sizeGb} GB` : `${file.sizeMb} MB`}</span>
                                  </div>
                                </div>

                                <button
                                  onClick={() => onStartDownload(item.id, file.filename, file.downloadUrl)}
                                  disabled={isDownloading}
                                  className="flex items-center space-x-1 px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 active:bg-indigo-700 text-white rounded text-[11px] font-medium transition-colors cursor-pointer shrink-0"
                                >
                                  <Download className={`w-3 h-3 ${isDownloading ? 'animate-bounce' : ''}`} />
                                  <span>{isDownloading ? 'Downloading...' : 'Download'}</span>
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
