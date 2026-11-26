import { traced } from '../services/trace';
import { getJson } from '../lib/net';

export interface WebResult {
  title: string;
  url: string;
  content: string;
}

/**
 * Optional open web search through a SearXNG instance the user configured.
 * The instance must have JSON output and CORS enabled.
 */
async function searxSearchRaw(base: string, query: string, max = 8): Promise<WebResult[]> {
  if (!base) return [];
  const url = `${base.replace(/\/+$/, '')}/search?${new URLSearchParams({ q: query, format: 'json' })}`;
  const r = await getJson<{ results?: WebResult[] }>(url, undefined, 15000);
  return (r.results ?? [])
    .filter((x) => typeof x?.url === 'string')
    .slice(0, max)
    .map((x) => ({ title: String(x.title ?? ''), url: x.url, content: String(x.content ?? '') }));
}

/** If the result is a Wikipedia article, return {lang, title} so we can fetch it via the API. */
export function wikipediaRef(url: string): { lang: string; title: string } | null {
  const m = /^https?:\/\/([a-z-]+)\.(?:m\.)?wikipedia\.org\/wiki\/([^?#]+)/.exec(url);
  return m ? { lang: m[1], title: decodeURIComponent(m[2]).replace(/_/g, ' ') } : null;
}

// ---- traced exports (build log) ----
export const searxSearch = (...args: Parameters<typeof searxSearchRaw>): ReturnType<typeof searxSearchRaw> =>
  traced('searxng', 'web search', { base: args[0], query: args[1], max: args[2] }, () => searxSearchRaw(...args), { summarize: (r) => r.map((x) => `${x.title} – ${x.url}`) }) as ReturnType<typeof searxSearchRaw>;
