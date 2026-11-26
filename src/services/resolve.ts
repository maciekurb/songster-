/**
 * Shared track year & game/movie/TV work resolution service.
 *
 * Used uniformly across:
 * 1) Playlist Search & Merge (`importDeezerPlaylists`)
 * 2) Topic Search builder (`stages/finish.ts`)
 * 3) Existing decks ("Re-verify years & works" in `CategoryDetail`)
 *
 * Rules:
 * - Strong recording release year (MusicBrainz / Wikidata song date / chart) ALWAYS wins when found.
 * - Game/movie/TV work release year is used as a confident fallback when no recording year exists.
 * - Weak store dates (Deezer / iTunes) remain last fallback (marked `yearUncertain: true`).
 * - Original scores & songs made for a work get `work` attached (offline regex + `mbdata` `s/` & `c/`,
 *   plus targeted live Wikidata lookups for soundtrack-context tracks); licensed pop songs on
 *   "Various Artists" compilations do NOT get `work` attached.
 */
import { db, getSettings, type Category, type Track, type YearSource } from '../db/schema';
import { checkAbort } from '../lib/net';
import {
  SOUNDTRACK_CONTEXT_RE,
  cleanTrackTitle,
  extractExplicitWorkFromTitle,
  extractWorkFromAlbum,
  normArtist,
  normTitle,
} from '../lib/normalize';
import { resolveYear, yearOf } from '../lib/year';
import { pool } from '../pipeline/util';
import { findSongWork, lookupWorkReleaseYear } from '../search/wikidata';
import { getTrack } from '../sources/deezer';
import { isKnownComposer, localSoundtrackMatch } from '../sources/mbLocal';
import { firstReleaseYears } from '../sources/musicbrainz';

export interface ResolveTrackInput {
  artist: string;
  /** Raw or cleaned track title. */
  title: string;
  /** Album title if known (e.g. from Deezer). */
  album?: string;
  /** Already-known work title (e.g. from Topic Search or existing deck). Never cleared. */
  work?: string;
  /** Already-known work release year (e.g. from Topic Search Wikidata verification). */
  workYear?: number | null;
  /** Already-known Wikidata song release year. */
  wikidataYear?: number | null;
  /** Year-end chart year. */
  chartYear?: number | null;
  /** Store dates (weak). */
  itunesYear?: number | null;
  deezerYear?: number | null;
  /** Deezer track id, used to fetch missing album/release_date when needed. */
  deezerId?: number;
  /** Context labels (playlist names, deck name, prompt) for targeted Wikidata work detection. */
  context?: string[];
  /** Preserved manual year edit (skips year overwrite while still allowing missing work detection). */
  manualYear?: number | null;
}

export interface ResolvedTrackMeta {
  title: string;
  work?: string;
  album?: string;
  year: number | null;
  yearSource: YearSource | null;
  yearUncertain: boolean;
  /** Diagnostic candidate inputs (for build logs). */
  candidates: {
    wikidata: number | null;
    musicbrainz: number | null;
    chart: number | null;
    work: number | null;
    itunes: number | null;
    deezer: number | null;
  };
}

export interface ResolveOptions {
  /** Preferred language for Wikidata-resolved work titles (defaults to app/wiki language setting). */
  lang?: string;
  /** Run targeted live Wikidata work detection on soundtrack-context tracks (default true). */
  detectWorks?: boolean;
  /** Fetch Deezer track details when `album` is missing and `deezerId` is present (for re-verifying legacy tracks). */
  fetchMissingDeezerAlbum?: boolean;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onBusy?: (remaining: number) => void;
}

/** Resolve original release years and game/movie/TV work titles for a batch of tracks. */
export async function resolveTracksMetadata(
  inputs: ResolveTrackInput[],
  opts: ResolveOptions = {},
): Promise<ResolvedTrackMeta[]> {
  if (!inputs.length) return [];
  const signal = opts.signal;
  const detectWorks = opts.detectWorks ?? true;
  const lang = opts.lang ?? 'en';

  // Working mutable state per track.
  const state = inputs.map((inp) => ({
    inp,
    rawTitle: inp.title,
    title: cleanTrackTitle(inp.title),
    album: inp.album,
    work: inp.work?.trim() || undefined,
    workFromAlbumRegexOnly: false,
    workYear: inp.workYear ?? null,
    wikidataYear: inp.wikidataYear ?? null,
    deezerYear: inp.deezerYear ?? null,
    mbYear: null as number | null,
    variousArtistsAlbum: false,
  }));

  // 1. Optional Deezer enrichment when re-verifying legacy tracks that don't have `album` stored yet.
  if (opts.fetchMissingDeezerAlbum) {
    const needAlbum = state.filter((s) => !s.album && s.inp.deezerId);
    if (needAlbum.length) {
      await pool(needAlbum, 4, async (s) => {
        checkAbort(signal);
        const full = await getTrack(s.inp.deezerId!).catch(() => null);
        if (full?.album?.title) s.album = full.album.title;
        if (!s.deezerYear) s.deezerYear = yearOf(full?.release_date ?? full?.album?.release_date);
      });
    }
  }
  checkAbort(signal);

  // Spot multi-artist albums within the batch (strong hint of a Various Artists compilation).
  const albumArtists = new Map<string, Set<string>>();
  for (const s of state) {
    if (!s.album) continue;
    const ak = normTitle(s.album);
    const artistK = normArtist(s.inp.artist);
    if (!ak || !artistK) continue;
    let set = albumArtists.get(ak);
    if (!set) albumArtists.set(ak, (set = new Set()));
    set.add(artistK);
  }
  const multiArtistAlbums = new Set([...albumArtists.entries()].filter(([, set]) => set.size >= 2).map(([k]) => k));

  // 2. Offline work detection & MusicBrainz s/c soundtrack matching (instant, batched).
  const BATCH = 25;
  for (let start = 0; start < state.length; start += BATCH) {
    checkAbort(signal);
    const slice = state.slice(start, start + BATCH);
    await Promise.all(
      slice.map(async (s) => {
        const explicitWork = extractExplicitWorkFromTitle(s.rawTitle);
        const albumWork = extractWorkFromAlbum(s.album);
        const lookupWork = s.work ?? explicitWork ?? albumWork;

        const match = await localSoundtrackMatch(s.inp.artist, s.title, {
          work: lookupWork,
          album: s.album,
        }).catch(() => undefined);

        if (match?.variousArtists) {
          s.variousArtistsAlbum = true;
          // Licensed pop track on a Various Artists soundtrack: only keep explicit title work or preset work.
          if (!s.work && explicitWork) s.work = explicitWork;
        } else if (match) {
          // Confirmed composer soundtrack match in offline `s/` or `c/` shards (even without "OST" in album name!).
          if (!s.work) s.work = explicitWork ?? match.work;
        } else if (!s.work) {
          if (explicitWork) {
            s.work = explicitWork;
          } else if (albumWork && (!s.album || !multiArtistAlbums.has(normTitle(s.album)))) {
            s.work = albumWork;
            s.workFromAlbumRegexOnly = true;
          }
        }
      }),
    );
  }
  checkAbort(signal);

  // 3. MusicBrainz recording/soundtrack original release years (local s/ -> y/ -> live MB fallback).
  const needMbIdx: number[] = [];
  state.forEach((s, i) => {
    if (s.inp.manualYear != null) return;
    if (s.wikidataYear) return;
    needMbIdx.push(i);
  });

  if (needMbIdx.length) {
    const ys = await firstReleaseYears(
      needMbIdx.map((i) => ({
        artist: state[i].inp.artist,
        title: state[i].title,
        work: state[i].work,
        album: state[i].album,
      })),
      (done) => opts.onProgress?.(done, needMbIdx.length),
      signal,
      opts.onBusy,
    );
    checkAbort(signal);
    needMbIdx.forEach((idx, j) => {
      state[idx].mbYear = ys[j] ?? null;
    });
  } else {
    opts.onProgress?.(state.length, state.length);
  }

  // 4. Guard against pre-existing licensed pop songs on non-indexed soundtrack compilations:
  //    if `work` came solely from album regex and the song's MB original year is >2 years earlier
  //    than the soundtrack album's Deezer release year, don't stamp `work`.
  for (const s of state) {
    if (s.workFromAlbumRegexOnly && s.mbYear && s.deezerYear && s.mbYear < s.deezerYear - 2) {
      s.work = undefined;
      s.workFromAlbumRegexOnly = false;
    }
  }

  // 5. Targeted live Wikidata work detection ONLY for soundtrack-context tracks still missing `work`.
  if (detectWorks) {
    const candidatesForWd: typeof state = [];
    for (const s of state) {
      if (s.work || s.variousArtistsAlbum) continue;
      const contextHasHint = (s.inp.context ?? []).some((c) => SOUNDTRACK_CONTEXT_RE.test(c));
      const trackHasHint = SOUNDTRACK_CONTEXT_RE.test(s.rawTitle) || (!!s.album && SOUNDTRACK_CONTEXT_RE.test(s.album));
      if (contextHasHint || trackHasHint || (await isKnownComposer(s.inp.artist).catch(() => false))) {
        candidatesForWd.push(s);
      }
    }
    if (candidatesForWd.length) {
      await pool(candidatesForWd, 2, async (s) => {
        checkAbort(signal);
        const hit = await findSongWork(s.inp.artist, s.title, lang).catch(() => null);
        if (!hit) return;
        s.work = hit.work;
        if (hit.workYear && !s.workYear) s.workYear = hit.workYear;
        if (hit.songYear && !s.wikidataYear) s.wikidataYear = hit.songYear;
      });
    }
  }
  checkAbort(signal);

  // 6. Work-year fallback via Wikidata when `work` is known AND no strong recording year was found.
  const needWorkYear = state.filter(
    (s) => s.inp.manualYear == null && s.work && !s.workYear && !s.mbYear && !s.wikidataYear && !s.inp.chartYear,
  );
  if (needWorkYear.length) {
    const workCache = new Map<string, Promise<{ title: string; year: number | null } | null>>();
    const fetchWorkYear = (work: string) => {
      const k = normTitle(work);
      let p = workCache.get(k);
      if (!p) {
        p = lookupWorkReleaseYear(work, lang).catch(() => null);
        workCache.set(k, p);
      }
      return p;
    };
    await pool(needWorkYear, 2, async (s) => {
      checkAbort(signal);
      const hit = await fetchWorkYear(s.work!);
      if (hit?.year) s.workYear = hit.year;
    });
  }
  checkAbort(signal);

  // 7. Deezer full-track release date fallback when all strong & work sources missed and Deezer date is missing.
  const needDzDate = state.filter(
    (s) =>
      s.inp.manualYear == null &&
      !s.mbYear &&
      !s.wikidataYear &&
      !s.inp.chartYear &&
      !s.workYear &&
      !s.deezerYear &&
      s.inp.deezerId,
  );
  if (needDzDate.length) {
    await pool(needDzDate, 4, async (s) => {
      checkAbort(signal);
      const full = await getTrack(s.inp.deezerId!).catch(() => null);
      if (full) {
        s.deezerYear = yearOf(full.release_date ?? full.album?.release_date);
        if (!s.album && full.album?.title) s.album = full.album.title;
      }
    });
  }

  // 8. Final resolveYear() per track (preserving manual year edits).
  return state.map((s) => {
    const candidates = {
      wikidata: s.wikidataYear,
      musicbrainz: s.mbYear,
      chart: s.inp.chartYear ?? null,
      work: s.workYear,
      itunes: s.inp.itunesYear ?? null,
      deezer: s.deezerYear,
    };
    if (s.inp.manualYear != null) {
      return {
        title: s.title,
        work: s.work,
        album: s.album,
        year: s.inp.manualYear,
        yearSource: 'manual',
        yearUncertain: false,
        candidates,
      };
    }
    const y = resolveYear(candidates);
    return {
      title: s.title,
      work: s.work,
      album: s.album,
      year: y.year,
      yearSource: y.source,
      yearUncertain: y.uncertain,
      candidates,
    };
  });
}

export interface ReverifySummary {
  total: number;
  yearsUpdated: number;
  worksDetected: number;
  uncertainBefore: number;
  uncertainAfter: number;
}

/**
 * Re-verify original release years and game/movie/TV work titles for all tracks in an existing deck.
 * - Preserves manual year edits (`yearSource === 'manual'`).
 * - Preserves existing `work` values (only fills in missing ones).
 * - Fetches missing Deezer album titles when `deezerId` is available.
 */
export async function reverifyCategory(
  cat: Category,
  opts: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {},
): Promise<ReverifySummary> {
  const existing = (await db.tracks.bulkGet(cat.trackIds)).filter((tr): tr is Track => !!tr);
  if (!existing.length) {
    return { total: 0, yearsUpdated: 0, worksDetected: 0, uncertainBefore: 0, uncertainAfter: 0 };
  }
  const settings = await getSettings();
  const lang = settings.wikiLang || settings.lang || 'en';
  const context = [cat.name, cat.query ?? ''].filter(Boolean);

  const uncertainBefore = existing.filter((tr) => tr.yearUncertain || !tr.year).length;

  const resolved = await resolveTracksMetadata(
    existing.map((tr) => ({
      artist: tr.artist,
      title: tr.title,
      album: tr.album,
      work: tr.work,
      workYear: tr.yearSource === 'work' ? tr.year : null,
      wikidataYear: tr.yearSource === 'wikidata' ? tr.year : null,
      chartYear: tr.yearSource === 'chart' ? tr.year : null,
      itunesYear: tr.yearSource === 'itunes' ? tr.year : null,
      deezerYear: tr.yearSource === 'deezer' ? tr.year : null,
      deezerId: tr.deezerId,
      context,
      manualYear: tr.yearSource === 'manual' ? tr.year : null,
    })),
    {
      lang,
      detectWorks: true,
      fetchMissingDeezerAlbum: true,
      signal: opts.signal,
      onProgress: opts.onProgress,
    },
  );
  checkAbort(opts.signal);

  let yearsUpdated = 0;
  let worksDetected = 0;
  const updated: Track[] = [];

  existing.forEach((tr, i) => {
    const r = resolved[i];
    const nextWork = tr.work || r.work;
    const nextAlbum = tr.album || r.album;
    const isManual = tr.yearSource === 'manual';
    const nextYear = isManual ? tr.year : (r.year ?? tr.year);
    const nextSource = isManual ? 'manual' : (r.year != null ? r.yearSource : tr.yearSource);
    const nextUncertain = isManual ? false : (r.year != null ? r.yearUncertain : tr.yearUncertain);

    if (!isManual && (nextYear !== tr.year || nextSource !== tr.yearSource || !!nextUncertain !== !!tr.yearUncertain)) {
      yearsUpdated++;
    }
    if (!tr.work && nextWork) {
      worksDetected++;
    }
    if (
      nextYear !== tr.year ||
      nextSource !== tr.yearSource ||
      nextUncertain !== tr.yearUncertain ||
      nextWork !== tr.work ||
      nextAlbum !== tr.album
    ) {
      updated.push({
        ...tr,
        year: nextYear,
        yearSource: nextSource,
        yearUncertain: nextUncertain,
        work: nextWork,
        album: nextAlbum,
      });
    }
  });

  if (updated.length) {
    await db.tracks.bulkPut(updated);
  }

  const byId = new Map(updated.map((u) => [u.id, u]));
  const uncertainAfter = existing.filter((tr) => {
    const cur = byId.get(tr.id) ?? tr;
    return cur.yearUncertain || !cur.year;
  }).length;

  return {
    total: existing.length,
    yearsUpdated,
    worksDetected,
    uncertainBefore,
    uncertainAfter,
  };
}
