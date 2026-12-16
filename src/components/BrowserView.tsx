import React, { useState, useEffect, useCallback } from 'react';
import {
  Globe,
  Search,
  ArrowLeft,
  ArrowRight,
  RotateCw,
  ExternalLink,
  Camera,
  Sparkles,
  Link2,
  Copy,
  Check,
  Send,
  AlertCircle,
  Settings2,
} from 'lucide-react';

interface SearchProvidersInfo {
  searxngConfigured: boolean;
  searxngUrl: string;
  activePrimaryProvider: string;
  fallbackProviders: Array<{ id: string; name: string; requiresKey: boolean; description: string }>;
  offlineNotice: string;
}

interface BrowserViewProps {
  onSendToChat?: (text: string) => void;
  onSettingsSaved?: () => void;
  onOpenPrivacyTab?: () => void;
}

interface SearchItem {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

interface PageData {
  url: string;
  title: string;
  description?: string;
  text: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  screenshotBase64?: string;
  timestamp: number;
}

interface SummaryData {
  topic: string;
  title: string;
  sourceUrl: string;
  summary: string;
  keyPoints: string[];
  extractedLinks: Array<{ text: string; href: string }>;
  timestamp: number;
}

export const BrowserView: React.FC<BrowserViewProps> = ({ onSendToChat, onSettingsSaved, onOpenPrivacyTab }) => {
  const [urlInput, setUrlInput] = useState('https://news.ycombinator.com');
  const [currentUrl, setCurrentUrl] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState(-1);

  const [isLoading, setIsLoading] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [activeMode, setActiveMode] = useState<'content' | 'search' | 'screenshot' | 'summary'>('search');

  const [searchResults, setSearchResults] = useState<SearchItem[]>([]);
  const [pageData, setPageData] = useState<PageData | null>(null);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [providersOpen, setProvidersOpen] = useState(false);
  const [searxngInput, setSearxngInput] = useState('');
  const [providerInfo, setProviderInfo] = useState<SearchProvidersInfo | null>(null);
  const [providerFeedback, setProviderFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [isSavingProvider, setIsSavingProvider] = useState(false);

  const loadSearchSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings');
      if (res.ok) {
        const s = await res.json();
        setSearxngInput(s.searxngUrl || '');
        setProviderInfo(s.searchProviders || null);
      }
    } catch {
      // ignore offline
    }
  }, []);

  useEffect(() => {
    loadSearchSettings();
  }, [loadSearchSettings]);

  const handleSaveSearxng = async (nextUrl: string) => {
    setIsSavingProvider(true);
    setProviderFeedback(null);
    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ searxngUrl: nextUrl.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setProviderFeedback({ ok: false, text: data.error || 'Invalid SearXNG URL.' });
        return;
      }
      setSearxngInput(data.searxngUrl || '');
      setProviderInfo(data.searchProviders || null);
      setProviderFeedback({
        ok: true,
        text: data.searxngUrl
          ? `SearXNG set to ${data.searxngUrl} (with automatic DuckDuckGo fallback).`
          : 'Cleared SearXNG URL. Deep Search uses built-in keyless DuckDuckGo HTML & Lite fallbacks.',
      });
      onSettingsSaved?.();
    } finally {
      setIsSavingProvider(false);
    }
  };

  // Perform Organic Web Search
  const handleSearch = async (queryText?: string) => {
    const q = (queryText || searchQuery).trim();
    if (!q) return;

    setIsLoading(true);
    setErrorMsg(null);
    setActiveMode('search');

    try {
      const resp = await fetch('/api/browser/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 10 }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || `Search failed: HTTP ${resp.status}`);
      setSearchResults(data.results || []);
    } catch (err: any) {
      setErrorMsg(err.message || 'Web search failed. Check network connection.');
    } finally {
      setIsLoading(false);
    }
  };

  // Navigate to URL
  const handleNavigate = async (targetUrl?: string) => {
    const dest = (targetUrl || urlInput).trim();
    if (!dest) return;

    setIsLoading(true);
    setErrorMsg(null);
    setActiveMode('content');

    try {
      const resp = await fetch('/api/browser/navigate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: dest }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(data.error || `Failed loading ${dest}: HTTP ${resp.status}`);
      }

      setPageData(data);
      setCurrentUrl(data.url);
      setUrlInput(data.url);

      // Add to history
      setHistory(prev => [...prev.slice(0, historyIndex + 1), data.url]);
      setHistoryIndex(prev => prev + 1);
    } catch (err: any) {
      setErrorMsg(err.message || 'Navigation error. Check URL formatting.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleCaptureScreenshot = async () => {
    if (!currentUrl) return;
    setIsCapturing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/browser/screenshot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: currentUrl }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setScreenshot(data.screenshotBase64);
        setActiveMode('screenshot');
      } else {
        setErrorMsg(data.error || `Screenshot failed: HTTP ${resp.status}`);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Screenshot request failed');
    } finally {
      setIsCapturing(false);
    }
  };

  const handleSummarize = async () => {
    if (!currentUrl) return;
    setIsSummarizing(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/browser/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: currentUrl }),
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) {
        setSummary(data);
        setActiveMode('summary');
      } else {
        setErrorMsg(data.error || `Summarization failed: HTTP ${resp.status}`);
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'Summarization failed');
    } finally {
      setIsSummarizing(false);
    }
  };

  const handleCopySummary = () => {
    if (!summary) return;
    const text = `Research Summary: ${summary.title}\nSource: ${summary.sourceUrl}\n\n${summary.summary}\n\nKey Takeaways:\n${summary.keyPoints.map(p => `• ${p}`).join('\n')}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSendSummaryToAgent = () => {
    if (!summary || !onSendToChat) return;
    const prompt = `I researched this webpage: "${summary.title}" (${summary.sourceUrl}).\n\nSummary:\n${summary.summary}\n\nKey Points:\n${summary.keyPoints.map(p => `• ${p}`).join('\n')}\n\nPlease help me analyze these findings and determine next steps.`;
    onSendToChat(prompt);
  };

  return (
    <div className="flex-1 flex flex-col h-[calc(100vh-3.5rem)] bg-zinc-950 overflow-hidden">
      {/* Top Browser Bar */}
      <div className="p-3 border-b border-zinc-800 bg-zinc-900/80 space-y-2.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center space-x-2 min-w-0">
            <Globe className="w-4 h-4 text-indigo-400 shrink-0" />
            <h1 className="text-sm font-bold text-zinc-100 whitespace-nowrap">Web Research & Deep Search</h1>
            <span className="text-[10px] px-2 py-0.5 rounded bg-zinc-800 text-zinc-400 font-mono whitespace-nowrap">
              {providerInfo?.activePrimaryProvider || 'DuckDuckGo HTML (Built-in)'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              onClick={() => setProvidersOpen(prev => !prev)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer flex items-center space-x-1 whitespace-nowrap ${
                providersOpen ? 'bg-zinc-700 text-white' : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
              }`}
            >
              <Settings2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>Providers</span>
            </button>
            <button
              onClick={() => setActiveMode('search')}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeMode === 'search'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
              }`}
            >
              Search
            </button>
            <button
              onClick={() => pageData && setActiveMode('content')}
              disabled={!pageData}
              className={`px-3 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                activeMode === 'content'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700 disabled:opacity-40'
              }`}
            >
              Reader Mode
            </button>
            <button
              onClick={handleCaptureScreenshot}
              disabled={!currentUrl || isCapturing}
              className="px-3 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 flex items-center space-x-1 whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
              <span>{isCapturing ? 'Capturing...' : 'Screenshot'}</span>
            </button>
            <button
              onClick={handleSummarize}
              disabled={!currentUrl || isSummarizing}
              className="px-3 py-1 rounded bg-indigo-600/90 hover:bg-indigo-500 text-white text-xs font-medium transition-colors cursor-pointer disabled:opacity-40 flex items-center space-x-1 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{isSummarizing ? 'Summarizing...' : 'Summarize'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Optional Deep Search Provider Config */}
        {providersOpen && (
          <div className="bg-zinc-950 border border-zinc-800 rounded-lg p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-zinc-200">
                Optional SearXNG Configuration (Never Blocks Offline Operation)
              </span>
              <span className="text-[10px] font-mono text-zinc-400">
                Fallbacks:{' '}
                {providerInfo?.fallbackProviders?.map(f => f.name).join(' → ') || 'DuckDuckGo HTML → DuckDuckGo Lite'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              {providerInfo?.offlineNotice ||
                'SearXNG is optional. When left blank, Deep Search automatically falls back to keyless DuckDuckGo HTML and DuckDuckGo Lite endpoints.'}
            </p>
            <div className="flex items-center space-x-2">
              <input
                type="url"
                value={searxngInput}
                onChange={e => setSearxngInput(e.target.value)}
                placeholder="Optional SearXNG URL (e.g. http://127.0.0.1:8888)"
                className="flex-1 bg-zinc-900 border border-zinc-800 rounded px-2.5 py-1.5 text-xs font-mono text-zinc-200 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="button"
                onClick={() => handleSaveSearxng(searxngInput)}
                disabled={isSavingProvider}
                className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white rounded font-medium cursor-pointer"
              >
                {isSavingProvider ? 'Saving...' : 'Save URL'}
              </button>
              {searxngInput && (
                <button
                  type="button"
                  onClick={() => handleSaveSearxng('')}
                  disabled={isSavingProvider}
                  className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded font-medium cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
            {providerFeedback && (
              <div
                className={`text-[11px] px-2.5 py-1 rounded border ${
                  providerFeedback.ok
                    ? 'bg-emerald-950/40 border-emerald-800 text-emerald-300'
                    : 'bg-rose-950/40 border-rose-800 text-rose-300'
                }`}
              >
                {providerFeedback.text}
              </div>
            )}
          </div>
        )}

        {/* Address & Navigation Bar */}
        <div className="flex items-center space-x-2">
          <div className="flex items-center space-x-1 shrink-0">
            <button
              onClick={() => {
                if (historyIndex > 0) {
                  setHistoryIndex(prev => prev - 1);
                  handleNavigate(history[historyIndex - 1]);
                }
              }}
              disabled={historyIndex <= 0}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 text-zinc-300 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => {
                if (historyIndex < history.length - 1) {
                  setHistoryIndex(prev => prev + 1);
                  handleNavigate(history[historyIndex + 1]);
                }
              }}
              disabled={historyIndex >= history.length - 1}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 text-zinc-300 cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => currentUrl && handleNavigate(currentUrl)}
              disabled={!currentUrl || isLoading}
              className="p-1.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-30 text-zinc-300 cursor-pointer"
            >
              <RotateCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-indigo-400' : ''}`} />
            </button>
          </div>

          <div className="flex-1 flex items-center bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-1.5 focus-within:border-indigo-500">
            <Globe className="w-3.5 h-3.5 text-zinc-500 mr-2 shrink-0" />
            <input
              type="text"
              value={urlInput}
              onChange={e => setUrlInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleNavigate(urlInput)}
              placeholder="Enter web address (e.g. https://github.com/ggerganov/llama.cpp)..."
              className="w-full bg-transparent text-xs text-zinc-200 focus:outline-none font-mono"
            />
          </div>

          <button
            onClick={() => handleNavigate(urlInput)}
            disabled={isLoading}
            className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0"
          >
            {isLoading ? 'Loading...' : 'Go'}
          </button>
        </div>
      </div>

      {/* Main View Area */}
      <div className="flex-1 overflow-y-auto p-5">
        {errorMsg && (
          <div className="mb-4 p-3 rounded-lg bg-red-950/40 border border-red-800/80 text-red-300 text-xs flex items-center justify-between gap-3">
            <div className="flex items-center space-x-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {onOpenPrivacyTab && (
              <button
                onClick={onOpenPrivacyTab}
                className="px-2.5 py-1 rounded bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-medium shrink-0 cursor-pointer"
              >
                Network & Privacy
              </button>
            )}
          </div>
        )}

        {/* Search Mode */}
        {activeMode === 'search' && (
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-4 space-y-3">
              <h2 className="text-xs font-semibold text-zinc-200">Organic Web Search</h2>
              <div className="flex items-center space-x-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && handleSearch()}
                    placeholder="Search queries, technical documentation, models, software releases..."
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-9 pr-3 py-2 text-xs text-zinc-200 focus:outline-none focus:border-indigo-500 font-mono"
                  />
                </div>
                <button
                  onClick={() => handleSearch()}
                  disabled={isLoading}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-xs font-medium transition-colors cursor-pointer shrink-0"
                >
                  {isLoading ? 'Searching...' : 'Search'}
                </button>
              </div>

              {/* Quick Suggestion Pills */}
              <div className="flex flex-wrap items-center gap-1.5 pt-1 text-[11px] text-zinc-400">
                <span className="text-zinc-500">Popular:</span>
                {['llama.cpp latest release', 'Qwen 2.5 Coder benchmark', 'deepseek r1 gguf quantization', 'windows directml acceleration'].map(q => (
                  <button
                    key={q}
                    onClick={() => {
                      setSearchQuery(q);
                      handleSearch(q);
                    }}
                    className="px-2 py-0.5 rounded bg-zinc-950 hover:bg-zinc-800 text-zinc-300 border border-zinc-800 cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>

            {/* Results List */}
            {searchResults.length > 0 && (
              <div className="space-y-3">
                <div className="text-xs text-zinc-400 font-medium px-1">
                  Found {searchResults.length} verified web search results:
                </div>
                {searchResults.map((item, idx) => (
                  <div
                    key={idx}
                    className="bg-zinc-900/40 border border-zinc-800 hover:border-zinc-700 rounded-xl p-4 space-y-1.5 transition-all"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        onClick={() => {
                          setUrlInput(item.url);
                          handleNavigate(item.url);
                        }}
                        className="text-left font-semibold text-xs text-indigo-400 hover:text-indigo-300 hover:underline cursor-pointer"
                      >
                        {item.title}
                      </button>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-zinc-500 hover:text-zinc-300 shrink-0"
                        title="Open in new window"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>

                    <div className="text-[10px] text-zinc-500 font-mono truncate">{item.url}</div>
                    <p className="text-xs text-zinc-300 leading-relaxed">{item.snippet}</p>

                    <div className="pt-2 flex items-center space-x-2">
                      <button
                        onClick={() => {
                          setUrlInput(item.url);
                          handleNavigate(item.url);
                        }}
                        className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-medium transition-colors cursor-pointer"
                      >
                        Read Page
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Reader Mode (Extracted Page) */}
        {activeMode === 'content' && pageData && (
          <div className="max-w-4xl mx-auto space-y-5">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-3">
              <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-3">
                <div>
                  <h2 className="text-base font-bold text-zinc-100">{pageData.title}</h2>
                  <a
                    href={pageData.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-indigo-400 hover:underline font-mono flex items-center space-x-1 mt-0.5"
                  >
                    <span>{pageData.url}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  <button
                    onClick={handleSummarize}
                    disabled={isSummarizing}
                    className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center space-x-1 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Summarize</span>
                  </button>
                </div>
              </div>

              {pageData.description && (
                <p className="text-xs text-zinc-400 italic bg-zinc-950 p-2.5 rounded border border-zinc-800">
                  {pageData.description}
                </p>
              )}

              {/* Headings Outline */}
              {pageData.headings.length > 0 && (
                <div className="space-y-1.5 pt-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Key Sections</span>
                  <div className="flex flex-wrap gap-1.5">
                    {pageData.headings.map((h, i) => (
                      <span key={i} className="text-xs px-2 py-0.5 rounded bg-zinc-950 text-zinc-300 border border-zinc-800">
                        {h}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Extracted Body Content */}
            <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 space-y-3 text-xs text-zinc-300 leading-relaxed font-sans whitespace-pre-wrap">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">Extracted Content</span>
              <div>{pageData.text}</div>
            </div>

            {/* Hyperlinks Explorer */}
            {pageData.links.length > 0 && (
              <div className="bg-zinc-900/40 border border-zinc-800 rounded-xl p-5 space-y-3">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500 block">
                  Referenced Hyperlinks ({pageData.links.length})
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {pageData.links.map((link, i) => (
                    <button
                      key={i}
                      onClick={() => {
                        setUrlInput(link.href);
                        handleNavigate(link.href);
                      }}
                      className="text-left p-2 rounded bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 truncate flex items-center space-x-2 cursor-pointer transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      <span className="truncate">{link.text}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Screenshot Visual Mode */}
        {activeMode === 'screenshot' && (
          <div className="max-w-5xl mx-auto space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-300">Live Page Viewport Screenshot</span>
              <span className="text-[10px] text-zinc-500 font-mono">{currentUrl}</span>
            </div>
            {screenshot ? (
              <div className="border border-zinc-800 rounded-xl overflow-hidden shadow-2xl bg-zinc-950">
                <img src={`data:image/png;base64,${screenshot}`} alt="Web Capture" className="w-full h-auto" />
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-zinc-500">No screenshot captured yet.</div>
            )}
          </div>
        )}

        {/* Structured Research Summary Mode */}
        {activeMode === 'summary' && summary && (
          <div className="max-w-4xl mx-auto space-y-4">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-3">
                <div>
                  <div className="flex items-center space-x-2">
                    <Sparkles className="w-4 h-4 text-indigo-400" />
                    <h2 className="text-sm font-bold text-zinc-100">{summary.title}</h2>
                  </div>
                  <a
                    href={summary.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-xs text-indigo-400 hover:underline font-mono flex items-center space-x-1 mt-0.5"
                  >
                    <span>{summary.sourceUrl}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                <div className="flex items-center space-x-2 shrink-0">
                  <button
                    onClick={handleCopySummary}
                    className="px-2.5 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium flex items-center space-x-1 cursor-pointer"
                  >
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copied ? 'Copied' : 'Copy'}</span>
                  </button>

                  {onSendToChat && (
                    <button
                      onClick={handleSendSummaryToAgent}
                      className="px-3 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium flex items-center space-x-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" />
                      <span>Send to Agent Chat</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Summary Abstract */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Executive Summary</span>
                <p className="text-xs text-zinc-200 leading-relaxed bg-zinc-950 p-3 rounded-lg border border-zinc-800">
                  {summary.summary}
                </p>
              </div>

              {/* Key Bullet Points */}
              <div className="space-y-2">
                <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Key Takeaways</span>
                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {summary.keyPoints.map((pt, i) => (
                    <li key={i} className="flex items-start space-x-2">
                      <span className="text-indigo-400 font-bold shrink-0">•</span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Reference Citations */}
              {summary.extractedLinks.length > 0 && (
                <div className="space-y-2 pt-2 border-t border-zinc-800">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-500">Source References</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    {summary.extractedLinks.map((l, i) => (
                      <a
                        key={i}
                        href={l.href}
                        target="_blank"
                        rel="noreferrer"
                        className="p-2 rounded bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 truncate flex items-center space-x-1.5"
                      >
                        <ExternalLink className="w-3 h-3 text-indigo-400 shrink-0" />
                        <span className="truncate">{l.text || l.href}</span>
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
