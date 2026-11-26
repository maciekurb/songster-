/**
 * Zero-AI Category Pipeline:
 *
 * 1) Human-curated playlist merge (`importDeezerPlaylists`):
 *    Search/select 1+ Deezer playlists → balanced round-robin & multi-playlist consensus merge
 *    → original release years (local MusicBrainz database → live MB API fallback → Deezer fallback) → optional year filter → save.
 *
 * 2) Topic search builder (`buildCategory`):
 *    1 plan       rule-based prompt parser (or built-in SearchPlan)
 *    2 discover   Wikidata, Wikipedia song tables, Billboard charts, Apple RSS, Deezer playlists
 *    3 verify     works verified on Wikidata and inside the year range
 *    4 popularity weighted percentile mix (pageviews, sitelinks, IMDb, Steam, Deezer fans, ListenBrainz)
 *    5–6 pick + accept  playable audio (Deezer → iTunes → YouTube) until target
 *    7 years + save     verified original release years + Dexie persistence
 */
import { DEFAULT_SETTINGS, db, getSettings, type BuildLog, type Category, type Track } from '../db/schema';
import { Cancelled, checkAbort } from '../lib/net';
import { cleanTrackTitle, normArtist, trackId, trackKey } from '../lib/normalize';
import { yearOf } from '../lib/year';
import { playlistTracks, type DzTrack } from '../sources/deezer';
import type { SearchPlan } from '../services/plan';
import { resolveTracksMetadata } from '../services/resolve';
import { Tracer, setActiveTracer } from '../services/trace';
import { acceptFrom } from './stages/accept';
import { discover } from './stages/discover';
import { save } from './stages/finish';
import { optionsFor } from './stages/pick';
import { rankByPopularity } from './stages/popularity';
import { describeIntent, understand } from './stages/understand';
import { verify } from './stages/verify';
import { pool } from './util';
import { perEntity, type Accepted, type Ctx } from './types';

export interface BuildProgress {
  phase: string;
  done?: number;
  total?: number;
  message?: string;
}

export interface BuildOptions {
  name: string;
  prompt: string;
  target?: number;
  /** Built-in categories: a fixed plan. */
  plan?: SearchPlan;
  builtIn?: boolean;
  categoryId?: string;
  signal?: AbortSignal;
  onProgress?: (p: BuildProgress) => void;
  onLog?: (msg: string) => void;
  /** Tests: custom settings instead of IndexedDB settings. */
  settings?: Awaited<ReturnType<typeof getSettings>>;
}

export interface PlaylistRef {
  id: number;
  title?: string;
}

export interface MergePlaylistsOptions {
  /** Max songs to keep, or `null` / `Infinity` to import all songs from the selected playlist(s). */
  target?: number | null;
  yearFrom?: number;
  yearTo?: number;
  onePerArtist?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: BuildProgress) => void;
  onLog?: (msg: string) => void;
}

// iTunes allows ~20 calls/min (spaced 3 s apart); YouTube costs 100 quota units per search.
const ITUNES_MAX = 40;
const YOUTUBE_MAX = 40;
const MAX_LOGS = 40;
const MAX_ROUNDS = 6;

async function persistBuildLog(
  tracer: Tracer,
  meta: { name: string; prompt: string; target: number | null; builtIn: boolean; source: 'playlists' | 'topic' },
  outcome: BuildLog['outcome'],
  cat?: Category,
  error?: string,
): Promise<number | null> {
  const log: BuildLog = {
    categoryId: cat?.id ?? '',
    categoryName: cat?.name ?? meta.name,
    prompt: meta.prompt,
    createdAt: tracer.startedAt,
    durationMs: Math.round(performance.now() - tracer.started),
    outcome,
    error,
    options: { target: meta.target, builtIn: meta.builtIn, source: meta.source },
    stats: cat?.stats ? { candidates: cat.stats.suggested, kept: cat.stats.verified, songs: cat.trackIds.length } : undefined,
    events: tracer.events,
    droppedEvents: tracer.dropped,
  };
  try {
    const id = await db.buildLogs.add(log);
    const old = await db.buildLogs.orderBy('createdAt').reverse().offset(MAX_LOGS).primaryKeys();
    if (old.length) await db.buildLogs.bulkDelete(old);
    return id ?? null;
  } catch {
    return null;
  }
}

/** Build a category from a topic prompt (or built-in plan) and save a full trace of the build. */
export async function buildCategory(o: BuildOptions): Promise<{ category: Category; logId: number | null }> {
  const tracer = new Tracer();
  const target = o.target ?? 100;
  setActiveTracer(tracer);
  tracer.decision('build request', { input: { prompt: o.prompt, name: o.name, target, builtIn: !!o.builtIn, plan: o.plan } });
  const meta = { name: o.name, prompt: o.prompt, target, builtIn: !!o.builtIn, source: 'topic' as const };
  try {
    const category = await runPipeline(o, tracer);
    tracer.setPhase('done');
    return { category, logId: await persistBuildLog(tracer, meta, 'ok', category) };
  } catch (e) {
    const cancelled = e instanceof Cancelled;
    const msg = e instanceof Error ? e.message : String(e);
    tracer.decision(cancelled ? 'cancelled' : 'build failed', { status: 'error', note: msg });
    const logId = await persistBuildLog(tracer, meta, cancelled ? 'cancelled' : 'error', undefined, msg);
    throw Object.assign(e instanceof Error ? e : new Error(msg), { logId });
  } finally {
    setActiveTracer(null);
  }
}

export async function runPipeline(o: BuildOptions, tracer: Tracer): Promise<Category> {
  const target = o.target ?? 100;
  const settings = o.settings ?? (await getSettings());
  const log = (m: string) => {
    o.onLog?.(m);
    tracer.log(m);
  };
  const progress = (p: BuildProgress) => o.onProgress?.(p);
  tracer.decision('settings', {
    input: {
      wikiLang: settings.wikiLang,
      searxng: !!settings.searxngUrl,
      youtubeKey: !!settings.youtubeApiKey,
    },
  });
  checkAbort(o.signal);

  // 1 plan
  tracer.setPhase('1 plan', 'Rule-based prompt parser (or built-in SearchPlan)');
  progress({ phase: 'plan' });
  const { intent, trace } = understand(o.prompt, { builtin: o.plan });
  tracer.decision(`plan decided by ${intent.decidedBy}`, { source: 'rules', input: trace, output: intent });
  log(`Plan → ${describeIntent(intent)}`);

  const ctx: Ctx = {
    prompt: o.prompt,
    target,
    intent,
    settings,
    tracer,
    signal: o.signal,
    log,
    progress,
    perEntity: perEntity(intent, target),
    quota: { itunes: ITUNES_MAX, youtube: YOUTUBE_MAX },
  };

  // 2 discover
  tracer.setPhase('2 discover', 'Works or artists from Wikidata / Wikipedia / Billboard / Apple Charts / Deezer playlists');
  progress({ phase: 'search' });
  const found = await discover(ctx);
  checkAbort(o.signal);
  if (!found.entities.length) throw new Error('Nothing was found for this topic. Try searching Deezer playlists or naming a genre, series, or years.');

  // 3 verify
  tracer.setPhase('3 verify', 'Works must exist on Wikidata as that kind of work and be released inside the years');
  const verified = await verify(ctx, found.entities);
  if (!verified.length) throw new Error('No work passed verification (existence on Wikidata and the year range).');
  ctx.perEntity = perEntity(intent, target, found.closed ? verified.length : undefined);

  // 4 popularity
  tracer.setPhase('4 popularity', 'Weighted percentile mix: pageviews, sitelinks, IMDb votes, Steam owners, Deezer fans, ListenBrainz');
  progress({ phase: 'popularity' });
  const ranked = await rankByPopularity(ctx, verified);
  const rankOf = new Map(ranked.map((e, i) => [e.key, i]));

  // 5–6 in rounds: active entities first, the reserve only when short of the target.
  const n = ctx.perEntity;
  const accepted: Accepted[] = [];
  const have = new Set<string>();
  let cursor = 0, round = 0;
  while (accepted.length < target && cursor < ranked.length && round < MAX_ROUNDS) {
    round++;
    const need = Math.ceil((target - accepted.length) / n);
    const size = found.closed ? ranked.length : Math.max(4, Math.ceil(need * (round === 1 ? 1.5 : 2)));
    const batch = ranked.slice(cursor, cursor + size);
    cursor += size;
    tracer.setPhase(`5–6 pick + accept (round ${round})`, `Up to ${n} playable song(s) each; target ${target}`);
    let done = 0;
    await pool(
      batch,
      4,
      async (e) => {
        const options = await optionsFor(ctx, e);
        const r = await acceptFrom(ctx, e.key, options, n, have);
        accepted.push(...r.accepted);
        tracer.decision(`songs: ${e.title}`, { input: { options: options.length, wanted: n }, output: r.tried, status: r.accepted.length ? 'ok' : 'empty' });
        progress({ phase: 'validate', done: ++done, total: batch.length, message: `${accepted.length}/${target} songs` });
      },
      () => accepted.length >= target,
    );
    log(`Round ${round}: ${accepted.length} playable songs from ${cursor} of ${ranked.length} ${intent.mode === 'songs' ? 'artists' : 'works'}`);
  }
  if (accepted.length < target) log(`Only ${accepted.length} playable songs found (target ${target}); the reserve is used up.`);
  if (!accepted.length) throw new Error('No playable song was found for this category.');

  // Most popular entities first; within an entity, the picked order.
  const order = new Map(accepted.map((a, i) => [a, i]));
  const sorted = [...accepted].sort((a, b) => (rankOf.get(a.entity) ?? 0) - (rankOf.get(b.entity) ?? 0) || order.get(a)! - order.get(b)!);

  const final = sorted.slice(0, target);
  tracer.decision('final list', { output: { songs: final.length, list: final.map((a, i) => `${i + 1}. ${a.c.artist} – ${a.c.title}${a.c.work ? ` [${a.c.work}]` : ''}`) } });
  return save(ctx, final, { name: o.name, categoryId: o.categoryId, builtIn: o.builtIn, suggested: found.entities.length });
}

export interface MergedPlaylistTrack {
  track: DzTrack;
  /** Number of selected playlists that included this track (multi-curator consensus). */
  hits: number;
  /** Source playlist label(s). */
  playlists: string[];
}

/**
 * Pure merge helper for 1+ human-curated Deezer playlists:
 * - keeps only playable tracks (`preview`)
 * - deduplicates by normalized artist + title (boosting tracks agreed on by multiple playlists)
 * - balances tracks round-robin across playlists so mixing e.g. Games + Movies + Anime stays even
 * - optionally enforces at most 1 song per artist
 */
export function mergePlaylistTracks(
  sources: { label: string; tracks: DzTrack[] }[],
  opts: { onePerArtist?: boolean; limit?: number } = {},
): MergedPlaylistTrack[] {
  const byKey = new Map<string, MergedPlaylistTrack & { sourceIdx: number }>();
  const perSource: (MergedPlaylistTrack & { key: string })[][] = sources.map(() => []);

  sources.forEach((src, sIdx) => {
    const seenInSrc = new Set<string>();
    for (const t of src.tracks) {
      if (!t.preview) continue;
      const title = t.title_short ?? t.title;
      const key = trackKey(t.artist.name, title);
      if (!key || seenInSrc.has(key)) continue;
      seenInSrc.add(key);

      const prev = byKey.get(key);
      if (prev) {
        prev.hits++;
        if (!prev.playlists.includes(src.label)) prev.playlists.push(src.label);
        if ((t.rank ?? 0) > (prev.track.rank ?? 0)) prev.track = t;
      } else {
        const entry: MergedPlaylistTrack & { sourceIdx: number; key: string } = {
          track: t,
          hits: 1,
          playlists: [src.label],
          sourceIdx: sIdx,
          key,
        };
        byKey.set(key, entry);
        perSource[sIdx].push(entry);
      }
    }
  });

  // Sort each playlist's unique entries by multi-playlist consensus first, then Deezer popularity rank.
  const cmp = (a: MergedPlaylistTrack, b: MergedPlaylistTrack) => b.hits - a.hits || (b.track.rank ?? 0) - (a.track.rank ?? 0);
  perSource.forEach((bucket) => bucket.sort(cmp));

  // Multi-playlist consensus tracks (agreed on by >= 2 curators) lead, then round-robin across playlists.
  const ordered: MergedPlaylistTrack[] = [];
  const emitted = new Set<string>();
  const seenArtists = new Set<string>();
  const limit = opts.limit ?? Infinity;

  const tryPush = (item: MergedPlaylistTrack & { key: string }) => {
    if (ordered.length >= limit || emitted.has(item.key)) return false;
    if (opts.onePerArtist) {
      const aKey = normArtist(item.track.artist.name);
      if (seenArtists.has(aKey)) return false;
      seenArtists.add(aKey);
    }
    emitted.add(item.key);
    ordered.push({ track: item.track, hits: item.hits, playlists: item.playlists });
    return true;
  };

  if (sources.length > 1) {
    const shared = [...byKey.entries()]
      .filter(([, v]) => v.hits >= 2)
      .map(([key, v]) => ({ ...v, key }))
      .sort(cmp);
    for (const item of shared) tryPush(item);
  }

  const cursors = perSource.map(() => 0);
  let progressed = true;
  while (ordered.length < limit && progressed) {
    progressed = false;
    for (let s = 0; s < perSource.length && ordered.length < limit; s++) {
      const bucket = perSource[s];
      while (cursors[s] < bucket.length) {
        const item = bucket[cursors[s]++];
        if (tryPush(item)) {
          progressed = true;
          break;
        }
      }
    }
  }

  return ordered;
}

/**
 * Import and merge 1 or more human-curated Deezer playlists into a verified Songster category.
 * Resolves original release years via local MusicBrainz database shards → live MB API fallback → Deezer fallback,
 * applies optional year range filtering after year resolution, and saves a full build trace.
 */
export async function importDeezerPlaylists(
  playlists: PlaylistRef[],
  name: string,
  opts: MergePlaylistsOptions = {},
): Promise<{ category: Category; logId: number | null }> {
  if (!playlists.length) throw new Error('Select at least one playlist to import.');
  const tracer = new Tracer();
  setActiveTracer(tracer);
  const unlimited = opts.target === null || opts.target === Infinity;
  const target = unlimited ? Infinity : (opts.target ?? 100);
  const queryTag = `deezer:${playlists.map((p) => p.id).join(',')}`;
  const meta = { name, prompt: queryTag, target: unlimited ? null : target, builtIn: false, source: 'playlists' as const };
  const log = (m: string) => {
    opts.onLog?.(m);
    tracer.log(m);
  };
  const progress = (p: BuildProgress) => opts.onProgress?.(p);

  try {
    tracer.setPhase('1 playlists', `Fetching ${playlists.length} human-curated Deezer playlist(s)`);
    progress({ phase: 'playlists', done: 0, total: playlists.length });

    const fetched: { label: string; tracks: DzTrack[] }[] = [];
    let rawTotal = 0;
    for (let i = 0; i < playlists.length; i++) {
      checkAbort(opts.signal);
      const p = playlists[i];
      const label = p.title || `Playlist ${p.id}`;
      const tracks = await playlistTracks(p.id, Infinity, {
        signal: opts.signal,
        onPage: (loaded, total) => {
          progress({
            phase: 'playlists',
            done: i,
            total: playlists.length,
            message: total ? `${label}: ${loaded}/${total}` : `${label}: ${loaded}`,
          });
        },
      });
      const playable = tracks.filter((t) => !!t.preview);
      fetched.push({ label, tracks: playable });
      rawTotal += playable.length;
      log(`“${label}”: ${playable.length} playable tracks${tracks.length > playable.length ? ` (${tracks.length - playable.length} without preview skipped)` : ''}`);
      progress({ phase: 'playlists', done: i + 1, total: playlists.length });
    }

    const hasYearFilter = !!(opts.yearFrom || opts.yearTo);
    // When filtering by year, fetch a wider candidate pool before year lookup so we still hit `target`.
    const poolLimit = unlimited ? Infinity : hasYearFilter ? Math.max(target * 2, 120) : target;
    const merged = mergePlaylistTracks(fetched, { onePerArtist: opts.onePerArtist, limit: poolLimit });
    if (!merged.length) throw new Error('None of the selected playlists had playable tracks on Deezer.');

    const sharedCount = merged.filter((m) => m.hits >= 2).length;
    log(
      `Merged ${merged.length} unique tracks from ${rawTotal} total` +
        (sharedCount ? ` (${sharedCount} appeared in multiple playlists)` : '') +
        (opts.onePerArtist ? ' · max 1 per artist' : ''),
    );

    tracer.setPhase('2 years', 'Original release years & game/movie/TV work detection (local MusicBrainz → live fallback → Wikidata work fallback → Deezer)');
    progress({ phase: 'years', done: 0, total: merged.length });
    const settings = await getSettings().catch(() => DEFAULT_SETTINGS);
    const lang = settings.wikiLang || settings.lang || 'en';

    const prepared = merged.map((m) => {
      const t = m.track;
      const rawTitle = t.title_short ?? t.title;
      const title = cleanTrackTitle(rawTitle);
      return { m, title };
    });

    const existing = new Map(
      (await db.tracks.bulkGet(prepared.map(({ m, title }) => trackId(m.track.artist.name, title))))
        .filter(Boolean)
        .map((t) => [t!.id, t!]),
    );

    let busyLogged = false;
    const resolvedMeta = await resolveTracksMetadata(
      prepared.map(({ m, title }) => {
        const t = m.track;
        const prev = existing.get(trackId(t.artist.name, title));
        return {
          artist: t.artist.name,
          title: t.title,
          album: t.album?.title,
          work: prev?.work,
          deezerYear: yearOf(t.release_date ?? t.album?.release_date),
          deezerId: t.id,
          context: [name, ...m.playlists],
          manualYear: prev?.yearSource === 'manual' ? prev.year : null,
        };
      }),
      {
        lang,
        detectWorks: true,
        signal: opts.signal,
        onProgress: (done, total) => progress({ phase: 'years', done, total }),
        onBusy: (remaining) => {
          if (busyLogged) return;
          busyLogged = true;
          log(`MusicBrainz is busy; using work/Deezer release dates for ${remaining} songs.`);
        },
      },
    );
    checkAbort(opts.signal);

    let yf = opts.yearFrom;
    let yt = opts.yearTo;
    if (yf && yt && yf > yt) [yf, yt] = [yt, yf];

    const resolved: Track[] = [];
    let droppedByYear = 0;
    let worksFound = 0;
    prepared.forEach(({ m, title }, i) => {
      const t = m.track;
      const r = resolvedMeta[i];
      const id = trackId(t.artist.name, title);
      const prev = existing.get(id);
      if (hasYearFilter) {
        if (!r.year || (yf && r.year < yf) || (yt && r.year > yt)) {
          droppedByYear++;
          return;
        }
      }
      if (r.work) worksFound++;
      tracer.decision(`year: ${t.artist.name} – ${title}`, {
        input: r.candidates,
        output: { year: r.year, source: r.yearSource, uncertain: r.yearUncertain, work: r.work },
      });
      const track: Track = {
        id,
        artist: t.artist.name,
        title,
        year: r.year,
        yearSource: r.yearSource,
        yearUncertain: r.yearUncertain,
        work: r.work,
        album: r.album ?? t.album?.title,
        deezerId: t.id,
        previewUrl: t.preview,
        previewSource: 'deezer',
        youtubeId: prev?.youtubeId,
        coverUrl: t.album?.cover_medium,
        rank: t.rank,
      };
      resolved.push(track);
    });

    if (worksFound) log(`Detected game/movie/TV work titles for ${worksFound} track(s)`);
    if (droppedByYear) log(`Year filter (${yf ?? '…'}–${yt ?? '…'}): kept ${resolved.length}, dropped ${droppedByYear}`);
    const finalTracks = unlimited ? resolved : resolved.slice(0, target);
    if (!finalTracks.length) throw new Error(`No songs matched the year range ${yf ?? '…'}–${yt ?? '…'}. Try widening the years.`);

    tracer.setPhase('3 save');
    progress({ phase: 'save' });
    await db.tracks.bulkPut(finalTracks);
    const cat: Category = {
      id: crypto.randomUUID(),
      name,
      query: queryTag,
      builtIn: false,
      trackIds: finalTracks.map((t) => t.id),
      createdAt: Date.now(),
      stats: { suggested: rawTotal, verified: finalTracks.length },
    };
    await db.categories.put(cat);
    tracer.setPhase('done');
    progress({ phase: 'done' });
    log(`Saved “${cat.name}” with ${finalTracks.length} songs`);
    return { category: cat, logId: await persistBuildLog(tracer, meta, 'ok', cat) };
  } catch (e) {
    const cancelled = e instanceof Cancelled;
    const msg = e instanceof Error ? e.message : String(e);
    tracer.decision(cancelled ? 'cancelled' : 'import failed', { status: 'error', note: msg });
    const logId = await persistBuildLog(tracer, meta, cancelled ? 'cancelled' : 'error', undefined, msg);
    throw Object.assign(e instanceof Error ? e : new Error(msg), { logId });
  } finally {
    setActiveTracer(null);
  }
}

/** Convenience wrapper: import a single Deezer playlist directly as a category. */
export async function importDeezerPlaylist(id: number, name: string, onLog?: (m: string) => void, signal?: AbortSignal): Promise<Category> {
  return (await importDeezerPlaylists([{ id }], name, { target: null, onLog, signal })).category;
}
