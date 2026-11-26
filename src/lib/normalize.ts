/** Lowercase, strip accents, punctuation, "feat." parts and remaster/version suffixes. */
export function normTitle(s: string): string {
  return stripCommon(
    s
      .replace(/\s*[([].*?(remaster|version|edit|mix|mono|stereo|live|from|feat|ft\.|theme|soundtrack|ost|deluxe|anniversary).*?[)\]]/gi, '')
      .replace(/\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo).*$/i, ''),
  );
}

export function normArtist(s: string): string {
  return stripCommon(s.split(/\s+(?:feat\.?|ft\.?|featuring|&|and|x|with|,)\s+/i)[0] ?? s).replace(/^the /, '');
}

function stripCommon(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'l')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function trackKey(artist: string, title: string): string {
  return `${normArtist(artist)}|${normTitle(title)}`;
}

/** Deterministic short id (FNV-1a) from artist + title. */
export function trackId(artist: string, title: string): string {
  const s = trackKey(artist, title);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Dice coefficient on bigrams, 0..1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) {
    const g = a.slice(i, i + 2);
    grams.set(g, (grams.get(g) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i++) {
    const g = b.slice(i, i + 2);
    const n = grams.get(g) ?? 0;
    if (n > 0) {
      grams.set(g, n - 1);
      hits++;
    }
  }
  return (2 * hits) / (a.length + b.length - 2);
}

export function titleMatches(a: string, b: string, threshold = 0.8): boolean {
  const na = normTitle(a), nb = normTitle(b);
  if (!na || !nb) return false;
  return na === nb || na.startsWith(nb + ' ') || nb.startsWith(na + ' ') || similarity(na, nb) >= threshold;
}

export function artistMatches(a: string, b: string, threshold = 0.75): boolean {
  const na = normArtist(a), nb = normArtist(b);
  if (!na || !nb) return false;
  // Containment only on whole words ("Daryl Hall & John Oates" ⊃ "Daryl Hall"), and fuzzy matches
  // only when the first letter agrees: "Angeli" (a cover act) is not "Vangelis".
  const words = (x: string, y: string) => ` ${x} `.includes(` ${y} `);
  return na === nb || words(na, nb) || words(nb, na) || (na[0] === nb[0] && similarity(na, nb) >= threshold);
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** "Gothic 3 Original Soundtrack" → "Gothic 3" */
export function workFromAlbum(title: string): string {
  return title
    .replace(/\s*[([].*?[)\]]/g, '')
    .replace(/[:\-–]?\s*(the\s+)?(original\s+)?((video\s+)?game|motion\s+picture|film|movie|television|tv)?\s*(sound\s*track|score|ost|music)\b.*$/i, '')
    .trim();
}

// Volumes ("Minecraft - Volume Alpha") are the same work, so they aren't listed here.
const SEQUEL = /^(ii|iii|iv|v|vi|vii|viii|ix|x|[2-9]|\d{4}|part|chapter|episode|the beginning|forsaken gods|night of the raven|remastered|remake|reloaded|dlc)\b/;

const ALBUM_WORDS = /^(volume|vol|suite|original|complete|extended|expanded|deluxe|special|collectors?|limited|anniversary|\d+(st|nd|rd|th)|edition|music|score|selections?|main|theme|themes|ep|pre order|bonus|disc|cd|sound ?track|ost|official|definitive|ultimate|standard|digital|game|video game|motion picture|from|the|songs?|highlights|essentials?|tracks?)\b/;

/** Small releases (an EP, a pre-order bonus, a single) rank below the full soundtrack. */
export const PARTIAL_ALBUM_RE = /\b(ep|e\.p\.|pre-?order|bonus|single|sampler|teaser|promo|unreleased|rarities|b-?sides|outtakes|extras?)\b/i;

/**
 * Does a soundtrack album belong to this exact work? "Dark Souls III OST" is not "Dark Souls",
 * "Gothic II" is not "Gothic"; "Gothic (Original Soundtrack)" and "Interstellar Suite" are fine.
 */
export function albumMatchesWork(album: string, work: string): boolean {
  const a = normTitle(workFromAlbum(album) || album);
  const w = normTitle(work);
  if (!a || !w) return false;
  if (a === w) return true;
  // Extra words after the work's title must describe the album ("Volume Alpha", "Suite",
  // "20th Anniversary"), not another work ("Doom Eternal", "Skyrim: Dawnguard", "Halo 3: ODST").
  if (a.startsWith(w + ' ')) {
    const rest = a.slice(w.length + 1);
    return !SEQUEL.test(rest) && ALBUM_WORDS.test(rest);
  }
  // Album shorter than the work title, only when the rest is a subtitle: "Star Wars" OST for
  // "Star Wars: Episode IV – A New Hope". Not for sequels: "Grand Theft Auto" ≠ "Grand Theft Auto IV".
  const mainTitle = normTitle(work.split(/\s*[:–—]\s*|\s+-\s+/)[0]);
  if (a.length > 6 && mainTitle === a && mainTitle !== w) return true;
  return false;
}

export type Medium = 'film' | 'video game' | 'tv series';

/** A game can't use "Music From the Motion Picture", a film can't use an "Original Game Soundtrack". */
export function albumFitsMedium(album: string, type?: Medium): boolean {
  if (!type) return true;
  const a = album.toLowerCase();
  const film = /motion picture|music from the (film|movie)|\bfilm\b|\bmovie\b/;
  const game = /video ?game|\bgame\b|\bgaming\b|playstation|xbox|nintendo|famicom/;
  const tv = /television|\btv\b|\bseries\b|season \d/;
  if (type === 'video game') return !film.test(a) && !tv.test(a);
  if (type === 'film') return !game.test(a) && !tv.test(a);
  return !film.test(a) && !game.test(a);
}

/** "Various Artists" in the languages Deezer localises it to: not a usable artist for a card. */
export const VARIOUS_ARTISTS_RE = /^(various( artists)?|różni wykonawcy|verschiedene interpreten|artistes divers|varios artistas|artisti vari|vários artistas|diverse artiesten|olika artister|v\.?a\.?)$/i;

/** Card title without the album reference: 'God of War (From "God of War" Soundtrack)' → 'God of War'. */
export function cleanTrackTitle(title: string): string {
  const t = title
    .replace(/\s*[([]\s*from\s+(the\s+)?["“'‘].*?["”'’].*?[)\]]/gi, '')
    .replace(/\s*[([]\s*from\s+the\s+.*?(soundtrack|score|motion picture|video game|series).*?[)\]]/gi, '')
    .replace(/\s+[-–]\s+from\s+["“].*$/i, '')
    .trim();
  return t || title;
}

/** Fan reworks and cover versions, in album or track titles. */
export const REWORK_RE = /remake|remaster|reimagin|re-?engineered|orchestral|symphonic|arrange|\blive\b|piano|lofi|lo-fi|cover|tribute|8[- ]?bit|chiptune|inspired|remix|karaoke|nightcore/i;

/**
 * Does a soundtrack's release year fit the work? An album from years before the game/film, or
 * many years after it, belongs to another work with the same name (or is a later reissue/rework).
 */
export function yearFitsWork(albumYear: number | null | undefined, workYear: number | null | undefined): boolean {
  if (!albumYear || !workYear) return true;
  return albumYear >= workYear - 1 && albumYear <= workYear + 5;
}

/** Distance between an album's and the work's year (0 when either is unknown). */
export function yearGap(albumYear: number | null | undefined, workYear: number | null | undefined): number {
  return albumYear && workYear ? Math.abs(albumYear - workYear) : 0;
}

/**
 * Order for soundtrack album candidates of one work: the known composer's album first, then the
 * full soundtrack (not an EP / bonus disc), then the release closest to the work's year, then
 * the shorter title (main OST over "deluxe" / "music from"). `extra` breaks remaining ties.
 */
export function compareSoundtrackAlbums(
  a: { title: string; byComposer: boolean; year: number | null; extra?: number },
  b: { title: string; byComposer: boolean; year: number | null; extra?: number },
  workYear: number | null | undefined,
): number {
  return (
    Number(b.byComposer) - Number(a.byComposer) ||
    Number(PARTIAL_ALBUM_RE.test(a.title)) - Number(PARTIAL_ALBUM_RE.test(b.title)) ||
    yearGap(a.year, workYear) - yearGap(b.year, workYear) ||
    a.title.length - b.title.length ||
    (b.extra ?? 0) - (a.extra ?? 0)
  );
}
