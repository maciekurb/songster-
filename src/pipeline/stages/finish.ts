import { db, type Category, type Track } from '../../db/schema';
import { checkAbort } from '../../lib/net';
import { trackId } from '../../lib/normalize';
import { yearOf } from '../../lib/year';
import { resolveTracksMetadata } from '../../services/resolve';
import type { Accepted, Ctx } from '../types';

/** Step 7: original release years & work detection, then save tracks and the category. */
export async function save(ctx: Ctx, final: Accepted[], o: { name: string; categoryId?: string; builtIn?: boolean; suggested: number }): Promise<Category> {
  const { tracer, intent, settings } = ctx;
  tracer.setPhase('years', 'Original recording year (MusicBrainz / Wikidata) → game/movie/TV work year fallback → store dates (uncertain)');
  ctx.progress({ phase: 'years', done: 0, total: final.length });

  const existing = new Map((await db.tracks.bulkGet(final.map((v) => trackId(v.c.artist, v.c.title)))).filter(Boolean).map((t) => [t!.id, t!]));
  let busyLogged = false;
  const lang = settings.wikiLang || settings.lang || intent.lang || 'en';
  const resolved = await resolveTracksMetadata(
    final.map((v) => {
      const id = trackId(v.c.artist, v.c.title);
      const prev = existing.get(id);
      return {
        artist: v.c.artist,
        title: v.c.title,
        album: v.dz?.album?.title ?? prev?.album,
        work: v.c.work ?? prev?.work,
        workYear: v.c.strongSource === 'work' ? v.c.strongYear : null,
        wikidataYear: v.c.strongSource === 'wikidata' ? v.c.strongYear : null,
        chartYear: v.c.chartYear ?? null,
        itunesYear: v.itYear ?? null,
        deezerYear: v.dz ? yearOf(v.dz.release_date ?? v.dz.album?.release_date) : null,
        deezerId: v.dz?.id,
        context: [o.name, ctx.prompt],
        manualYear: prev?.yearSource === 'manual' ? prev.year : null,
      };
    }),
    {
      lang,
      detectWorks: intent.mode === 'songs',
      signal: ctx.signal,
      onProgress: (done, total) => ctx.progress({ phase: 'years', done, total }),
      onBusy: (remaining) => {
        if (busyLogged) return;
        busyLogged = true;
        ctx.log(`MusicBrainz is busy; using work/chart/store dates for ${remaining} songs.`);
      },
    },
  );
  checkAbort(ctx.signal);

  tracer.setPhase('save');
  ctx.progress({ phase: 'save' });
  const tracks: Track[] = final.map((v, i) => {
    const r = resolved[i];
    const id = trackId(v.c.artist, v.c.title);
    const prev = existing.get(id);
    tracer.decision(`year: ${v.c.artist} – ${v.c.title}`, {
      input: r.candidates,
      output: { year: r.year, source: r.yearSource, uncertain: r.yearUncertain, work: r.work },
    });
    const t: Track = {
      id,
      artist: v.c.artist,
      title: v.c.title,
      year: r.year,
      yearSource: r.yearSource,
      yearUncertain: r.yearUncertain,
      work: r.work,
      album: r.album ?? v.dz?.album?.title,
      deezerId: v.dz?.preview ? v.dz.id : undefined,
      previewUrl: v.dz?.preview || v.itPreview,
      previewSource: v.dz?.preview ? 'deezer' : v.itPreview ? 'itunes' : undefined,
      youtubeId: prev?.youtubeId ?? v.ytId,
      coverUrl: v.dz?.album?.cover_medium ?? v.cover,
      rank: v.dz?.rank,
    };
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
