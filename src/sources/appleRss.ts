/**
 * Apple Marketing Tools RSS Feeds (unauthenticated JSON charts by country):
 * keeps recent/trending categories up to date past any local AI model's training cutoff.
 */
import { cached } from '../db/schema';
import { yearOf } from '../lib/year';
import { traced } from '../services/trace';

export interface ChartSong {
  artist: string;
  title: string;
  year: number | null;
  url?: string;
}

const COUNTRY_CODES: Record<string, string> = {
  poland: 'pl',
  'united states': 'us',
  usa: 'us',
  'united kingdom': 'gb',
  uk: 'gb',
  germany: 'de',
  france: 'fr',
  spain: 'es',
  italy: 'it',
  japan: 'jp',
  sweden: 'se',
  canada: 'ca',
  australia: 'au',
  brazil: 'br',
  mexico: 'mx',
  'south korea': 'kr',
  korea: 'kr',
  netherlands: 'nl',
  ukraine: 'ua',
  czechia: 'cz',
  'czech republic': 'cz',
};

export function storefrontCode(country?: string, lang?: string): string {
  if (country) {
    const k = country.trim().toLowerCase();
    if (COUNTRY_CODES[k]) return COUNTRY_CODES[k];
    if (/^[a-z]{2}$/.test(k)) return k;
  }
  return lang === 'pl' ? 'pl' : 'us';
}

export function appleRssUrl(countryCode: string, limit = 100): string {
  const safeLimit = limit <= 10 ? 10 : limit <= 25 ? 25 : limit <= 50 ? 50 : 100;
  return `https://rss.marketingtools.apple.com/api/v2/${countryCode.toLowerCase()}/music/most-played/${safeLimit}/songs.json`;
}

export interface AppleRssFeed {
  feed?: {
    results?: {
      artistName?: string;
      name?: string;
      releaseDate?: string;
      url?: string;
    }[];
  };
}

export function parseAppleRss(data: AppleRssFeed): ChartSong[] {
  const out: ChartSong[] = [];
  for (const r of data?.feed?.results ?? []) {
    const artist = r.artistName?.trim();
    const title = r.name?.trim();
    if (!artist || !title) continue;
    out.push({ artist, title, year: yearOf(r.releaseDate), url: r.url });
  }
  return out;
}

async function mostPlayedRaw(country?: string, lang?: string, limit = 100): Promise<ChartSong[]> {
  const cc = storefrontCode(country, lang);
  return cached(`apple-rss:${cc}:${limit}`, 24 * 864e5, async () => {
    const res = await fetch(appleRssUrl(cc, limit), { signal: AbortSignal.timeout(12_000) });
    if (!res.ok) throw new Error(`Apple RSS HTTP ${res.status}`);
    return parseAppleRss((await res.json()) as AppleRssFeed);
  }).catch(() => []);
}

export const appleMostPlayed = (country?: string, lang?: string, limit = 100): Promise<ChartSong[]> =>
  traced('apple-rss', 'most played songs', { country: storefrontCode(country, lang), limit }, () => mostPlayedRaw(country, lang, limit), {
    summarize: (rows) => ({ count: rows.length, sample: rows.slice(0, 6).map((r) => `${r.artist} – ${r.title}`) }),
  });
