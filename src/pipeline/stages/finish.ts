import { db, type Category, type Track } from '../../db/schema';
import { checkAbort } from '../../lib/net';
import { trackId } from '../../lib/normalize';
import { resolveYear, yearOf } from '../../lib/year';
import { getTrack } from '../../sources/deezer';
import { firstReleaseYears } from '../../sources/musicbrainz';
import { pool } from '../util';
import type { Accepted, Ctx } from '../types';

/** Step 7: original release years, then save tracks and the category. */
export async function save(ctx: Ctx, final: Accepted[], o: { name: string; categoryId?: string; builtIn?: boolean; suggested: number }): Promise<Category> {
  const { tracer, intent } = ctx;
  tracer.setPhase('years', 'Strong sources (work year, Wikidata, charts) → local MusicBrainz database → live MusicBrainz fallback → store dates (uncertain)');
  ctx.progress({ phase: 'years', done: 0, total: final.length });
  // Soundtracks: the work's year is the answer.
  const needMb = intent.mode === 'works' || intent.mode === 'single_work' ? [] : final.filter((v) => !v.c.strongYear);
  let busyLogged = false;
  const ys = await firstReleaseYears(
    needMb.map((v) => ({ artist: v.c.artist, title: v.c.title, work: v.c.work, album: v.dz?.album?.title })),
    (done) => ctx.progress({ phase: 'years', done, total: needMb.length }),
    ctx.signal,
    (remaining) => {
      if (busyLogged) return;
      busyLogged = true;
      ctx.log(`MusicBrainz is busy; using chart/store dates for ${remaining} songs (marked “year uncertain”).`);
    },
  );
  checkAbort(ctx.signal);
  const mbYears = new Map(needMb.map((v, j) => [v, ys[j]]));
  const dzYears = new Map<number, number | null>();
  await pool(
    final.filter((v) => v.dz && !v.c.strongYear && !mbYears.get(v) && !v.dz.album?.release_date),
    4,
    async (v) => {
      const full = await getTrack(v.dz!.id);
      dzYears.set(v.dz!.id, yearOf(full?.release_date ?? full?.album?.release_date));
    },
  );

  tracer.setPhase('save');
  ctx.progress({ phase: 'save' });
  const existing = new Map((await db.tracks.bulkGet(final.map((v) => trackId(v.c.artist, v.c.title)))).filter(Boolean).map((t) => [t!.id, t!]));
  const tracks: Track[] = final.map((v) => {
    const id = trackId(v.c.artist, v.c.title);
    const prev = existing.get(id);
    const yc = {
      wikidata: v.c.strongSource === 'wikidata' ? v.c.strongYear : null,
      work: v.c.strongSource === 'work' ? v.c.strongYear : null,
      musicbrainz: mbYears.get(v) ?? null,
      chart: v.c.chartYear ?? null,
      itunes: v.itYear ?? null,
      deezer: v.dz ? (yearOf(v.dz.album?.release_date) ?? dzYears.get(v.dz.id) ?? null) : null,
    };
    const y = resolveYear(yc);
    tracer.decision(`year: ${v.c.artist} – ${v.c.title}`, { input: yc, output: { year: y.year, source: y.source, uncertain: y.uncertain } });
    const t: Track = {
      id,
      artist: v.c.artist,
      title: v.c.title,
      year: y.year,
      yearSource: y.source,
      yearUncertain: y.uncertain,
      work: v.c.work,
      deezerId: v.dz?.preview ? v.dz.id : undefined,
      previewUrl: v.dz?.preview || v.itPreview,
      previewSource: v.dz?.preview ? 'deezer' : v.itPreview ? 'itunes' : undefined,
      youtubeId: v.ytId,
      coverUrl: v.dz?.album?.cover_medium ?? v.cover,
      rank: v.dz?.rank,
    };
    // Keep the user's manual edits.
    if (prev?.yearSource === 'manual') Object.assign(t, { year: prev.year, yearSource: 'manual', yearUncertain: false });
    if (prev?.youtubeId) t.youtubeId = prev.youtubeId;
    return t;
  });
  await db.tracks.bulkPut(tracks);
  const cat: Category = {
    id: o.categoryId ?? crypto.randomUUID(),
    name: o.name,
    query: ctx.prompt,
    builtIn: !!o.builtIn,
    trackIds: tracks.map((t) => t.id),
    createdAt: Date.now(),
    stats: { suggested: o.suggested, verified: tracks.length },
  };
  await db.categories.put(cat);
  tracer.decision('saved category', { output: { id: cat.id, name: cat.name, songs: tracks.length } });
  ctx.progress({ phase: 'done' });
  ctx.log(`Saved “${cat.name}” with ${tracks.length} songs`);
  return cat;
}
