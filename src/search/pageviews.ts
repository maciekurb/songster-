/**
 * Wikipedia pageviews (Wikimedia REST API, CORS-enabled, no key): the most reliable keyless
 * popularity signal for films, games and series. Views are summed over the last full months.
 */
import { cached } from '../db/schema';
import { rateLimiter } from '../lib/net';
import { traced } from '../services/trace';

// Wikimedia asks for at most 100 req/s; stay far below.
const limit = rateLimiter(50, 4);
const API = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article';

const ymd = (d: Date) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}00`;

/** First day of the month `months` before this one, and the last day of the previous month. */
export function monthRange(months: number, now = new Date()): { start: string; end: string } {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, 1));
  return { start: ymd(start), end: ymd(end) };
}

export function pageviewsUrl(title: string, lang: string, months: number, now = new Date()): string {
  const { start, end } = monthRange(months, now);
  return `${API}/${lang}.wikipedia/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/monthly/${start}/${end}`;
}

/** Sum of user views over the last `months` full months: 0 when the article has none, null on error. */
async function pageviewsRaw(title: string, lang = 'en', months = 12): Promise<number | null> {
  return cached(`pv:${lang}:${months}:${title}`, 7 * 864e5, () =>
    limit(async () => {
      const res = await fetch(pageviewsUrl(title, lang, months), { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) return 0;
      if (!res.ok) throw new Error(`pageviews HTTP ${res.status}`);
      const j = (await res.json()) as { items?: { views?: number }[] };
      return (j.items ?? []).reduce((a, x) => a + (x.views ?? 0), 0);
    }),
  ).catch(() => null);
}

export const pageviews = (...args: Parameters<typeof pageviewsRaw>): ReturnType<typeof pageviewsRaw> =>
  traced('pageviews', 'article views', { title: args[0], lang: args[1] ?? 'en' }, () => pageviewsRaw(...args)) as ReturnType<typeof pageviewsRaw>;
