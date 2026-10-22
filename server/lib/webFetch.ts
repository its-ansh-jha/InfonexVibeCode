export interface WebFetchResult {
  url: string;
  finalUrl: string;
  title: string;
  excerpt: string;
  content: string;
  contentLength: number;
  status: number;
  statusText: string;
  contentType: string;
  truncated: boolean;
  wordCount: number;
}

// Backward-compatible export name. The provider is TinyFish.
export async function fetchWebPage(url: string, maxChars = 12000): Promise<WebFetchResult> {
  const { fetchTinyfishPage } = await import("./tinyfish.js");
  const page = await fetchTinyfishPage(url, maxChars);
  return {
    url: page.url,
    finalUrl: page.finalUrl,
    title: page.title,
    excerpt: page.excerpt,
    content: page.content,
    contentLength: page.contentLength,
    status: page.status || 200,
    statusText: page.statusText || "OK",
    contentType: page.contentType || "",
    truncated: page.truncated,
    wordCount: page.wordCount,
  };
}
