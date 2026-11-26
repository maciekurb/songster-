/**
 * Songlink / Odesli (https://api.song.link/) — keyless, CORS-enabled cross-platform music link
 * resolver (10 req/min). Invoked strictly on-demand when the player taps "Open in Spotify / Apple Music"
 * on a revealed card.
 */
import { cached } from '../db/schema';

export interface StreamingLinks {
  pageUrl?: string;
  spotify?: string;
  appleMusic?: string;
  youtubeMusic?: string;
  deezer?: string;
}

interface SonglinkPayload {
  pageUrl?: string;
  linksByPlatform?: Record<string, { url?: string }>;
}

export async function resolveStreamingLinks(deezerId?: number): Promise<StreamingLinks | null> {
  if (!deezerId) return null;
  const srcUrl = `https://www.deezer.com/track/${deezerId}`;
  return cached(`songlink:dz:${deezerId}`, 30 * 864e5, async () => {
    const qs = new URLSearchParams({ url: srcUrl });
    const res = await fetch(`https://api.song.link/v1-alpha.1/links?${qs}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Songlink HTTP ${res.status}`);
    const j = (await res.json()) as SonglinkPayload;
    return {
      pageUrl: j.pageUrl,
      spotify: j.linksByPlatform?.spotify?.url,
      appleMusic: j.linksByPlatform?.appleMusic?.url,
      youtubeMusic: j.linksByPlatform?.youtubeMusic?.url,
      deezer: j.linksByPlatform?.deezer?.url ?? srcUrl,
    };
  }).catch(() => ({ deezer: srcUrl }));
}
