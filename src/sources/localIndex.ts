/**
 * Reader for small static JSON indexes in public/<name>/ (built by scripts/build-*-index.py):
 * a manifest.json plus shards <xx>.json, each a map from id to a compact row. Shards are fetched
 * on demand and kept in memory (and by the service worker). `undefined` = index not installed.
 */
export interface IndexManifest {
  version: number;
  built: string;
  count: number;
}

export function shardIndex<Row>(name: string) {
  const base = `${import.meta.env?.BASE_URL ?? './'}${name}`;
  const getJson = async <T>(path: string): Promise<T | null> => {
    try {
      const res = await fetch(`${base}/${path}`);
      // The dev server / SPA fallback answers missing files with index.html.
      if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
      return (await res.json()) as T;
    } catch {
      return null;
    }
  };
  let manifest: Promise<IndexManifest | null> | null = null;
  const shards = new Map<string, Promise<Record<string, Row> | null>>();
  return {
    manifest(): Promise<IndexManifest | null> {
      return (manifest ??= getJson<IndexManifest>('manifest.json').then((m) => (m && m.version === 1 ? m : null)));
    },
    /** The row for `id` in shard `shard`: Row, null (not in the index), undefined (no index). */
    async get(shard: string, id: string): Promise<Row | null | undefined> {
      if (!(await this.manifest())) return undefined;
      if (!shards.has(shard)) shards.set(shard, getJson<Record<string, Row>>(`${shard}.json`));
      const data = await shards.get(shard)!;
      return data?.[id] ?? null;
    },
  };
}
