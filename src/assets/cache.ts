const caches: Array<Map<unknown, Promise<unknown>>> = []

/**
 * A cache for `loadOnce` that `clearAssetCache` empties. Each loader makes its
 * cache here, because what it decoded from a file is as old as the file.
 */
export function createAssetCache<K, V>(): Map<K, Promise<V>> {
  const cache = new Map<K, Promise<V>>()
  caches.push(cache as Map<unknown, Promise<unknown>>)
  return cache
}

export function clearAllAssetCaches(): void {
  for (const cache of caches) cache.clear()
}

/**
 * Returns the Promise in `cache` for `key`, or starts `load` and keeps its
 * Promise there, so each call for one key shares one load. A load that
 * fails leaves the cache, so the next call (or a Suspense retry) loads again.
 */
export function loadOnce<K, V>(
  cache: Map<K, Promise<V>>,
  key: K,
  load: () => Promise<V>,
): Promise<V> {
  const cached = cache.get(key)
  if (cached) return cached
  const promise = load()
  cache.set(key, promise)
  promise.catch(() => {
    // A clear and a new load can come before this failure. Keep the new one.
    if (cache.get(key) === promise) cache.delete(key)
  })
  return promise
}
