import { REWORK_RE, VARIOUS_ARTISTS_RE, albumFitsMedium, albumMatchesWork, artistMatches, cleanTrackTitle, compareSoundtrackAlbums, normTitle, yearFitsWork, type Medium } from '../lib/normalize';
import { yearOf } from '../lib/year';
import { albumTracks, searchAlbums, type DzAlbum, type DzTrack } from '../sources/deezer';
import { soundtrackTracklist } from '../sources/musicbrainz';
import type { Candidate, Entity } from './types';

const THEME_RE = /\b(main|title|theme|intro|opening|credits|menu|motyw|czołówka)\b/i;

/**
 * With only a few tracks per work, the most recognizable one is usually the main / title theme:
 * move those (among the `window` first) to the front, keeping the rest in order.
 */
export function pickThemes<T>(list: T[], title: (t: T) => string, perWork: number, window = 8): T[] {
  if (perWork > 2) return list;
  const head = list.slice(0, window);
  const themes = head.filter((t) => THEME_RE.test(title(t)));
  return [...themes, ...head.filter((t) => !themes.includes(t)), ...list.slice(window)];
}

const SUSPICIOUS_ALBUM = /fan[- ]?made|tribute|karaoke|cover|inspired by|lullab|8[- ]?bit|music box|piano (version|cover|tribute)|trailer|theme song\)|ringtone|workout|for kids|relax/i;
const SUSPICIOUS_ARTIST = /soundtrack|orchestra|orchestre|piano|guitar|guru|tribute|cover|movie|film|cinema|cinematique|players|ensemble|teen|kids|lullaby|karaoke|8[- ]?bit|hits|tv themes|studio|sound ?alike|crew|\bmusic$|\bbeats$|library|productions?$/i;

/** Official soundtrack albums of a work on Deezer (at most 2), with the reason for every album considered. */
export async function findSoundtrackAlbums(w: Pick<Entity, 'title' | 'composers' | 'year'>, type?: Medium): Promise<DzAlbum[] & { considered: string[] }> {
  const wt = normTitle(w.title);
  const suffix = type === 'video game' ? 'original game soundtrack' : 'original soundtrack';
  const byComposer = (a: DzAlbum) => w.composers.some((c) => artistMatches(a.artist.name, c));
  const isVarious = (a: DzAlbum) => /^various/i.test(a.artist.name);
  const verdict = (a: DzAlbum): string | null => {
    if (!albumMatchesWork(a.title, w.title)) return 'title is a different work (or a sequel)';
    if (!albumFitsMedium(a.title, type)) return `wrong medium for a ${type}`;
    if (REWORK_RE.test(a.title) && !REWORK_RE.test(w.title)) return 'remake / remaster / rework (piano, orchestral, lofi…)';
    if (SUSPICIOUS_ALBUM.test(a.title)) return 'cover / tribute / fan album';
    if (!byComposer(a) && !isVarious(a) && (SUSPICIOUS_ARTIST.test(a.artist.name) || normTitle(a.artist.name) === wt)) return 'artist looks like a cover act or library label';
    if (w.composers.length && !byComposer(a) && !isVarious(a)) return `not by the known composer (${w.composers.join(', ')})`;
    return null;
  };
  const seen = new Map<number, DzAlbum>();
  const search = async (q: string) => (await searchAlbums(q, 10).catch(() => [])).forEach((a) => seen.set(a.id, a));
  await search(`${w.title} ${suffix}`);
  if (w.composers[0]) await search(`${w.title} ${w.composers[0]}`);
  if (![...seen.values()].some((a) => !verdict(a))) await search(`${w.title} soundtrack`);
  const chosen = [...seen.values()]
    .filter((a) => !verdict(a))
    .sort((a, b) => compareSoundtrackAlbums({ title: a.title, byComposer: byComposer(a), year: yearOf(a.release_date) }, { title: b.title, byComposer: byComposer(b), year: yearOf(b.release_date) }, w.year))
    .slice(0, 2);
  const considered = [...seen.values()].slice(0, 20).map((a) => `${a.title} – ${a.artist.name}${a.release_date ? ` (${a.release_date.slice(0, 4)})` : ''}: ${chosen.includes(a) ? 'USED' : (verdict(a) ?? 'ok, not needed')}`);
  return Object.assign(chosen, { considered });
}

/**
 * All usable soundtrack tracks of a work, most popular first: Deezer albums (with previews), then
 * the MusicBrainz tracklist when Deezer has fewer than `want` tracks.
 */
export async function soundtrackTracks(w: Entity, type: Medium | undefined, want: number): Promise<{ tracks: Candidate[]; trace: Record<string, unknown> }> {
  const albums = await findSoundtrackAlbums(w, type);
  const out: Candidate[] = [];
  const seen = new Set<string>();
  const trace: Record<string, unknown> = { deezerAlbums: albums.considered };
  const push = (c: Candidate) => {
    const k = normTitle(c.title);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(c);
  };
  for (const album of albums) {
    if (!yearFitsWork(yearOf(album.release_date), w.year)) continue;
    const tracks = (await albumTracks(album.id).catch(() => [] as DzTrack[])).filter((t) => t.preview && !REWORK_RE.test(t.title)).sort((a, b) => (b.rank ?? 0) - (a.rank ?? 0));
    for (const t of tracks) {
      // A compilation credited to "Various Artists" can't go on a card; the album artist (composer) is next best.
      const artist = VARIOUS_ARTISTS_RE.test(t.artist.name) ? (VARIOUS_ARTISTS_RE.test(album.artist.name) ? '' : album.artist.name) : t.artist.name;
      if (!artist) continue;
      push({
        artist,
        title: cleanTrackTitle(t.title_short ?? t.title),
        work: w.title,
        strongYear: w.year ?? yearOf(album.release_date),
        strongSource: 'work',
        dz: { ...t, album: { id: album.id, title: album.title, cover_medium: album.cover_medium, release_date: album.release_date } },
        source: `${w.title} soundtrack`,
        hits: 1,
      });
    }
  }
  trace.deezerTracks = out.length;
  if (out.length < want) {
    const st = await soundtrackTracklist(w.title, w.composers, type, w.year);
    trace.musicbrainz = st ? { album: st.title, artist: st.artist, year: st.year, tracks: st.tracks.length } : 'none';
    if (st && yearFitsWork(st.year, w.year)) {
      for (const t of st.tracks) {
        const artist = [t.artist, st.artist].find((a) => a && !VARIOUS_ARTISTS_RE.test(a));
        if (artist) push({ artist, title: cleanTrackTitle(t.title), work: w.title, strongYear: w.year ?? st.year, strongSource: 'work', source: `musicbrainz: ${st.title}`, hits: 1 });
      }
    }
  }
  return { tracks: out, trace };
}
