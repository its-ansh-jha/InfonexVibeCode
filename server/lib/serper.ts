export interface SerperSearchResult {
  title: string;
  link: string;
  snippet: string;
  source?: string;
  date?: string;
}

export interface SerperWebSearchResponse {
  query: string;
  answerBox?: Record<string, any> | null;
  results: SerperSearchResult[];
}

// Backward-compatible export name. The provider is TinyFish.
export async function webSearch(query: string, limit = 5): Promise<SerperWebSearchResponse> {
  const { tinyfishSearch } = await import("./tinyfish.js");
  return tinyfishSearch(query, limit);
}
