import type { SearchPlan } from '../services/plan';

export interface BuiltinCategory {
  id: string;
  name: string;
  emoji: string;
  prompt: string;
  plan: SearchPlan;
}

const songs = (yearFrom: number, yearTo: number, queries: string[]): SearchPlan => ({ kind: 'songs', yearFrom, yearTo, queries });

/** Built without the model: Wikidata + Billboard tables + Deezer playlists. */
export const BUILTIN_CATEGORIES: BuiltinCategory[] = [
  { id: 'builtin-60s', name: '60s hits', emoji: '🕺', prompt: '60s hits', plan: songs(1960, 1969, ['best songs of the 1960s']) },
  { id: 'builtin-70s', name: '70s hits', emoji: '🪩', prompt: '70s hits', plan: songs(1970, 1979, ['best songs of the 1970s']) },
  { id: 'builtin-80s', name: '80s hits', emoji: '📼', prompt: '80s hits', plan: songs(1980, 1989, ['best songs of the 1980s']) },
  { id: 'builtin-90s', name: '90s hits', emoji: '💿', prompt: '90s hits', plan: songs(1990, 1999, ['best songs of the 1990s']) },
  { id: 'builtin-00s', name: '2000s hits', emoji: '📱', prompt: '2000s hits', plan: songs(2000, 2009, ['best songs of the 2000s']) },
  { id: 'builtin-10s', name: '2010s hits', emoji: '🎧', prompt: '2010s hits', plan: songs(2010, 2019, ['best songs of the 2010s']) },
  {
    id: 'builtin-mix',
    name: 'All-time mix',
    emoji: '🎲',
    prompt: 'greatest hits of all time',
    plan: { kind: 'songs', yearFrom: 1955, yearTo: 2024, queries: ['best-selling singles of all time', 'list of best-selling singles'] },
  },
  {
    id: 'builtin-pl',
    name: 'Polish hits',
    emoji: '🇵🇱',
    prompt: 'polskie przeboje',
    plan: { kind: 'songs', country: 'Poland', yearFrom: 1960, yearTo: 2024, queries: ['polish hit songs', 'list of number-one singles in Poland'] },
  },
  {
    id: 'builtin-rock',
    name: 'Rock classics',
    emoji: '🎸',
    prompt: 'rock classics',
    plan: { kind: 'songs', genre: 'rock', yearFrom: 1960, yearTo: 2010, queries: ['greatest rock songs of all time'] },
  },
  {
    id: 'builtin-movies',
    name: 'Movie soundtracks',
    emoji: '🎬',
    prompt: 'famous movie soundtracks',
    plan: { kind: 'works', workType: 'film', queries: ['list of film scores', 'AFI 100 years of film scores'] },
  },
  {
    id: 'builtin-games',
    name: 'Video game music',
    emoji: '🎮',
    prompt: 'video game music',
    plan: { kind: 'works', workType: 'video game', queries: ['video game music', 'list of video game soundtracks'] },
  },
  {
    id: 'builtin-tv',
    name: 'TV series themes',
    emoji: '📺',
    prompt: 'tv series theme songs',
    plan: { kind: 'works', workType: 'tv series', queries: ['list of television theme music'] },
  },
];
