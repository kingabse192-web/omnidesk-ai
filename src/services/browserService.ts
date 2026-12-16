import { exec } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import path from 'path';
import dns from 'dns/promises';
import net from 'net';
import { outboundNetworkController, NetworkPolicyBlockedError } from '../security/networkPolicy';

const execAsync = promisify(exec);

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024; // 2 MB cap per fetched page
const FETCH_TIMEOUT_MS = 10_000;
const MAX_REDIRECTS = 5;

export class SearchNetworkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SearchNetworkError';
  }
}

export class SSRFBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SSRFBlockedError';
  }
}

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}

export interface PageContent {
  url: string;
  title: string;
  description?: string;
  text: string;
  headings: string[];
  links: Array<{ text: string; href: string }>;
  screenshotBase64?: string;
  timestamp: number;
}

export interface ResearchSummary {
  topic: string;
  title: string;
  sourceUrl: string;
  summary: string;
  keyPoints: string[];
  extractedLinks: Array<{ text: string; href: string }>;
  timestamp: number;
}

export interface DeepSearchSource {
  index: number;
  title: string;
  url: string;
  domain: string;
  snippet: string;
  extractedText?: string;
}

export interface DeepSearchReport {
  query: string;
  synthesizedByLlm: boolean;
  answer: string;
  sources: DeepSearchSource[];
  timestamp: number;
}

/**
 * Checks if an IPv4 address string belongs to a private, loopback, link-local, or reserved range.
 */
function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map(n => Number(n));
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast & reserved
  return false;
}

/**
 * Checks if an IPv6 address string is loopback, unspecified, link-local, or unique-local.
 */
function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase().split('%')[0];
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('::ffff:')) {
    const mappedV4 = normalized.slice('::ffff:'.length);
    if (net.isIPv4(mappedV4)) {
      return isPrivateIPv4(mappedV4);
    }
  }
  // fc00::/7 (fc.. or fd..)
  if (/^f[cd][0-9a-f]{2}:/i.test(normalized)) return true;
  // fe80::/10 link-local (fe8..feb)
  if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
  return false;
}

export function isPrivateOrLocalIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) return isPrivateIPv4(ip);
  if (version === 6) return isPrivateIPv6(ip);
  return true;
}

/**
 * Validates that a URL is public HTTP/HTTPS and does not target localhost, private networks,
 * cloud metadata endpoints, or DNS names resolving to internal IPs.
 * Fail-closed: throws SSRFBlockedError if invalid or unsafe.
 */
export async function validatePublicHttpUrl(
  rawUrl: string,
  options?: { resolveDns?: boolean }
): Promise<URL> {
  let fullUrl = rawUrl.trim();
  if (!fullUrl) {
    throw new SSRFBlockedError('Empty URL provided.');
  }
  if (!/^https?:\/\//i.test(fullUrl)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(fullUrl)) {
      throw new SSRFBlockedError('Only http:// and https:// URLs are permitted.');
    }
    fullUrl = 'https://' + fullUrl;
  }

  let parsed: URL;
  try {
    parsed = new URL(fullUrl);
  } catch {
    throw new SSRFBlockedError('Malformed URL.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new SSRFBlockedError(`Blocked unsupported protocol "${parsed.protocol}".`);
  }

  const hostname = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!hostname) {
    throw new SSRFBlockedError('Missing hostname.');
  }

  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname === 'metadata.google.internal'
  ) {
    throw new SSRFBlockedError(`Blocked internal/local hostname "${hostname}".`);
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrLocalIp(hostname)) {
      throw new SSRFBlockedError(`Blocked private or loopback IP "${hostname}".`);
    }
    return parsed;
  }

  if (options?.resolveDns !== false) {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      if (!addresses || addresses.length === 0) {
        throw new SSRFBlockedError(`Hostname "${hostname}" did not resolve.`);
      }
      for (const entry of addresses) {
        if (isPrivateOrLocalIp(entry.address)) {
          throw new SSRFBlockedError(
            `Blocked DNS resolution to internal IP ${entry.address} for "${hostname}".`
          );
        }
      }
    } catch (dnsErr: any) {
      if (dnsErr instanceof SSRFBlockedError) throw dnsErr;
      throw new SSRFBlockedError(`DNS resolution failed for "${hostname}": ${dnsErr.message}`);
    }
  }

  return parsed;
}

async function readLimitedResponseText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    return text.slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        chunks.push(value.slice(0, value.byteLength - (totalBytes - maxBytes)));
        await reader.cancel().catch(() => {});
        break;
      }
      chunks.push(value);
    }
  }
  return Buffer.concat(chunks.map(c => Buffer.from(c))).toString('utf-8');
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function unwrapSearchUrl(rawUrl: string): string {
  let cleanUrl = rawUrl.trim();
  const uddgMatch = cleanUrl.match(/[?&]uddg=([^&]+)/);
  if (uddgMatch) {
    try {
      cleanUrl = decodeURIComponent(uddgMatch[1]);
    } catch {
      // Keep original if decode fails
    }
  } else if (cleanUrl.startsWith('//')) {
    cleanUrl = 'https:' + cleanUrl;
  }
  return cleanUrl;
}

function parseDuckDuckGoHtml(html: string, maxResults: number): SearchResult[] {
  const results: SearchResult[] = [];
  const seen = new Set<string>();

  const titleMatches = [...html.matchAll(/<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
  const snippetMatches = [...html.matchAll(/<(?:a|div)[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/gi)];

  for (let i = 0; i < titleMatches.length && results.length < maxResults; i++) {
    const cleanUrl = unwrapSearchUrl(titleMatches[i][1]);
    const rawTitle = decodeHtmlEntities(titleMatches[i][2]);
    const snippet = snippetMatches[i] ? decodeHtmlEntities(snippetMatches[i][1]) : '';
    if (!cleanUrl.startsWith('http') || seen.has(cleanUrl) || !rawTitle) continue;
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.hostname === 'localhost' || net.isIP(parsed.hostname) && isPrivateOrLocalIp(parsed.hostname)) {
        continue;
      }
      seen.add(cleanUrl);
      results.push({
        title: rawTitle,
        url: cleanUrl,
        snippet,
        domain: parsed.hostname,
      });
    } catch {
      continue;
    }
  }

  // Fallback for DuckDuckGo Lite HTML structure
  if (results.length === 0) {
    const liteLinks = [...html.matchAll(/<a[^>]+rel="nofollow"[^>]+href="([^"]+)"[^>]*class="result-link"[^>]*>([\s\S]*?)<\/a>/gi)];
    for (let i = 0; i < liteLinks.length && results.length < maxResults; i++) {
      const cleanUrl = unwrapSearchUrl(liteLinks[i][1]);
      const rawTitle = decodeHtmlEntities(liteLinks[i][2]);
      if (!cleanUrl.startsWith('http') || seen.has(cleanUrl) || !rawTitle) continue;
      try {
        const parsed = new URL(cleanUrl);
        seen.add(cleanUrl);
        results.push({
          title: rawTitle,
          url: cleanUrl,
          snippet: '',
          domain: parsed.hostname,
        });
      } catch {
        continue;
      }
    }
  }

  return results;
}

export interface SearchProviderDiagnostics {
  searxngConfigured: boolean;
  searxngUrl: string;
  activePrimaryProvider: string;
  fallbackProviders: Array<{ id: string; name: string; requiresKey: boolean; description: string }>;
  offlineNotice: string;
}

export function getSearchProviderDiagnostics(configuredSearxngUrl?: string): SearchProviderDiagnostics {
  const effectiveUrl = (configuredSearxngUrl ?? process.env.SEARXNG_URL ?? '').trim().replace(/\/+$/, '');
  return {
    searxngConfigured: Boolean(effectiveUrl),
    searxngUrl: effectiveUrl,
    activePrimaryProvider: effectiveUrl ? `Self-hosted SearXNG (${effectiveUrl})` : 'DuckDuckGo HTML (Built-in)',
    fallbackProviders: [
      {
        id: 'duckduckgo_html',
        name: 'DuckDuckGo HTML',
        requiresKey: false,
        description: 'Keyless public web search used automatically when SearXNG is not configured and Deep Search is enabled.',
      },
      {
        id: 'duckduckgo_lite',
        name: 'DuckDuckGo Lite',
        requiresKey: false,
        description: 'Lightweight secondary search endpoint automatically used if DuckDuckGo HTML is unavailable.',
      },
    ],
    offlineNotice: 'SearXNG is optional. Offline GGUF chat and local desktop tools work without any search provider configured.',
  };
}

/**
 * Searches the web using optional configured SearXNG JSON API or built-in DuckDuckGo organic results.
 */
export async function searchWeb(
  query: string,
  maxResults: number = 8,
  options?: {
    throwOnError?: boolean;
    searxngUrl?: string;
    category?: 'deep_search' | 'web_browser';
    deepSearchExplicitlyEnabled?: boolean;
  }
): Promise<SearchResult[]> {
  const trimmed = String(query || '').trim();
  if (!trimmed) {
    if (options?.throwOnError) {
      throw new SearchNetworkError('Search query cannot be empty.');
    }
    return [];
  }

  const errors: string[] = [];
  const policyCategory = options?.category || 'web_browser';

  // Optional configured SearXNG provider (settings value takes precedence over env var)
  const searxUrl = (options?.searxngUrl ?? process.env.SEARXNG_URL ?? '').trim();
  if (searxUrl) {
    const endpoint = `${searxUrl.replace(/\/+$/, '')}/search?q=${encodeURIComponent(trimmed)}&format=json`;
    outboundNetworkController.assertAllowed({
      category: policyCategory,
      url: endpoint,
      method: 'GET',
      deepSearchExplicitlyEnabled: options?.deepSearchExplicitlyEnabled,
    });
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch(endpoint, { signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) {
        const data: any = await res.json();
        const items: SearchResult[] = [];
        for (const item of data?.results || []) {
          if (!item?.url || !item?.title) continue;
          try {
            const parsed = new URL(item.url);
            items.push({
              title: String(item.title),
              url: String(item.url),
              snippet: String(item.content || item.snippet || ''),
              domain: parsed.hostname,
            });
          } catch {}
          if (items.length >= maxResults) break;
        }
        if (items.length > 0) return items;
      } else {
        errors.push(`SearXNG HTTP ${res.status}`);
      }
    } catch (err: any) {
      errors.push(`SearXNG: ${err.message}`);
    }
  }

  // Primary public search: DuckDuckGo HTML then Lite fallback
  const searchEndpoints = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(trimmed)}`,
    `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(trimmed)}`,
  ];

  for (const endpoint of searchEndpoints) {
    outboundNetworkController.assertAllowed({
      category: policyCategory,
      url: endpoint,
      method: 'GET',
      deepSearchExplicitlyEnabled: options?.deepSearchExplicitlyEnabled,
    });
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      const response = await fetch(endpoint, {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.8',
        },
      });
      clearTimeout(timer);

      if (!response.ok) {
        errors.push(`HTTP ${response.status} from ${new URL(endpoint).hostname}`);
        continue;
      }

      const html = await readLimitedResponseText(response, MAX_RESPONSE_BYTES);
      const parsed = parseDuckDuckGoHtml(html, maxResults);
      if (parsed.length > 0) {
        return parsed;
      }
    } catch (err: any) {
      errors.push(err?.name === 'AbortError' ? 'Search timed out (10s)' : err.message);
    }
  }

  const errMsg = errors.length > 0
    ? `Web search failed: ${errors.join('; ')}`
    : 'No search results returned from upstream search provider.';

  if (options?.throwOnError) {
    throw new SearchNetworkError(errMsg);
  }
  console.warn('[searchWeb warning]', errMsg);
  return [];
}

/**
 * Fetches page content safely (SSRF-protected with manual redirect verification, 10s timeout, 2MB cap),
 * strips scripts/styles, and extracts readable text, headings, and hyperlinks.
 */
export async function fetchAndExtractPage(
  targetUrl: string,
  options?: { category?: 'deep_search' | 'web_browser'; deepSearchExplicitlyEnabled?: boolean }
): Promise<PageContent> {
  let currentUrl = targetUrl.trim();
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const safeUrl = await validatePublicHttpUrl(currentUrl);
    outboundNetworkController.assertAllowed({
      category: options?.category || 'web_browser',
      url: safeUrl.toString(),
      method: 'GET',
      deepSearchExplicitlyEnabled: options?.deepSearchExplicitlyEnabled,
    });

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      response = await fetch(safeUrl.toString(), {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) OmniDesk-Browser/2.0',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        redirect: 'manual',
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location) {
        throw new Error(`Redirect HTTP ${response.status} without Location header.`);
      }
      currentUrl = new URL(location, safeUrl).toString();
      if (hop === MAX_REDIRECTS) {
        throw new Error(`Exceeded maximum redirect limit (${MAX_REDIRECTS}).`);
      }
      continue;
    }
    break;
  }

  if (!response) {
    throw new Error('Failed to obtain HTTP response.');
  }

  if (!response.ok) {
    throw new Error(`Failed to load page: HTTP ${response.status} ${response.statusText}`);
  }

  const html = await readLimitedResponseText(response, MAX_RESPONSE_BYTES);

  // Extract Title
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : currentUrl;

  // Extract Meta Description
  const metaDescMatch = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i);
  const description = metaDescMatch ? metaDescMatch[1].trim() : undefined;

  // Extract Headings (h1, h2, h3)
  const headingMatches = [...html.matchAll(/<h[1-3][^>]*>([\s\S]*?)<\/h[1-3]>/gi)];
  const headings = headingMatches
    .map(m => decodeHtmlEntities(m[1]))
    .filter(h => h.length > 2 && h.length < 150)
    .slice(0, 15);

  // Extract Links
  const linkMatches = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)];
  const links: Array<{ text: string; href: string }> = [];
  const seenHrefs = new Set<string>();

  for (const m of linkMatches) {
    const rawHref = m[1].trim();
    const linkText = decodeHtmlEntities(m[2]);

    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
    if (seenHrefs.has(rawHref)) continue;

    let absoluteHref = rawHref;
    try {
      absoluteHref = new URL(rawHref, currentUrl).toString();
    } catch {
      continue;
    }

    if (linkText && linkText.length > 2 && linkText.length < 80) {
      links.push({ text: linkText, href: absoluteHref });
      seenHrefs.add(rawHref);
      if (links.length >= 25) break;
    }
  }

  let cleanText = html
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, ' ')
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, ' ')
    .replace(/<svg\b[^<]*(?:(?!<\/svg>)<[^<]*)*<\/svg>/gi, ' ')
    .replace(/<noscript\b[^<]*(?:(?!<\/noscript>)<[^<]*)*<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanText.length > 12000) {
    cleanText = cleanText.slice(0, 12000) + '...(content truncated for processing)';
  }

  return {
    url: currentUrl,
    title,
    description,
    text: cleanText,
    headings,
    links,
    timestamp: Date.now(),
  };
}

/**
 * Captures a screenshot of a public web URL if playwright-cli is available.
 * Refuses private/internal URLs before launching browser.
 */
export async function captureScreenshot(targetUrl: string): Promise<string | undefined> {
  const safeUrlObj = await validatePublicHttpUrl(targetUrl);
  outboundNetworkController.assertAllowed({
    category: 'web_browser',
    url: safeUrlObj.toString(),
    method: 'GET',
  });
  const safeUrl = safeUrlObj.toString().replace(/"/g, '%22');
  const tmpPath = path.join(process.cwd(), '.playwright-cli', `capture_${Date.now()}.png`);
  try {
    fs.mkdirSync(path.dirname(tmpPath), { recursive: true });
    await execAsync(
      `playwright-cli -s=web-shot open "${safeUrl}" && playwright-cli -s=web-shot screenshot "${tmpPath}" && playwright-cli -s=web-shot close`,
      { timeout: 15000 }
    );
    if (fs.existsSync(tmpPath)) {
      const buffer = fs.readFileSync(tmpPath);
      fs.unlinkSync(tmpPath);
      return buffer.toString('base64');
    }
  } catch (err: any) {
    console.warn('[captureScreenshot warning]', err.message);
  }
  return undefined;
}

/**
 * Summarizes extracted web research deterministically, preserving source URLs.
 */
export function summarizeResearch(page: PageContent, focus?: string): ResearchSummary {
  const paragraphs = page.text
    .split(/\.\s+/)
    .map(p => p.trim())
    .filter(p => p.length > 40 && p.length < 300);

  const keyPoints = paragraphs.slice(0, 5);
  const summary = paragraphs.slice(0, 3).join('. ') + (paragraphs.length > 0 ? '.' : '');

  return {
    topic: focus || page.title,
    title: page.title,
    sourceUrl: page.url,
    summary: summary || 'Page content loaded successfully.',
    keyPoints: keyPoints.length > 0 ? keyPoints : [page.description || 'No direct summary points extracted.'],
    extractedLinks: page.links.slice(0, 10),
    timestamp: Date.now(),
  };
}

/**
 * Executes Deep Search (live web search + top public page extraction) and optionally
 * synthesizes the answer via the active local llama-server while strictly preserving citations.
 */
export async function deepSearchAndSynthesize(params: {
  query: string;
  maxResults?: number;
  llamaEndpoint?: string;
  modelName?: string;
  searxngUrl?: string;
}): Promise<DeepSearchReport> {
  const results = await searchWeb(params.query, params.maxResults || 5, {
    throwOnError: true,
    searxngUrl: params.searxngUrl,
    category: 'deep_search',
    deepSearchExplicitlyEnabled: true,
  });
  const topCandidates = results.slice(0, 3);

  const extractedPages = await Promise.allSettled(
    topCandidates.map(r =>
      fetchAndExtractPage(r.url, {
        category: 'deep_search',
        deepSearchExplicitlyEnabled: true,
      })
    )
  );

  const sources: DeepSearchSource[] = results.map((r, idx) => {
    const settled = idx < extractedPages.length ? extractedPages[idx] : undefined;
    const extractedText = settled && settled.status === 'fulfilled'
      ? settled.value.text.slice(0, 2200)
      : undefined;
    return {
      index: idx + 1,
      title: r.title,
      url: r.url,
      domain: r.domain,
      snippet: r.snippet,
      extractedText,
    };
  });

  let answer = '';
  let synthesizedByLlm = false;

  if (params.llamaEndpoint) {
    const contextBlock = sources
      .map(s => `[${s.index}] ${s.title} (${s.url})\nSnippet: ${s.snippet}${s.extractedText ? `\nExcerpt: ${s.extractedText.slice(0, 1400)}` : ''}`)
      .join('\n\n');

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 35_000);
      const llmRes = await fetch(`${params.llamaEndpoint.replace(/\/+$/, '')}/v1/chat/completions`, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: params.modelName || 'local-gguf',
          messages: [
            {
              role: 'system',
              content:
                'You are OmniDesk AI synthesizing verified Deep Search results. Answer the user query clearly using ONLY facts present in the numbered sources below. Cite claims inline using [1], [2], etc., and preserve exact source attribution. If sources lack a detail, state that clearly.',
            },
            {
              role: 'user',
              content: `Query: ${params.query}\n\nRetrieved Sources:\n${contextBlock}`,
            },
          ],
          temperature: 0.3,
          max_tokens: 900,
          stream: false,
        }),
      });
      clearTimeout(timer);
      if (llmRes.ok) {
        const llmData: any = await llmRes.json();
        const content = llmData?.choices?.[0]?.message?.content?.trim();
        if (content) {
          answer = content;
          synthesizedByLlm = true;
        }
      }
    } catch {
      // Fall back to deterministic cited extract summary below
    }
  }

  if (!answer) {
    const bulletLines = sources.map(s => {
      const detail = s.extractedText ? s.extractedText.slice(0, 260).trim() + '...' : s.snippet;
      return `- [${s.index}] **${s.title}** (${s.domain}): ${detail || s.url}`;
    });
    answer =
      `Collected ${sources.length} verified web sources for "${params.query}" (deterministic excerpt summary — start/load a local GGUF model for full narrative synthesis):\n\n` +
      bulletLines.join('\n');
  }

  return {
    query: params.query,
    synthesizedByLlm,
    answer,
    sources,
    timestamp: Date.now(),
  };
}
