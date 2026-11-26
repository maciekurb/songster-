import { trackKey } from '../../lib/normalize';
import { artistTop } from '../../sources/deezer';
import { pickThemes, soundtrackTracks } from '../soundtrack';
import type { Candidate, Ctx, Entity } from '../types';

/**
 * Step 5: ordered song options for one entity, best first. Step 6 takes options from the front
 * until it has enough playable ones, so the order is the decision.
 * - works: soundtrack tracks prioritized by main-theme keywords and Deezer popularity rank
 * - artists: songs named by the sources (most sources first), then the artist's Deezer top tracks
 */
export async function optionsFor(ctx: Ctx, e: Entity): Promise<Candidate[]> {
  const n = ctx.perEntity;
  if (e.kind === 'work') {
    const { tracks, trace } = await soundtrackTracks(e, ctx.intent.workType, n);
    const ordered = pickThemes(tracks, (t) => t.title, n);
    ctx.tracer.decision(`soundtrack: ${e.title}`, {
      source: 'app',
      input: { work: e.title, year: e.year, composers: e.composers, wanted: n, ...trace },
      output: {
        order: ordered.slice(0, 8).map((t) => `${t.title} – ${t.artist}${t.dz ? ` (rank ${t.dz.rank ?? '–'})` : ' (no Deezer audio)'}`),
        pickedBy: 'theme words + Deezer rank',
      },
      status: ordered.length ? 'ok' : 'empty',
    });
    return ordered;
  }
  // Artist: known songs first (found by more sources, then Deezer rank), then Deezer top tracks.
  const known = [...e.songs].sort((a, b) => b.hits - a.hits || (b.dz?.rank ?? 0) - (a.dz?.rank ?? 0));
  const seen = new Set(known.map((c) => trackKey(c.artist, c.title)));
  const top: Candidate[] = [];
  if (e.dzArtistId && known.length < Math.max(3, n + 2)) {
    for (const t of await artistTop(e.dzArtistId, Math.max(10, n + 5)).catch(() => [])) {
      const c: Candidate = { artist: t.artist.name, title: t.title_short ?? t.title, dz: t, source: 'deezer top', hits: 1 };
      const k = trackKey(c.artist, c.title);
      if (!seen.has(k)) seen.add(k) && top.push(c);
    }
  }
  return [...known, ...top];
}
