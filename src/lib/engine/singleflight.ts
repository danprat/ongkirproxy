const GLOBAL_INFLIGHT_KEY = "__ongkirProxyInFlightMap";

function getInFlightMap(): Map<string, Promise<unknown>> {
  const g = globalThis as unknown as Record<
    string,
    Map<string, Promise<unknown>> | undefined
  >;
  if (!g[GLOBAL_INFLIGHT_KEY]) {
    g[GLOBAL_INFLIGHT_KEY] = new Map<string, Promise<unknown>>();
  }
  return g[GLOBAL_INFLIGHT_KEY]!;
}

export function runSingleflight<T>(
  key: string,
  fn: () => Promise<T>
): Promise<{ value: T; coalesced: boolean }> {
  const map = getInFlightMap();
  const existing = map.get(key) as Promise<T> | undefined;
  if (existing) {
    return existing.then((value) => ({ value, coalesced: true }));
  }

  const promise = fn().finally(() => {
    map.delete(key);
  });
  map.set(key, promise);
  return promise.then((value) => ({ value, coalesced: false }));
}
