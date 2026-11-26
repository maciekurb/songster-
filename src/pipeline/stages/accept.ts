import { checkAbort } from '../../lib/net';
import { artistMatches, trackKey } from '../../lib/normalize';
import { resolveYear, yearOf } from '../../lib/year';
import { findTrack, type DzTrack } from '../../sources/deezer';
import { findItunes } from '../../sources/itunes';
import { localYear } from '../../sources/mbLocal';
import { searchYouTube } from '../../sources/youtube';
import { inYears } from './verify';
import type { Accepted, Candidate, Ctx } from '../types';

export type Verdict = { ok: true; a: Omit<Accepted, 'entity'>; how: string } | { ok: false; why: string };

/** From a factual source (not a model suggestion): worth a YouTube search when no store has a preview. */
function factual(c: Candidate): boolean {
  return c.strongSource === 'work' || c.strongSource === 'wikidata' || !!c.chartYear || c.source.startsWith('musicbrainz') || c.source.startsWith('billboard');
}

/** Best guess of the original release year before the full year step (used only for the range guard). */
async function provisionalYear(c: Candidate, dz?: DzTrack | null, itYear?: number | null): Promise<{ year: number | null; uncertain: boolean }> {
  const mb = await localYear(c.artist, c.title).catch(() => undefined);
  const r = resolveYear({
    work: c.strongSource === 'work' ? c.strongYear : null,
    wikidata: c.strongSource === 'wikidata' ? c.strongYear : null,
    chart: c.chartYear ?? null,
    musicbrainz: mb ?? null,
    deezer: yearOf(dz?.release_date ?? dz?.album?.release_date),
    itunes: itYear ?? null,
  });
  return { year: r.year, uncertain: r.uncertain };
}

/**
 * Step 7 guard for one song: it must be playable (Deezer → iTunes → YouTube) and, for song
 * categories with a year range, released inside it. Songs with no audio anywhere are dropped.
 */
export async function checkSong(ctx: Ctx, c: Candidate): Promise<Verdict> {
  checkAbort(ctx.signal);
  let dz = c.dz ?? null;
  if (!dz) {
    for (const artist of [c.artist, ...(c.altArtists ?? [])].slice(0, 3)) {
      dz = await findTrack(artist, c.title).catch(() => null);
      if (dz) break;
    }
  }
  let found: Verdict | null = null;
  let itYear: number | null | undefined;
  if (dz?.preview) {
    const artist = artistMatches(dz.artist.name, c.artist) ? c.artist : dz.artist.name;
    found = { ok: true, a: { c: { ...c, artist }, dz }, how: `Deezer #${dz.id}` };
  } else {
    let it = null;
    if (ctx.quota.itunes > 0) {
      ctx.quota.itunes--;
      it = await findItunes(c.artist, c.title).catch(() => null);
    }
    itYear = it?.year;
    if (it?.previewUrl) found = { ok: true, a: { c, dz: dz ?? undefined, itPreview: it.previewUrl, itYear: it.year, cover: it.coverUrl }, how: 'iTunes preview' };
    else if (factual(c) && ctx.settings.youtubeApiKey && ctx.quota.youtube > 0) {
      ctx.quota.youtube--;
      const ytId = await searchYouTube(ctx.settings.youtubeApiKey, c.artist, c.work ? `${c.title} ${c.work}` : c.title).catch(() => null);
      if (ytId) found = { ok: true, a: { c, ytId }, how: `YouTube ${ytId}` };
    }
  }
  if (!found) return { ok: false, why: ctx.settings.youtubeApiKey || !factual(c) ? 'no audio on Deezer, iTunes or YouTube' : 'no audio on Deezer or iTunes (a YouTube key in Settings would search YouTube too)' };
  const i = ctx.intent;
  if ((i.mode === 'songs' || i.mode === 'artist') && (i.yearFrom || i.yearTo)) {
    const y = await provisionalYear(c, dz, itYear);
    // An unknown year can't prove the song is outside the range; it is kept and refined later.
    // A store date (uncertain) is often a reissue, so it only proves "too old", never "too new".
    const outside = !!y.year && !inYears(y.year, i) && (!y.uncertain || y.year < (i.yearFrom ?? 0));
    if (outside) return { ok: false, why: `released ${y.year}${y.uncertain ? ' (uncertain)' : ''}, outside ${i.yearFrom}–${i.yearTo}` };
  }
  return found;
}

/** Take options from the front until `n` are accepted. Songs already in the category are skipped. */
export async function acceptFrom(ctx: Ctx, entityKey: string, options: Candidate[], n: number, have: Set<string>, maxTries = Math.max(6, n * 3)): Promise<{ accepted: Accepted[]; tried: { song: string; result: string }[] }> {
  const accepted: Accepted[] = [];
  const tried: { song: string; result: string }[] = [];
  for (const c of options) {
    if (accepted.length >= n || tried.length >= maxTries) break;
    const k = trackKey(c.artist, c.title);
    if (have.has(k)) continue;
    const v = await checkSong(ctx, c);
    tried.push({ song: `${c.artist} – ${c.title}`, result: v.ok ? `kept (${v.how})` : `dropped: ${v.why}` });
    if (!v.ok) continue;
    const kk = trackKey(v.a.c.artist, v.a.c.title);
    if (have.has(kk)) continue;
    have.add(k).add(kk);
    accepted.push({ ...v.a, entity: entityKey });
  }
  return { accepted, tried };
}
