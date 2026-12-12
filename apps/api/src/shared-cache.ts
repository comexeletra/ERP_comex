/**
 * A short cache for a heavy calculation that many requests repeat in a burst (the Follow Up recalculates every row for each
 * request). Requests with the same key share the calculation that is running and reuse its result for `ttlMs`; a failure
 * is never kept. The calculation is cancelled only when every request waiting for it is gone, so one request that left
 * (the screen replaced it by a newer one) does not take the answer away from the others.
 */
export type SharedCache<T> = {
  /** The value of `key`: the cached one, the one being calculated or a new calculation, started with `compute`. */
  get(key: string, compute: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T>;
  readonly size: number;
};

type Entry<T> = { promise: Promise<T>; waiters: number; controller: AbortController; settledAt: number | null };

export function createSharedCache<T>({ ttlMs, maxEntries, now = Date.now }: {
  ttlMs: number; maxEntries: number; now?: () => number;
}): SharedCache<T> {
  if (!Number.isFinite(ttlMs) || ttlMs < 0) throw new RangeError("O tempo do cache deve ser zero ou positivo.");
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new RangeError("O limite de entradas do cache deve ser um inteiro positivo.");
  const entries = new Map<string, Entry<T>>();

  const purge = () => {
    for (const [key, entry] of entries) if (entry.settledAt !== null && now() - entry.settledAt >= ttlMs) entries.delete(key);
  };
  /** A request is no longer waiting: the calculation stops when nobody waits for it and it has not finished. */
  const release = (key: string, entry: Entry<T>) => {
    entry.waiters--;
    if (entry.waiters > 0 || entry.settledAt !== null) return;
    if (entries.get(key) === entry) entries.delete(key);
    entry.controller.abort();
  };

  return {
    get size() { return entries.size; },
    get(key, compute, signal) {
      purge();
      let entry = entries.get(key);
      if (!entry) {
        const controller = new AbortController();
        const created: Entry<T> = { promise: undefined as unknown as Promise<T>, waiters: 0, controller, settledAt: null };
        created.promise = new Promise<T>(settle => settle(compute(controller.signal)));
        created.promise.then(() => { created.settledAt = now(); },
          () => { if (entries.get(key) === created) entries.delete(key); });
        entries.set(key, created);
        // The oldest entry makes room; whoever still waits for it keeps its promise.
        while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
        entry = created;
      }
      const joined = entry;
      joined.waiters++;
      if (signal) {
        if (signal.aborted) release(key, joined);
        else signal.addEventListener("abort", () => release(key, joined), { once: true });
      }
      return joined.promise;
    },
  };
}
