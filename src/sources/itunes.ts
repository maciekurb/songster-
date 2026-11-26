import { jsonp, rateLimiter } from '../lib/net';
import { traced } from '../services/trace';
import { artistMatches, titleMatches } from '../lib/normalize';
import { yearOf } from '../lib/year';

// iTunes Search allows roughly 20 requests / minute.
const limit = rateLimiter(3000, 1);

interface ItResult {
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  releaseDate?: string;
  artworkUrl100?: string;
}

export interface ItMatch {
  previewUrl?: string;
  year: number | null;
  coverUrl?: string;
}

export async function findItunes(artist: string, title: string, country = 'US'): Promise<ItMatch | null> {
  return traced('itunes', 'search song', { artist, title, country }, () => findItunesRaw(artist, title, country));
}

async function findItunesRaw(artist: string, title: string, country: string): Promise<ItMatch | null> {
  const term = encodeURIComponent(`${artist} ${title}`);
  const res = await limit(() =>
    jsonp<{ results?: ItResult[] }>(`https://itunes.apple.com/search?term=${term}&media=music&entity=song&limit=15&country=${country}`),
  ).catch(() => null);
  const list = (res?.results ?? []).filter(
    (r) => r.trackName && r.artistName && titleMatches(r.trackName, title) && artistMatches(r.artistName, artist),
  );
  if (!list.length) return null;
  const years = list.map((r) => yearOf(r.releaseDate)).filter((y): y is number => !!y);
  const withPreview = list.find((r) => r.previewUrl);
  return {
    previewUrl: withPreview?.previewUrl,
    year: years.length ? Math.min(...years) : null,
    coverUrl: (withPreview ?? list[0]).artworkUrl100?.replace('100x100', '300x300'),
  };
}
