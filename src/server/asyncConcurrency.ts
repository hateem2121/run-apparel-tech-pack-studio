/**
 * Default concurrency cap for bounded parallel R2 object reads during batch exports
 * and multi-asset PDF publishing. Kept within 6-8 to avoid exhausting Cloudflare Workers
 * subrequest limits or memory buffers.
 */
export const BATCH_R2_READ_CONCURRENCY = 8;

/**
 * Maps over `items` with at most `concurrency` in-flight async workers at once,
 * preserving the exact input order in the returned array.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (true) {
      const current = nextIndex;
      if (current >= items.length) {
        return;
      }
      nextIndex = current + 1;
      results[current] = await worker(items[current], current);
    }
  }

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}
