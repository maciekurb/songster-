import { heuristicPlan, looksPolish, type SearchPlan } from '../../services/plan';
import type { Intent, Lang } from '../types';

/**
 * Step 1: parse the prompt (or use a built-in SearchPlan) into a deterministic Intent.
 */
export function understand(prompt: string, o: { builtin?: SearchPlan } = {}): { intent: Intent; trace: unknown } {
  const lang: Lang = looksPolish(prompt) ? 'pl' : 'en';
  if (o.builtin) {
    return {
      intent: { ...fromPlan(o.builtin, lang), decidedBy: 'builtin' },
      trace: { builtin: o.builtin },
    };
  }
  const rule = heuristicPlan(prompt);
  const intent: Intent = { ...fromPlan(rule, lang), decidedBy: 'rules' };
  return { intent, trace: { rule, final: intent } };
}

/** A rule-parser / built-in plan as an intent. */
export function fromPlan(p: SearchPlan, lang: Lang): Omit<Intent, 'decidedBy'> {
  const works = p.kind === 'works' && !!p.workType;
  const now = new Date().getFullYear();
  let yearFrom = p.yearFrom;
  let yearTo = p.yearTo;
  if (yearFrom && yearTo && yearFrom > yearTo) [yearFrom, yearTo] = [yearTo, yearFrom];
  if (yearFrom && !yearTo) yearTo = now;
  if (yearTo && !yearFrom) yearFrom = 1900;
  if (yearTo && yearTo > now + 1) yearTo = now + 1;

  return {
    lang,
    mode: works ? 'works' : 'songs',
    workType: works ? p.workType : undefined,
    franchise: works ? p.franchise : undefined,
    developer: works ? p.developer : undefined,
    genre: p.genre,
    country: p.country,
    yearFrom,
    yearTo,
    pcOnly: !!p.pcOnly,
    // A series has few works: take several songs from each.
    perWork: works ? (p.perWork ?? (p.franchise || p.developer ? undefined : 1)) : undefined,
    perArtist: works ? undefined : 1,
    queries: p.queries,
  };
}

export function describeIntent(i: Intent): string {
  const parts: string[] = [];
  if (i.mode === 'single_work') parts.push(`music from the ${i.workType} “${i.name}” only`);
  else if (i.mode === 'artist') parts.push(`songs by ${i.name}`);
  else if (i.mode === 'works') parts.push(`${i.workType} soundtracks`);
  else parts.push('songs');
  if (i.genre) parts.push(`genre: ${i.genre}`);
  if (i.country) parts.push(`country: ${i.country}`);
  if (i.yearFrom) parts.push(`released ${i.yearFrom}–${i.yearTo ?? ''}`);
  if (i.pcOnly) parts.push('PC');
  if (i.franchise) parts.push(`series: ${i.franchise}`);
  if (i.developer) parts.push(`developer: ${i.developer}`);
  if (i.perWork) parts.push(`${i.perWork} per ${i.workType}`);
  if (i.perArtist) parts.push(`${i.perArtist} per artist`);
  parts.push(`wiki: ${i.lang}`);
  return parts.join(', ');
}
