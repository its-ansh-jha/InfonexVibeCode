export interface SettledResult<T, R> {
  item: T;
  ok: boolean;
  value?: R;
  error?: any;
}

/**
 * Run `fn` over `items` with at most `limit` in flight at once.
 * allSettled semantics: one failure never aborts the batch — each result
 * records ok/value/error and preserves input order.
 */
export async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<SettledResult<T, R>[]> {
  const results: SettledResult<T, R>[] = new Array(items.length);
  let next = 0;

  async function worker(): Promise<void> {
    while (true) {
      const i = next++;
      if (i >= items.length) return;
      try {
        results[i] = { item: items[i], ok: true, value: await fn(items[i], i) };
      } catch (error) {
        results[i] = { item: items[i], ok: false, error };
      }
    }
  }

  const workers = Array.from(
    { length: Math.max(1, Math.min(limit, items.length)) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}
