export interface TinyfishSearchResult {
  title: string;
  link: string;
  snippet: string;
  source?: string;
  date?: string;
}

export interface TinyfishSearchResponse {
  query: string;
  results: TinyfishSearchResult[];
  answerBox?: Record<string, any> | null;
  raw?: any;
}

export interface TinyfishFetchPage {
  url: string;
  finalUrl: string;
  title: string;
  excerpt: string;
  content: string;
  contentLength: number;
  status?: number;
  statusText?: string;
  contentType?: string;
  truncated: boolean;
  wordCount: number;
  raw?: any;
}

export interface TinyfishFetchResponse {
  pages: TinyfishFetchPage[];
  raw?: any;
}

export interface TinyfishBrowserSession {
  sessionId: string;
  cdpUrl: string;
  baseUrl: string;
  url?: string;
  raw?: any;
}

function tinyfishApiKey(): string {
  const apiKey = process.env.TINYFISH_API_KEY || "";
  if (!apiKey) {
    throw new Error("TINYFISH_API_KEY is not set");
  }
  return apiKey;
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function wordCount(content: string): number {
  return content ? content.split(/\s+/).filter(Boolean).length : 0;
}

function normalizeSearchResults(data: any, limit: number): TinyfishSearchResult[] {
  const candidates =
    (Array.isArray(data?.results) && data.results) ||
    (Array.isArray(data?.organic) && data.organic) ||
    (Array.isArray(data?.items) && data.items) ||
    (Array.isArray(data) && data) ||
    [];

  return candidates
    .slice(0, limit)
    .map((item: any) => ({
      title: asText(item?.title || item?.name),
      link: asText(item?.link || item?.url || item?.href),
      snippet: asText(item?.snippet || item?.description || item?.content || item?.text),
      source: asText(item?.source || item?.site || item?.domain) || undefined,
      date: asText(item?.date || item?.publishedDate || item?.published_at) || undefined,
    }))
    .filter((item: TinyfishSearchResult) => item.title || item.link || item.snippet);
}

function normalizeFetchPage(item: any, fallbackUrl: string, maxChars: number): TinyfishFetchPage {
  const content = asText(
    item?.content ||
      item?.markdown ||
      item?.text ||
      item?.body ||
      item?.html ||
      item?.extracted_content,
  );
  const limited = content.slice(0, maxChars);
  const title = asText(item?.title || item?.metadata?.title);
  const finalUrl = asText(item?.finalUrl || item?.final_url || item?.url) || fallbackUrl;
  const contentType = asText(item?.contentType || item?.content_type || item?.headers?.["content-type"]);

  return {
    url: fallbackUrl,
    finalUrl,
    title,
    excerpt: asText(item?.excerpt || item?.summary) || limited.slice(0, 600),
    content: limited,
    contentLength: content.length,
    status: typeof item?.status === "number" ? item.status : typeof item?.statusCode === "number" ? item.statusCode : undefined,
    statusText: asText(item?.statusText || item?.status_text) || undefined,
    contentType: contentType || undefined,
    truncated: content.length > limited.length,
    wordCount: wordCount(limited),
    raw: item,
  };
}

export async function tinyfishSearch(query: string, limit = 5): Promise<TinyfishSearchResponse> {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) {
    throw new Error("Search query is required");
  }
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 5, 1), 10);

  const url = new URL("https://api.search.tinyfish.ai");
  url.searchParams.set("query", normalizedQuery);

  const response = await fetch(url, {
    headers: {
      "X-API-Key": tinyfishApiKey(),
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`TinyFish Search API error: ${response.status} ${response.statusText}${detail ? ` - ${detail.slice(0, 200)}` : ""}`);
  }

  const data = await response.json();
  return {
    query: normalizedQuery,
    answerBox: data?.answerBox || data?.answer_box || null,
    results: normalizeSearchResults(data, safeLimit),
    raw: data,
  };
}

export async function tinyfishFetch(urls: string[], maxChars = 12000): Promise<TinyfishFetchResponse> {
  const normalizedUrls = urls
    .map((url) => url.trim())
    .filter(Boolean)
    .slice(0, 10);
  if (normalizedUrls.length === 0) {
    throw new Error("tinyfish_fetch requires at least one URL");
  }
  for (const url of normalizedUrls) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new Error(`Invalid URL: ${url}`);
    }
    if (!["http:", "https:"].includes(parsed.protocol)) {
      throw new Error(`TinyFish Fetch only supports http and https URLs: ${url}`);
    }
  }

  const response = await fetch("https://api.fetch.tinyfish.ai", {
    method: "POST",
    headers: {
      "X-API-Key": tinyfishApiKey(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ urls: normalizedUrls }),
    signal: AbortSignal.timeout(60000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`TinyFish Fetch API error: ${response.status} ${response.statusText}${detail ? ` - ${detail.slice(0, 200)}` : ""}`);
  }

  const data = await response.json();
  const candidates =
    (Array.isArray(data?.pages) && data.pages) ||
    (Array.isArray(data?.results) && data.results) ||
    (Array.isArray(data?.documents) && data.documents) ||
    (Array.isArray(data) && data) ||
    [];
  const limit = Math.min(Math.max(1000, maxChars), 30000);
  const pages = candidates.length > 0
    ? candidates.map((item: any, index: number) => normalizeFetchPage(item, normalizedUrls[index] || asText(item?.url), limit))
    : normalizedUrls.map((url) => normalizeFetchPage(data, url, limit));

  return { pages, raw: data };
}

export async function fetchTinyfishPage(url: string, maxChars = 12000): Promise<TinyfishFetchPage> {
  const result = await tinyfishFetch([url], maxChars);
  const page = result.pages[0];
  if (!page) {
    throw new Error(`TinyFish Fetch returned no page for ${url}`);
  }
  return page;
}

export async function createTinyfishBrowserSession(url?: string): Promise<TinyfishBrowserSession> {
  const body = url?.trim() ? { url: url.trim() } : {};
  const response = await fetch("https://api.browser.tinyfish.ai", {
    method: "POST",
    headers: {
      "X-API-Key": tinyfishApiKey(),
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(90000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`TinyFish Browser API error: ${response.status} ${response.statusText}${detail ? ` - ${detail.slice(0, 200)}` : ""}`);
  }

  const data = await response.json();
  return {
    sessionId: asText(data?.session_id || data?.sessionId),
    cdpUrl: asText(data?.cdp_url || data?.cdpUrl),
    baseUrl: asText(data?.base_url || data?.baseUrl),
    url: url?.trim() || undefined,
    raw: data,
  };
}

