/* YouTube IFrame Player fallback for tracks without a store preview. */
import { traced } from '../services/trace';

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement | string, opts: unknown) => YtPlayer; PlayerState: Record<string, number> };
    onYouTubeIframeAPIReady?: () => void;
  }
}

export interface YtPlayer {
  getPlayerState(): number;
  loadVideoById(opts: { videoId: string; startSeconds?: number }): void;
  cueVideoById(opts: { videoId: string; startSeconds?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(s: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  setVolume(v: number): void;
  destroy(): void;
}

let apiPromise: Promise<void> | null = null;

export function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => reject(new Error('Could not load YouTube'));
    document.head.appendChild(s);
  });
  return apiPromise;
}

export function parseYouTubeId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = /(?:youtu\.be\/|v=|\/embed\/|\/shorts\/|music\.youtube\.com\/watch\?v=)([\w-]{11})/.exec(s);
  return m ? m[1] : null;
}

export function youtubeSearchUrl(artist: string, title: string): string {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${artist} ${title}`)}`;
}

export async function createPlayer(host: HTMLElement, onError?: (code: number) => void): Promise<YtPlayer> {
  await loadYouTubeApi();
  return new Promise((resolve) => {
    host.replaceChildren();
    const el = document.createElement('div');
    host.appendChild(el);
    const p = new window.YT!.Player(el, {
      width: '100%',
      height: '100%',
      playerVars: { playsinline: 1, controls: 0, disablekb: 1, modestbranding: 1, rel: 0, fs: 0, iv_load_policy: 3 },
      events: {
        onReady: () => resolve(p),
        onError: (e: { data: number }) => onError?.(e.data),
      },
    });
  });
}

/**
 * Find a video for a song with the YouTube Data API (user's own key, set in Settings).
 * Each search costs 100 of the free 10,000 daily quota units, so callers cap usage.
 */
async function searchYouTubeRaw(key: string, artist: string, title: string): Promise<string | null> {
  if (!key) return null;
  const q = `${artist} ${title}`;
  const url = `https://www.googleapis.com/youtube/v3/search?${new URLSearchParams({ part: 'snippet', type: 'video', maxResults: '5', videoEmbeddable: 'true', q, key })}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res?.ok) return null;
  const data = (await res.json()) as { items?: { id?: { videoId?: string }; snippet?: { title?: string; channelTitle?: string } }[] };
  const words = title
    .toLowerCase()
    .replace(/[([].*?[)\]]/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
  const bad = /cover|piano|lofi|lo-fi|remix|reaction|tutorial|8[- ]?bit|nightcore|karaoke/i;
  const hit = (data.items ?? []).find((it) => {
    const t = (it.snippet?.title ?? '').toLowerCase();
    return it.id?.videoId && !bad.test(t) && words.filter((w) => t.includes(w)).length >= Math.min(2, words.length);
  });
  return hit?.id?.videoId ?? null;
}

// ---- traced exports (build log) ----
export const searchYouTube = (...args: Parameters<typeof searchYouTubeRaw>): ReturnType<typeof searchYouTubeRaw> =>
  traced('youtube', 'search video (Data API)', { key: args[0] ? '(set)' : '(none)', artist: args[1], title: args[2] }, () => searchYouTubeRaw(...args)) as ReturnType<typeof searchYouTubeRaw>;
