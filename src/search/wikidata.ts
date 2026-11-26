import { traced } from '../services/trace';
import { cached } from '../db/schema';
import { getJson, rateLimiter } from '../lib/net';
import { artistMatches, titleMatches } from '../lib/normalize';
import { yearOf } from '../lib/year';

const API = 'https://www.wikidata.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
const limit = rateLimiter(250, 2);

export const WORK_CLASSES = {
  film: 'Q11424',
  'video game': 'Q7889',
  'tv series': 'Q5398426',
} as const;
export type WorkType = keyof typeof WORK_CLASSES;

export const PLATFORM_PC = 'Q1406'; // Microsoft Windows (most PC games on Wikidata use Q1406 rather than Q16338)
export const PLATFORM_PC_GENERIC = 'Q16338';

export interface Work {
  qid: string;
  title: string;
  year: number | null;
  composers: string[];
  popularity: number;
  /** Developer entity ids (P178), when known. */
  developers?: string[];
}

export interface WdSong {
  qid: string;
  title: string;
  performers: string[];
  year: number | null;
  popularity: number;
}

function api<T>(params: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams({ format: 'json', origin: '*', ...params });
  return limit(() => getJson<T>(`${API}?${qs}`));
}

/** Find an entity id by label/alias, e.g. "sci-fi film" -> Q471839. */
async function findEntityRaw(label: string, lang = 'en'): Promise<{ id: string; label: string; description?: string } | null> {
  return cached(`wdent:${lang}:${label.toLowerCase()}`, 90 * 864e5, async () => {
    const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({
      action: 'wbsearchentities',
      search: label,
      language: lang,
      uselang: lang,
      type: 'item',
      limit: '5',
    });
    const hit = r.search?.[0];
    return hit ? { id: hit.id, label: hit.label ?? label, description: hit.description } : null;
  });
}

interface WdEntity {
  id: string;
  labels?: Record<string, { value: string }>;
  sitelinks?: Record<string, unknown>;
  claims?: Record<string, { mainsnak: { datavalue?: { value: unknown } } }[]>;
}

// Wikidata moved many names to the language-neutral "mul" label; always fall back to it.
function label(e: WdEntity, lang: string): string | undefined {
  return e.labels?.[lang]?.value ?? e.labels?.en?.value ?? e.labels?.mul?.value;
}

function claimYear(e: WdEntity, prop: string): number | null {
  const years = (e.claims?.[prop] ?? [])
    .map((c) => yearOf((c.mainsnak.datavalue?.value as { time?: string } | undefined)?.time))
    .filter((y): y is number => !!y);
  return years.length ? Math.min(...years) : null;
}

/**
 * Popular works (films / games / series) of a genre.
 * Uses light endpoints only (full entities are ~270 kB each): search API (haswbstatement) for ids,
 * page props for popularity, labels, then a small SPARQL VALUES query for year + composer,
 * falling back to per-entity claims when the query service is busy.
 */
async function worksByGenreRaw(opts: {
  type: WorkType;
  genreQid?: string | null;
  platformQid?: string | null;
  max?: number;
  lang?: string;
}): Promise<Work[]> {
  const { type, genreQid, platformQid, max = 60, lang = 'en' } = opts;
  const key = `wdworks5:${type}:${genreQid}:${platformQid}:${max}:${lang}`;
  return cached(key, 14 * 864e5, async () => {
    const pool = Math.min(600, Math.max(150, Math.ceil(max * 1.5)));
    const searchByTerms = async (terms: string[]): Promise<string[]> => {
      const found: string[] = [];
      for (let offset = 0; offset < pool; offset += 50) {
        const r = await api<{ query?: { search?: { title: string }[] }; continue?: unknown }>({
          action: 'query',
          list: 'search',
          srsearch: terms.join(' '),
          srlimit: '50',
          sroffset: String(offset),
          srprop: '',
        });
        const page = (r.query?.search ?? []).map((x) => x.title).filter((t) => /^Q\d+$/.test(t));
        found.push(...page);
        if (!r.continue || page.length < 50) break;
      }
      return found;
    };

    const terms = [`haswbstatement:P31=${WORK_CLASSES[type]}`];
    if (genreQid) terms.push(`haswbstatement:P136=${genreQid}`);
    if (platformQid) terms.push(`haswbstatement:P400=${platformQid}`);
    let ids = await searchByTerms(terms);

    // Some categories on Wikidata are modelled as a P31 subclass rather than a P136 genre
    // (e.g. Q63952888 "anime television series", Q202866 "animated feature film").
    if (genreQid && ids.length < 10) {
      const classTerms = [`haswbstatement:P31=${genreQid}`];
      if (platformQid) classTerms.push(`haswbstatement:P400=${platformQid}`);
      const classIds = await searchByTerms(classTerms);
      if (classIds.length > ids.length) ids = [...new Set([...ids, ...classIds])];
    }

    return describeWorks(ids, max, lang);
  });
}

/** Popularity (sitelinks), labels, year and composers for a set of work ids, most popular first. */
async function describeWorksRaw(ids: string[], max: number, lang = 'en'): Promise<Work[]> {
  const pop = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api<{ query?: { pages?: { title: string; pageprops?: Record<string, string> }[] } }>({
      action: 'query',
      prop: 'pageprops',
      ppprop: 'wb-sitelinks',
      titles: ids.slice(i, i + 50).join('|'),
      formatversion: '2',
    });
    r.query?.pages?.forEach((p) => pop.set(p.title, Number(p.pageprops?.['wb-sitelinks'] ?? 0)));
  }
  const top = [...new Set(ids)].sort((a, b) => (pop.get(b) ?? 0) - (pop.get(a) ?? 0)).slice(0, max);
  const labels = await getLabels(top, lang);
  const details = await workDetails(top, lang);
  return top
    .map((qid) => ({
      qid,
      title: labels.get(qid) ?? '',
      year: details.get(qid)?.year ?? null,
      composers: details.get(qid)?.composers ?? [],
      popularity: pop.get(qid) ?? 0,
      developers: details.get(qid)?.developers ?? [],
    }))
    .filter((w) => w.title && !/^Q\d+$/.test(w.title));
}

/** A game studio / company by name (e.g. "Piranha Bytes"). */
async function findDeveloperRaw(name: string, lang = 'en'): Promise<{ id: string; label: string } | null> {
  return cached(`wddev:${name.toLowerCase()}`, 90 * 864e5, async () => {
    const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({ action: 'wbsearchentities', search: name, language: lang, uselang: lang, type: 'item', limit: '7' });
    const hit = (r.search ?? []).find((x) => /develop|company|studio|publisher|enterprise|business|corporation/i.test(x.description ?? ''));
    return hit ? { id: hit.id, label: hit.label ?? name } : null;
  });
}

/** Works made by a developer (P178), oldest first. */
async function worksByDeveloperRaw(devQid: string, type?: WorkType, lang = 'en'): Promise<Work[]> {
  return cached(`wddevw:${devQid}:${type}:${lang}`, 14 * 864e5, async () => {
    const terms = [`haswbstatement:P178=${devQid}`];
    if (type) terms.push(`haswbstatement:P31=${WORK_CLASSES[type]}`);
    const r = await api<{ query?: { search?: { title: string }[] } }>({ action: 'query', list: 'search', srsearch: terms.join(' '), srlimit: '50', srprop: '' });
    const ids = (r.query?.search ?? []).map((x) => x.title).filter((t) => /^Q\d+$/.test(t));
    return (await describeWorks(ids, 40, lang)).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  });
}

/** Wikidata id for a title, if it exists as this kind of work (search only, cached). */
async function findWorkId(title: string, type: WorkType, lang: string): Promise<string | null> {
  return cached(`wdworkid2:${type}:${lang}:${title.toLowerCase()}`, 30 * 864e5, async () => {
    const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({ action: 'wbsearchentities', search: title, language: lang, uselang: lang, type: 'item', limit: '7' });
    const kind = type === 'video game' ? /video game|computer game|game/i : TYPE_WORDS[type];
    // "home video game console" also mentions video games: exclude hardware, companies, media about games.
    const base = 'soundtrack|album|song|character|console|platform|hardware|handheld|engine|company|developer|publisher|magazine|peripheral|controller|accessory|emulator|award|convention|genre|novel|book|comic';
    const other = type === 'video game' ? '|series|franchise|system|film|television|anime' : type === 'film' ? '|series|franchise|video game|television' : '|franchise|video game|film';
    const notAWork = new RegExp(base + other, 'i');
    const hits = (r.search ?? []).filter((x) => kind.test(x.description ?? '') && !notAWork.test(x.description ?? ''));
    if (type === 'tv series') {
      // Prefer an actual television/anime series over a manga series with the same title.
      const tvHit = hits.find((x) => /television|tv|anime/i.test(x.description ?? '') && !/\bmanga\b/i.test(x.description ?? ''));
      if (tvHit) return tvHit.id;
    }
    return hits[0]?.id ?? null;
  });
}

/** Verify many titles at once: parallel id lookups, then one batch for year / composer / developer. */
async function verifyWorksRaw(titles: string[], type: WorkType, lang = 'en'): Promise<Map<string, Work | null>> {
  const ids = new Map<string, string | null>();
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < titles.length) {
        const t = titles[next++];
        ids.set(t, await findWorkId(t, type, lang).catch(() => null));
      }
    }),
  );
  const unique = [...new Set([...ids.values()].filter((x): x is string => !!x))];
  const works = new Map((unique.length ? await describeWorks(unique, unique.length, lang) : []).map((w) => [w.qid, w]));
  return new Map(titles.map((t) => [t, works.get(ids.get(t) ?? '') ?? null]));
}

const TYPE_WORDS: Record<WorkType, RegExp> = {
  film: /film|movie/i,
  'video game': /game/i,
  'tv series': /television|tv|series|anime/i,
};

/**
 * A franchise / series by name (e.g. "Gothic" → "video game series", "Star Wars" → "media franchise").
 * Returns null when the name isn't a series.
 */
async function findFranchiseRaw(name: string, type?: WorkType, lang = 'en'): Promise<{ id: string; label: string; description: string } | null> {
  return cached(`wdfr:${lang}:${type}:${name.toLowerCase()}`, 30 * 864e5, async () => {
    const queries = type ? [`${name} ${type} series`, name] : [name];
    for (const q of queries) {
      const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({
        action: 'wbsearchentities',
        search: q,
        language: lang,
        uselang: lang,
        type: 'item',
        limit: '10',
      });
      const hit = (r.search ?? []).find(
        (x) => /series|franchise|saga|trilogy|universe/i.test(x.description ?? '') && (!type || TYPE_WORDS[type].test(x.description ?? '') || /franchise/i.test(x.description ?? '')),
      );
      if (hit) return { id: hit.id, label: hit.label ?? name, description: hit.description ?? '' };
    }
    return null;
  });
}

/** Works in a series: its "has part" (P527) list plus everything "part of the series" (P179). */
async function franchiseWorksRaw(qid: string, type?: WorkType, lang = 'en'): Promise<Work[]> {
  return cached(`wdfrw3:${lang}:${type}:${qid}`, 14 * 864e5, async () => {
    const ids = new Set<string>();
    const parts = await api<{ claims?: WdEntity['claims'] }>({ action: 'wbgetclaims', entity: qid, property: 'P527' }).catch(() => null);
    (parts?.claims?.P527 ?? []).forEach((c) => {
      const id = (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id;
      if (id) ids.add(id);
    });
    const terms = [`haswbstatement:P179=${qid}`];
    if (type) terms.push(`haswbstatement:P31=${WORK_CLASSES[type]}`);
    const r = await api<{ query?: { search?: { title: string }[] } }>({ action: 'query', list: 'search', srsearch: terms.join(' '), srlimit: '50', srprop: '' });
    (r.query?.search ?? []).forEach((x) => /^Q\d+$/.test(x.title) && ids.add(x.title));
    const works = await describeWorks([...ids], 40, lang);
    // Composers are often recorded only on the first game/film; a series usually keeps its composer.
    const counts = new Map<string, number>();
    works.forEach((w) => w.composers.forEach((c) => counts.set(c, (counts.get(c) ?? 0) + 1)));
    const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (main) works.forEach((w) => !w.composers.length && w.composers.push(main));
    return works.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
  });
}

async function getLabels(ids: string[], lang: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api<{ entities?: Record<string, WdEntity> }>({
      action: 'wbgetentities',
      ids: ids.slice(i, i + 50).join('|'),
      props: 'labels',
      languages: lang === 'en' ? 'en|mul' : `${lang}|en|mul`,
    });
    Object.values(r.entities ?? {}).forEach((e) => {
      const l = label(e, lang);
      if (l) out.set(e.id, l);
    });
  }
  return out;
}

type Details = { year: number | null; composers: string[]; developers: string[] };

async function workDetails(ids: string[], lang: string): Promise<Map<string, Details>> {
  const out = new Map<string, Details>();
  if (!ids.length) return out;
  const query = `SELECT ?w (YEAR(MIN(?d)) AS ?y) (GROUP_CONCAT(DISTINCT ?cl; separator="|") AS ?c) (GROUP_CONCAT(DISTINCT ?dev; separator="|") AS ?dv) WHERE {
  VALUES ?w { ${ids.map((i) => `wd:${i}`).join(' ')} }
  OPTIONAL { ?w wdt:P577 ?d }
  OPTIONAL { ?w wdt:P178 ?dev }
  OPTIONAL { ?w wdt:P86 ?comp . ?comp rdfs:label ?cl FILTER(LANG(?cl) IN ("${lang}", "en", "mul")) }
} GROUP BY ?w`;
  try {
    const res = await fetch(`${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, { headers: { Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) throw new RateLimited(`HTTP ${res.status}`);
    const data = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
    for (const b of data.results.bindings) {
      out.set(b.w.value.split('/').pop()!, {
        year: b.y ? Number(b.y.value) : null,
        composers: [...new Set((b.c?.value ?? '').split('|').filter(Boolean))],
        developers: (b.dv?.value ?? '').split('|').filter(Boolean).map((u) => u.split('/').pop()!),
      });
    }
    return out;
  } catch {
    // Query service busy: fetch release dates one by one (small responses), skip composers.
    await Promise.all(
      ids.map(async (id) => {
        const r = await api<{ claims?: WdEntity['claims'] }>({ action: 'wbgetclaims', entity: id }).catch(() => null);
        const devs = (r?.claims?.P178 ?? []).map((c) => (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id).filter((x): x is string => !!x);
        out.set(id, { year: r ? claimYear({ id, claims: r.claims }, 'P577') : null, composers: [], developers: devs });
      }),
    );
    return out;
  }
}

export class RateLimited extends Error {}

/** Popular singles released in a year range (SPARQL). Throws RateLimited when WDQS is overloaded. */
async function songsByYearsRaw(opts: {
  yearFrom: number;
  yearTo: number;
  genreQid?: string | null;
  countryQid?: string | null;
  max?: number;
  lang?: string;
}): Promise<WdSong[]> {
  const { yearFrom, yearTo, genreQid, countryQid, max = 150, lang = 'en' } = opts;
  const key = `wdsongs2:${yearFrom}-${yearTo}:${genreQid}:${countryQid}:${max}`;
  return cached(key, 30 * 864e5, async () => {
    const genre = genreQid ? `?s wdt:P136/wdt:P279? wd:${genreQid} .` : '';
    const country = countryQid
      ? `{ ?s wdt:P495 wd:${countryQid} } UNION { ?p wdt:P27 wd:${countryQid} } UNION { ?p wdt:P495 wd:${countryQid} }`
      : '';
    const minLinks = countryQid || genreQid ? 3 : 12;
    const query = `SELECT ?s ?sLabel (GROUP_CONCAT(DISTINCT ?pLabel; separator="|") AS ?ps) (YEAR(MIN(?date)) AS ?y) (MAX(?n) AS ?links) WHERE {
  ?s wdt:P31 wd:Q134556; wdt:P577 ?date; wdt:P175 ?p; wikibase:sitelinks ?n .
  FILTER(?n >= ${minLinks})
  ${genre}
  ${country}
  ?p rdfs:label ?pLabel FILTER(LANG(?pLabel) IN ("en", "mul"))
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang},en,mul". }
} GROUP BY ?s ?sLabel HAVING(YEAR(MIN(?date)) >= ${yearFrom} && YEAR(MIN(?date)) <= ${yearTo}) ORDER BY DESC(?links) LIMIT ${max}`;
    const res = await fetch(`${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, {
      headers: { Accept: 'application/sparql-results+json' },
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 429 || res.status === 503) throw new RateLimited('Wikidata query service is busy');
    if (!res.ok) throw new Error(`Wikidata SPARQL HTTP ${res.status}`);
    const data = (await res.json()) as {
      results: { bindings: Record<string, { value: string }>[] };
    };
    return data.results.bindings
      .map((b) => ({
        qid: b.s.value.split('/').pop()!,
        title: b.sLabel?.value ?? '',
        performers: (b.ps?.value ?? '').split('|').filter(Boolean),
        year: b.y ? Number(b.y.value) : null,
        popularity: Number(b.links?.value ?? 0),
      }))
      .filter((s) => s.title && !/^Q\d+$/.test(s.title) && s.performers.length);
  });
}

export interface WorkExtras {
  /** IMDb id (P345), e.g. tt0111161. */
  imdb?: string;
  /** Steam application id (P1733). */
  steam?: number;
  /** Wikipedia article titles by language. */
  wiki: Record<string, string>;
}

/**
 * Join keys for the popularity sources: IMDb / Steam ids and Wikipedia article titles.
 * Titles come from the light sitelinks endpoint; ids from one SPARQL query (skipped when busy).
 */
async function workExtrasRaw(ids: string[], langs: string[]): Promise<Map<string, WorkExtras>> {
  const out = new Map<string, WorkExtras>(ids.map((id) => [id, { wiki: {} }]));
  const sites = [...new Set(langs)].map((l) => `${l}wiki`);
  for (let i = 0; i < ids.length; i += 50) {
    const r = await api<{ entities?: Record<string, { id: string; sitelinks?: Record<string, { title: string }> }> }>({
      action: 'wbgetentities',
      ids: ids.slice(i, i + 50).join('|'),
      props: 'sitelinks',
      sitefilter: sites.join('|'),
    }).catch(() => null);
    Object.values(r?.entities ?? {}).forEach((e) => {
      const x = out.get(e.id);
      if (!x) return;
      for (const [site, v] of Object.entries(e.sitelinks ?? {})) x.wiki[site.replace(/wiki$/, '')] = v.title;
    });
  }
  for (let i = 0; i < ids.length; i += 150) {
    const chunk = ids.slice(i, i + 150);
    const query = `SELECT ?w ?imdb ?steam WHERE { VALUES ?w { ${chunk.map((x) => `wd:${x}`).join(' ')} } OPTIONAL { ?w wdt:P345 ?imdb } OPTIONAL { ?w wdt:P1733 ?steam } }`;
    try {
      const res = await fetch(`${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, { headers: { Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) continue;
      const data = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
      for (const b of data.results.bindings) {
        const x = out.get(b.w.value.split('/').pop()!);
        if (!x) continue;
        if (b.imdb && !x.imdb) x.imdb = b.imdb.value;
        if (b.steam && !x.steam && /^\d+$/.test(b.steam.value)) x.steam = Number(b.steam.value);
      }
    } catch {
      /* query service busy: popularity falls back to pageviews and sitelinks */
    }
  }
  return out;
}

export interface WdArtist {
  qid: string;
  name: string;
  popularity: number;
  /** MusicBrainz artist id (P434). */
  mbid?: string;
}

/** Artists (people or bands) of a genre, optionally from a country, most sitelinks first. */
async function artistsByRaw(opts: { genreQid: string; countryQid?: string | null; max?: number; lang?: string }): Promise<WdArtist[]> {
  const { genreQid, countryQid, max = 150, lang = 'en' } = opts;
  return cached(`wdartists:${genreQid}:${countryQid}:${max}:${lang}`, 30 * 864e5, async () => {
    const country = countryQid ? `{ ?a wdt:P27 wd:${countryQid} } UNION { ?a wdt:P495 wd:${countryQid} } UNION { ?a wdt:P740/wdt:P17 wd:${countryQid} }` : '';
    const query = `SELECT ?a ?aLabel (SAMPLE(?mb) AS ?mbid) (MAX(?n) AS ?links) WHERE {
  ?a wdt:P136/wdt:P279? wd:${genreQid}; wikibase:sitelinks ?n .
  FILTER(?n >= ${countryQid ? 2 : 8})
  ${country}
  OPTIONAL { ?a wdt:P434 ?mb }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "${lang},en,mul". }
} GROUP BY ?a ?aLabel ORDER BY DESC(?links) LIMIT ${max}`;
    const res = await fetch(`${SPARQL}?${new URLSearchParams({ query, format: 'json' })}`, { headers: { Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(30_000) });
    if (res.status === 429 || res.status === 503) throw new RateLimited('Wikidata query service is busy');
    if (!res.ok) throw new Error(`Wikidata SPARQL HTTP ${res.status}`);
    const data = (await res.json()) as { results: { bindings: Record<string, { value: string }>[] } };
    return data.results.bindings
      .map((b) => ({ qid: b.a.value.split('/').pop()!, name: b.aLabel?.value ?? '', popularity: Number(b.links?.value ?? 0), mbid: b.mbid?.value }))
      .filter((a) => a.name && !/^Q\d+$/.test(a.name));
  });
}

const WORK_DESC_OK = /\b(film|movie|video game|computer game|television|tv series|anime|miniseries|animated series|web series|ova|ona)\b/i;
const WORK_DESC_BAD =
  /\b(soundtrack|album|song|single|character|console|platform|hardware|handheld|engine|company|developer|publisher|magazine|award|genre|novel|book|comic|manga|discography|compilation|episode|list of)\b/i;
const SONG_DESC_OK = /\b(song|single|theme|composition|musical work|opening|ending|soundtrack|track|instrumental)\b/i;

const WORK_INSTANCE_QIDS = new Set([
  'Q11424', // film
  'Q7889', // video game
  'Q5398426', // television series
  'Q63952888', // anime television series
  'Q202866', // animated feature film
  'Q581714', // animated series
  'Q21191270', // television film
  'Q1259759', // miniseries
  'Q526877', // web series
  'Q220898', // original video animation
  'Q1047299', // original net animation
]);

function claimEntityIds(e: WdEntity | undefined, prop: string): string[] {
  return (e?.claims?.[prop] ?? [])
    .map((c) => (c.mainsnak.datavalue?.value as { id?: string } | undefined)?.id)
    .filter((id): id is string => !!id && /^Q\d+$/.test(id));
}

function isWorkEntity(e: WdEntity, desc?: string): boolean {
  const p31 = claimEntityIds(e, 'P31');
  if (p31.some((q) => WORK_INSTANCE_QIDS.has(q))) return true;
  const d = desc ?? '';
  return WORK_DESC_OK.test(d) && !WORK_DESC_BAD.test(d);
}

/**
 * Look up a game / movie / TV series / anime on Wikidata by title and return its localized label
 * and original release year (P577 publication date or P580 start time).
 */
async function lookupWorkReleaseYearRaw(
  title: string,
  lang = 'en',
): Promise<{ qid: string; title: string; year: number | null } | null> {
  const clean = title.trim();
  if (clean.length < 2) return null;
  return cached(`wdworkyr:${lang}:${clean.toLowerCase()}`, 30 * 864e5, async () => {
    const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({
      action: 'wbsearchentities',
      search: clean,
      language: 'en',
      uselang: 'en',
      type: 'item',
      limit: '8',
    });
    const hits = (r.search ?? []).filter((x) => WORK_DESC_OK.test(x.description ?? '') && !WORK_DESC_BAD.test(x.description ?? ''));
    const pick = hits.find((x) => titleMatches(x.label ?? '', clean, 0.85)) ?? hits[0];
    if (!pick) return null;
    const ent = await api<{ entities?: Record<string, WdEntity> }>({
      action: 'wbgetentities',
      ids: pick.id,
      props: 'claims|labels',
      languages: lang === 'en' ? 'en|mul' : `${lang}|en|mul`,
    });
    const e = ent.entities?.[pick.id];
    if (!e) return null;
    const year = claimYear(e, 'P577') ?? claimYear(e, 'P580');
    return { qid: pick.id, title: label(e, lang) ?? pick.label ?? clean, year };
  });
}

/**
 * Find whether a song (by artist + title) is linked on Wikidata as a soundtrack/theme of a
 * game, movie, TV series, or anime (checking forward P1441/P361 links and reverse P942 theme-music links).
 * Returns the localized work title (preferring `lang`, falling back to English) plus work/song years.
 */
async function findSongWorkRaw(
  artist: string,
  title: string,
  lang = 'en',
): Promise<{ work: string; workYear: number | null; songYear: number | null } | null> {
  const cleanTitle = title.trim();
  const cleanArtist = artist.trim();
  if (cleanTitle.length < 2 || cleanArtist.length < 2) return null;
  return cached(`wdsongwork:${lang}:${cleanArtist.toLowerCase()}|${cleanTitle.toLowerCase()}`, 30 * 864e5, async () => {
    const r = await api<{ search?: { id: string; label?: string; description?: string }[] }>({
      action: 'wbsearchentities',
      search: cleanTitle,
      language: 'en',
      uselang: 'en',
      type: 'item',
      limit: '8',
    });
    let candIds = (r.search ?? [])
      .filter((x) => SONG_DESC_OK.test(x.description ?? '') && titleMatches(x.label ?? '', cleanTitle, 0.8))
      .map((x) => x.id)
      .slice(0, 4);

    if (!candIds.length) {
      const r2 = await api<{ search?: { id: string; label?: string; description?: string }[] }>({
        action: 'wbsearchentities',
        search: `${cleanTitle} ${cleanArtist}`,
        language: 'en',
        uselang: 'en',
        type: 'item',
        limit: '5',
      });
      candIds = (r2.search ?? [])
        .filter((x) => SONG_DESC_OK.test(x.description ?? '') && titleMatches(x.label ?? '', cleanTitle, 0.8))
        .map((x) => x.id)
        .slice(0, 4);
    }
    if (!candIds.length) return null;

    const songRes = await api<{ entities?: Record<string, WdEntity> }>({
      action: 'wbgetentities',
      ids: candIds.join('|'),
      props: 'claims|labels',
      languages: 'en|mul',
    });
    const songEnts = candIds.map((id) => songRes.entities?.[id]).filter((e): e is WdEntity => !!e);
    if (!songEnts.length) return null;

    // Verify performer (P175) or composer (P86) matches `artist`.
    const artistIds = [...new Set(songEnts.flatMap((e) => [...claimEntityIds(e, 'P175'), ...claimEntityIds(e, 'P86')]))];
    const artistLabels = artistIds.length ? await getLabels(artistIds, 'en') : new Map<string, string>();
    const matchedSong = songEnts.find((e) => {
      const ids = [...claimEntityIds(e, 'P175'), ...claimEntityIds(e, 'P86')];
      return ids.some((id) => {
        const lbl = artistLabels.get(id);
        return lbl ? artistMatches(lbl, cleanArtist) : false;
      });
    });
    if (!matchedSong) return null;

    const songYear = claimYear(matchedSong, 'P577');
    // Collect candidate work QIDs from forward links (P1441 present in work, P361 part of)
    // and reverse P942 ("theme music" on a film/game/TV/anime pointing to this song).
    const linkedIds = new Set<string>([...claimEntityIds(matchedSong, 'P1441'), ...claimEntityIds(matchedSong, 'P361')]);
    const rev = await api<{ query?: { search?: { title: string }[] } }>({
      action: 'query',
      list: 'search',
      srsearch: `haswbstatement:P942=${matchedSong.id}`,
      srlimit: '5',
      srprop: '',
    }).catch(() => null);
    (rev?.query?.search ?? []).forEach((x) => {
      if (/^Q\d+$/.test(x.title)) linkedIds.add(x.title);
    });
    if (!linkedIds.size) return null;

    const workRes = await api<{ entities?: Record<string, WdEntity & { descriptions?: Record<string, { value: string }> }> }>({
      action: 'wbgetentities',
      ids: [...linkedIds].slice(0, 10).join('|'),
      props: 'claims|labels|descriptions',
      languages: lang === 'en' ? 'en|mul' : `${lang}|en|mul`,
    });
    for (const id of linkedIds) {
      const we = workRes.entities?.[id];
      if (!we) continue;
      const desc = we.descriptions?.en?.value ?? we.descriptions?.[lang]?.value;
      if (!isWorkEntity(we, desc)) continue;
      const workTitle = label(we, lang);
      if (!workTitle) continue;
      const workYear = claimYear(we, 'P577') ?? claimYear(we, 'P580');
      return { work: workTitle, workYear, songYear };
    }
    return null;
  });
}

// ---- traced exports (build log) ----
export const findEntity = (...args: Parameters<typeof findEntityRaw>): ReturnType<typeof findEntityRaw> =>
  traced('wikidata', 'find entity', { label: args[0], lang: args[1] }, () => findEntityRaw(...args)) as ReturnType<typeof findEntityRaw>;

export const worksByGenre = (...args: Parameters<typeof worksByGenreRaw>): ReturnType<typeof worksByGenreRaw> =>
  traced('wikidata', 'popular works by genre', { opts: args[0] }, () => worksByGenreRaw(...args), { summarize: (r) => ({ count: r.length, works: r.slice(0, 20).map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}${w.composers.length ? ` – music: ${w.composers.join(', ')}` : ''}`) }) }) as ReturnType<typeof worksByGenreRaw>;

export const describeWorks = (...args: Parameters<typeof describeWorksRaw>): ReturnType<typeof describeWorksRaw> =>
  traced('wikidata', 'work details (year, composer, developer)', { ids: args[0], max: args[1], lang: args[2] }, () => describeWorksRaw(...args), { summarize: (r) => ({ count: r.length, works: r.slice(0, 20).map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}${w.composers.length ? ` – music: ${w.composers.join(', ')}` : ''}`) }) }) as ReturnType<typeof describeWorksRaw>;

export const findFranchise = (...args: Parameters<typeof findFranchiseRaw>): ReturnType<typeof findFranchiseRaw> =>
  traced('wikidata', 'find series / franchise', { name: args[0], type: args[1], lang: args[2] }, () => findFranchiseRaw(...args)) as ReturnType<typeof findFranchiseRaw>;

export const franchiseWorks = (...args: Parameters<typeof franchiseWorksRaw>): ReturnType<typeof franchiseWorksRaw> =>
  traced('wikidata', 'works in series', { qid: args[0], type: args[1], lang: args[2] }, () => franchiseWorksRaw(...args), { summarize: (r) => ({ count: r.length, works: r.slice(0, 20).map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}${w.composers.length ? ` – music: ${w.composers.join(', ')}` : ''}`) }) }) as ReturnType<typeof franchiseWorksRaw>;

export const findDeveloper = (...args: Parameters<typeof findDeveloperRaw>): ReturnType<typeof findDeveloperRaw> =>
  traced('wikidata', 'find developer', { name: args[0], lang: args[1] }, () => findDeveloperRaw(...args)) as ReturnType<typeof findDeveloperRaw>;

export const worksByDeveloper = (...args: Parameters<typeof worksByDeveloperRaw>): ReturnType<typeof worksByDeveloperRaw> =>
  traced('wikidata', 'works by developer', { devQid: args[0], type: args[1], lang: args[2] }, () => worksByDeveloperRaw(...args), { summarize: (r) => ({ count: r.length, works: r.slice(0, 20).map((w) => `${w.title}${w.year ? ` (${w.year})` : ''}${w.composers.length ? ` – music: ${w.composers.join(', ')}` : ''}`) }) }) as ReturnType<typeof worksByDeveloperRaw>;

export const workExtras = (...args: Parameters<typeof workExtrasRaw>): ReturnType<typeof workExtrasRaw> =>
  traced('wikidata', 'work ids (IMDb, Steam) and article titles', { ids: args[0], langs: args[1] }, () => workExtrasRaw(...args), {
    summarize: (m) => [...m.entries()].slice(0, 20).map(([q, x]) => `${q}: ${Object.values(x.wiki)[0] ?? '?'}${x.imdb ? ` imdb ${x.imdb}` : ''}${x.steam ? ` steam ${x.steam}` : ''}`),
  }) as ReturnType<typeof workExtrasRaw>;

export const artistsBy = (...args: Parameters<typeof artistsByRaw>): ReturnType<typeof artistsByRaw> =>
  traced('wikidata', 'artists by genre / country (SPARQL)', { opts: args[0] }, () => artistsByRaw(...args), { summarize: (r) => ({ count: r.length, artists: r.slice(0, 20).map((a) => `${a.name} (${a.popularity})`) }) }) as ReturnType<typeof artistsByRaw>;

export const songsByYears = (...args: Parameters<typeof songsByYearsRaw>): ReturnType<typeof songsByYearsRaw> =>
  traced('wikidata', 'popular singles (SPARQL)', { opts: args[0] }, () => songsByYearsRaw(...args), { summarize: (r) => ({ count: r.length, songs: r.slice(0, 15).map((s) => `${s.performers[0]} – ${s.title}${s.year ? ` (${s.year})` : ''}`) }) }) as ReturnType<typeof songsByYearsRaw>;

export const verifyWorks = (...args: Parameters<typeof verifyWorksRaw>): ReturnType<typeof verifyWorksRaw> =>
  traced('wikidata', 'verify works (batch)', { titles: args[0], type: args[1] }, () => verifyWorksRaw(...args), {
    summarize: (m) => [...m.entries()].map(([t, w]) => `${t} → ${w ? `${w.title} (${w.year ?? '?'}) [${w.qid}]` : 'not found'}`),
  }) as ReturnType<typeof verifyWorksRaw>;

export const lookupWorkReleaseYear = (...args: Parameters<typeof lookupWorkReleaseYearRaw>): ReturnType<typeof lookupWorkReleaseYearRaw> =>
  traced('wikidata', 'work release year', { title: args[0], lang: args[1] }, () => lookupWorkReleaseYearRaw(...args)) as ReturnType<typeof lookupWorkReleaseYearRaw>;

export const findSongWork = (...args: Parameters<typeof findSongWorkRaw>): ReturnType<typeof findSongWorkRaw> =>
  traced('wikidata', 'song → game/movie/TV work', { artist: args[0], title: args[1], lang: args[2] }, () => findSongWorkRaw(...args)) as ReturnType<typeof findSongWorkRaw>;
