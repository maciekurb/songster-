import type { WorkType } from '../search/wikidata';

export interface SearchPlan {
  kind: 'songs' | 'works';
  workType?: WorkType;
  /** English genre word(s), e.g. "science fiction", "role-playing", "rock". */
  genre?: string;
  /** A specific series / franchise, e.g. "Gothic", "Star Wars", "The Witcher". */
  franchise?: string;
  /** Studio that made the works, e.g. "Piranha Bytes" ("games from Piranha Bytes"). */
  developer?: string;
  /** English country name, e.g. "Poland". */
  country?: string;
  yearFrom?: number;
  yearTo?: number;
  pcOnly?: boolean;
  /** At most this many songs per film / game / series ("one title per game" → 1). */
  perWork?: number;
  /** Wikipedia / web search queries. */
  queries: string[];
}

const GENRE_ALIASES: Record<string, string> = {
  'sci-fi': 'science fiction',
  scifi: 'science fiction',
  'sci fi': 'science fiction',
  'science-fiction': 'science fiction',
  rpg: 'role-playing',
  rpgs: 'role-playing',
  cprg: 'role-playing',
  crpg: 'role-playing',
  fps: 'first-person shooter',
  shooter: 'shooter',
  horror: 'horror',
  horrory: 'horror',
  fantasy: 'fantasy',
  action: 'action',
  akcji: 'action',
  comedy: 'comedy',
  komedie: 'comedy',
  animated: 'animated',
  animowane: 'animated',
  disney: 'animated',
  western: 'western',
  war: 'war',
  wojenne: 'war',
  thriller: 'thriller',
  racing: 'racing',
  strategy: 'strategy',
  rts: 'real-time strategy',
  adventure: 'adventure',
  platformer: 'platform',
  rock: 'rock',
  pop: 'pop',
  metal: 'heavy metal',
  'hip hop': 'hip hop',
  'hip-hop': 'hip hop',
  rap: 'hip hop',
  disco: 'disco',
  'disco polo': 'disco polo',
  jazz: 'jazz',
  punk: 'punk rock',
  grunge: 'grunge',
  country: 'country',
  reggae: 'reggae',
  techno: 'techno',
  house: 'house',
  edm: 'electronic dance',
  soul: 'soul',
  funk: 'funk',
  blues: 'blues',
  'new wave': 'new wave',
  synthpop: 'synth-pop',
  'synth pop': 'synth-pop',
  eurodance: 'eurodance',
  kpop: 'K-pop',
  'k-pop': 'K-pop',
};

const COUNTRY_ALIASES: Record<string, string> = {
  polish: 'Poland',
  polskie: 'Poland',
  polski: 'Poland',
  polska: 'Poland',
  polskich: 'Poland',
  german: 'Germany',
  niemieckie: 'Germany',
  french: 'France',
  italian: 'Italy',
  spanish: 'Spain',
  british: 'United Kingdom',
  uk: 'United Kingdom',
  american: 'United States',
  swedish: 'Sweden',
  czech: 'Czech Republic',
  ukrainian: 'Ukraine',
  korean: 'South Korea',
  japanese: 'Japan',
};

export const COUNTRY_QIDS: Record<string, string> = {
  Poland: 'Q36',
  Germany: 'Q183',
  France: 'Q142',
  Italy: 'Q38',
  Spain: 'Q29',
  'United Kingdom': 'Q145',
  'United States': 'Q30',
  Sweden: 'Q34',
  'Czech Republic': 'Q213',
  Ukraine: 'Q212',
  'South Korea': 'Q884',
  Japan: 'Q17',
};

const FILLER =
  /\b(songs?|hits?|music|tracks?|soundtracks?|osts?|themes?|best|top|greatest|popular|famous|classics?|of|the|from|to|in|on|for|with|z|ze|lat|lata|latach|piosenki|przeboje|utwory|muzyka|hity|najlepsze|i|and|or|&|released|release|between|after|before|since|until|till|through|made|published|launched|out|year|years|era|decade|most|biggest|iconic|all|time|ever|known|loved|favorite|favourite|great|good|played|selling|bestselling|wydane|wydanych|między|po|przed|od|do|w|we)\b/gi;

const COUNT_WORDS: Record<string, number> = {
  one: 1, a: 1, an: 1, single: 1, jeden: 1, jedna: 1, jedno: 1, jednym: 1, jednej: 1, jednego: 1,
  two: 2, dwa: 2, dwie: 2, dwoma: 2, three: 3, trzy: 3, four: 4, cztery: 4, five: 5, pięć: 5,
};
const COUNT = String.raw`(\d{1,2}|${Object.keys(COUNT_WORDS).join('|')})`;
const SONG_NOUN = String.raw`(?:songs?|tracks?|titles?|themes?|pieces?|tunes?|entr(?:y|ies)|utw[oó]r\p{L}*|piosen\p{L}*|tytu\p{L}*|motyw\p{L}*|kawał\p{L}*)`;
const WORK_NOUN = String.raw`(?:games?|films?|movies?|works?|titles?|series|shows?|franchises?|soundtracks?|osts?|albums?|gr[ęyaeę]\p{L}*|film\p{L}*|seria\p{L}*|serial\p{L}*|tytu\p{L}*)`;
const PER = String.raw`(?:per|for each|from each|for every|from every|each|na|z każd\p{L}*|dla każd\p{L}*)`;
// "one title per game", "max 2 songs from each film", "only one track per game", "po jednym utworze z każdej gry".
const PER_WORK_RE = new RegExp(
  String.raw`(?:(?<![\p{L}])(?:only|just|max(?:imum)?|at most|up to|no more than|tylko|maks(?:ymalnie)?|najwyżej)\s+)?(?:(?<![\p{L}])po\s+)?(?<![\p{L}\d])${COUNT}\s+(?:(?:main|best|top|most popular|famous|iconic|główn\p{L}*|najlepsz\p{L}*|najbardziej znan\p{L}*)\s+)?(?:${SONG_NOUN}\s+)?${PER}\s+(?:(?:one|single|jedn\p{L}*)\s+)?${WORK_NOUN}(?![\p{L}])`,
  'iu',
);
const THEMES_ONLY_RE = /(?<![\p{L}])(?:only (?:the )?main themes?|main themes? only|just (?:the )?main themes?|tylko motywy? główn\p{L}*|motywy? główn\p{L}* tylko)(?![\p{L}])/iu;
// Words that instruct the builder rather than describe the topic.
const INSTRUCTION_RE = /(?<![\p{L}])(?:please|generate|create|make|build|give me|give|include|list|pick|choose|select|add|use|want|need|i|me|wygeneruj|stwórz|zrób|daj|wybierz|dodaj|proszę|chcę|tylko|only|just|max|maximum|per|each|every)(?![\p{L}])/giu;

/** "one title per game" → { perWork: 1, rest: prompt without that instruction }. */
export function extractPerWork(prompt: string): { perWork?: number; rest: string } {
  const m = PER_WORK_RE.exec(prompt);
  if (m) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : COUNT_WORDS[m[1].toLowerCase()];
    if (n >= 1 && n <= 20) return { perWork: n, rest: (prompt.slice(0, m.index) + ' ' + prompt.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
  }
  const t = THEMES_ONLY_RE.exec(prompt);
  if (t) return { perWork: 1, rest: (prompt.slice(0, t.index) + ' ' + prompt.slice(t.index + t[0].length)).replace(/\s+/g, ' ').trim() };
  return { rest: prompt };
}

export function looksPolish(s: string): boolean {
  return /[ąćęłńóśźż]/i.test(s) || /\b(kto|jaki|jaka|czy|gdzie|kiedy|piosenk|zespół|śpiewa|polsk|przebo|utwor|muzyk|filmy|seriale|gry\b|lat \d)/i.test(s);
}

/** Rule-based reading of a prompt into a structured search plan. */
export function heuristicPlan(fullPrompt: string): SearchPlan {
  const plan: SearchPlan = { kind: 'songs', queries: [] };
  // Instructions about the size of each work's share are not part of the topic.
  const { perWork, rest: topic } = extractPerWork(fullPrompt);
  // "Most popular games 2000-2026. Generate one title per game.": the topic is the first part.
  const prompt = topic
    .split(/(?<=[.!?;])\s+/)
    .filter((s, i) => i === 0 || !/^\s*(?:please|generate|create|make|build|give|include|pick|choose|use|only|just|wygeneruj|stwórz|zrób|daj|wybierz|tylko)(?![\p{L}])/iu.test(s))
    .join(' ')
    .replace(/[.!?;]+\s*$/, '')
    .trim() || topic;
  if (perWork) plan.perWork = perWork;
  // A quoted name is the exact series/title the user means: Video games series "Gothic".
  const quoted = /["“„«]([^"”“»]{2,60})["”“»]/.exec(prompt)?.[1]?.trim();
  // "... from Piranha Bytes", "by Bethesda", "od CD Projekt": a studio, kept out of the genre words.
  const devMatch = /\s(?:from|by|developed by|made by|od|studia|studio)\s+([^,;"“”„]+?)\s*$/i.exec(prompt.replace(/["“”„«»]/g, ''));
  const developer = devMatch && !/\d/.test(devMatch[1]) && !/^(the )?(80|90|lat|years|decade)/i.test(devMatch[1]) ? devMatch[1].trim() : undefined;
  let p = ` ${prompt.toLowerCase()} `;
  if (developer) {
    const at = p.lastIndexOf(developer.toLowerCase());
    if (at >= 0) p = `${p.slice(0, at).replace(/\s(?:from|by|developed by|made by|od|studia|studio)\s*$/, ' ')} `;
  }
  if (quoted) p = p.replace(quoted.toLowerCase(), ' ').replace(/["“”„«»]/g, ' ');

  // Years: "1985", "1980-1989", "80s", "80's", "1980s", "lata 80", "lat 90."
  // "2000-2026", "2000 – 2026", "2000 to 2026", "between 2000 and 2026", "od 2000 do 2026", "2000/2026"
  const range = /\b(19\d\d|20\d\d)\s*(?:-|–|—|\/|to|and|until|till|through|thru|do|i)\s*(19\d\d|20\d\d)\b/.exec(p);
  // "since 2010", "after 2010", "od 2010" → open-ended; "before 2000", "until 1999", "przed 2000" → up to
  const after = /\b(?:since|after|from|od|po)\s+(19\d\d|20\d\d)\b(?!\s*(?:-|–|to|do|and|i)\s*\d)/.exec(p);
  const before = /\b(?:before|until|till|up to|przed|do)\s+(19\d\d|20\d\d)\b/.exec(p);
  const decade = /\b(?:(19|20)?(\d)0)\s*['’]?\s*s\b/.exec(p) ?? /\blat[a]?\s+(?:(19|20)?(\d)0)/.exec(p);
  const single = /\b(19[5-9]\d|20[0-3]\d)\b/.exec(p);
  if (range) {
    const [a, b] = [Number(range[1]), Number(range[2])];
    plan.yearFrom = Math.min(a, b);
    plan.yearTo = Math.max(a, b);
  } else if (after || before) {
    plan.yearFrom = after ? Number(after[1]) + (/\bafter|po\b/.test(after[0]) ? 1 : 0) : 1950;
    plan.yearTo = before ? Number(before[1]) - (/\bbefore|przed\b/.test(before[0]) ? 1 : 0) : new Date().getFullYear();
  } else if (decade) {
    const d = Number(decade[2]);
    const century = decade[1] ? Number(decade[1]) * 100 : d >= 5 ? 1900 : 2000;
    plan.yearFrom = century + d * 10;
    plan.yearTo = plan.yearFrom + 9;
  } else if (single) {
    plan.yearFrom = plan.yearTo = Number(single[1]);
  }

  if (/\b(films?|movies?|cinema|filmy|filmów|filmowe|kino|kinowe)\b/.test(p)) plan.workType = 'film';
  else if (/\b(games?|gaming|gry|gier|growe|videogames?)\b/.test(p)) plan.workType = 'video game';
  else if (/\b(series|tv|serial[eia]?|seriali|anime|cartoons?|bajki)\b/.test(p)) plan.workType = 'tv series';
  if (plan.workType) plan.kind = 'works';
  if (/\b(pc|computer|komputerowe)\b/.test(p)) plan.pcOnly = true;

  for (const [k, v] of Object.entries(COUNTRY_ALIASES)) {
    if (new RegExp(`\\b${k}\\b`).test(p)) {
      plan.country = v;
      break;
    }
  }
  const aliasKeys = Object.keys(GENRE_ALIASES).sort((a, b) => b.length - a.length);
  for (const k of aliasKeys) {
    if (new RegExp(`(^|[^a-z])${k.replace(/[-]/g, '\\-')}([^a-z]|$)`).test(p)) {
      plan.genre = GENRE_ALIASES[k];
      break;
    }
  }
  if (!plan.genre) {
    const rest = p
      .replace(FILLER, ' ')
      .replace(INSTRUCTION_RE, ' ')
      .replace(/\b(films?|movies?|games?|series|tv|pc|video|computer|gry|gier|filmy|seriale|saga|seria|serii|franchise|trilogy)\b/g, ' ')
      .replace(/\b(19|20)?\d0\s*['’]?s\b|\b\d{4}\b/g, ' ')
      // Leftover punctuation from ranges ("2000-2026", "2000 – 2010").
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (rest && rest.length > 2 && !Object.keys(COUNTRY_ALIASES).includes(rest)) plan.genre = rest;
  }

  // "Gothic video games series", "saga Wiedźmin": the leftover name is a franchise, not a genre.
  const SERIES_WORDS = /(^|\s)(series|saga|seria|serii|serię|franchise|trilogy|trylogia|universe|uniwersum)(?=\s|$)/g;
  if (plan.kind === 'works' && plan.genre && new RegExp(SERIES_WORDS.source).test(p)) {
    plan.franchise = plan.genre.replace(SERIES_WORDS, ' ').replace(/\s+/g, ' ').trim() || undefined;
  }
  if (plan.kind === 'works' && quoted) {
    plan.franchise = quoted;
    if (!plan.genre || plan.genre === quoted.toLowerCase()) plan.genre = undefined;
  }
  if (plan.kind === 'works' && developer) plan.developer = developer;

  plan.queries = [prompt.trim(), `list of ${prompt.trim()}`];
  if (plan.kind === 'works') {
    const w = plan.workType === 'tv series' ? 'television series' : plan.workType === 'video game' ? 'video games' : 'films';
    plan.queries.push(`list of ${plan.genre ? plan.genre + ' ' : ''}${w}`);
  }
  return plan;
}
