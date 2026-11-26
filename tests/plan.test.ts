import { describe, expect, it } from 'vitest';
import { heuristicPlan } from '../src/services/plan';

describe('heuristic plan', () => {
  it('detects decades', () => {
    expect(heuristicPlan("80's songs")).toMatchObject({ kind: 'songs', yearFrom: 1980, yearTo: 1989 });
    expect(heuristicPlan('1990s rock')).toMatchObject({ yearFrom: 1990, yearTo: 1999, genre: 'rock' });
    expect(heuristicPlan('2000s hits')).toMatchObject({ yearFrom: 2000, yearTo: 2009 });
    expect(heuristicPlan('Polskie przeboje lat 90')).toMatchObject({ yearFrom: 1990, yearTo: 1999, country: 'Poland' });
  });
  it('detects works', () => {
    expect(heuristicPlan('Sci-fi movies')).toMatchObject({ kind: 'works', workType: 'film', genre: 'science fiction' });
    expect(heuristicPlan('RPG PC games')).toMatchObject({ kind: 'works', workType: 'video game', genre: 'role-playing', pcOnly: true });
  });
});

import { playlistMatches } from '../src/pipeline/stages/discover';
describe('playlist topic filter', () => {
  it('requires the topic, not just a generic word', () => {
    expect(playlistMatches('Horror Movie', 'Sci-fi movies', 'science fiction')).toBe(false);
    expect(playlistMatches('> Movies SCI-FI Soundtrack', 'Sci-fi movies', 'science fiction')).toBe(true);
    expect(playlistMatches('Best Science Fiction Themes', 'Sci-fi movies', 'science fiction')).toBe(true);
    expect(playlistMatches('Top 80s Hits', '80s hits')).toBe(true);
    expect(playlistMatches('Anything', 'best songs')).toBe(true);
  });
});

describe('franchise detection', () => {
  it('treats a named series as a franchise', () => {
    expect(heuristicPlan('Gothic video games series')).toMatchObject({ kind: 'works', workType: 'video game', franchise: 'gothic' });
    expect(heuristicPlan('saga Wiedźmin gry')).toMatchObject({ workType: 'video game', franchise: 'wiedźmin' });
  });
  it('leaves genres alone', () => {
    expect(heuristicPlan('Sci-fi movies').franchise).toBeUndefined();
  });
});

describe('quoted series and developer', () => {
  it('reads the quoted name as the series and "from X" as the studio', () => {
    const plan = heuristicPlan('Video games series "Gothic" from Piranha Bytes');
    expect(plan).toMatchObject({ kind: 'works', workType: 'video game', franchise: 'Gothic', developer: 'Piranha Bytes' });
    expect(plan.genre).toBeUndefined();
  });
  it('does not treat decades as studios', () => {
    expect(heuristicPlan('songs from the 80s').developer).toBeUndefined();
    expect(heuristicPlan('games from the 90s').developer).toBeUndefined();
  });
  it('handles Polish', () => {
    expect(heuristicPlan('gry z serii „Wiedźmin” od CD Projekt')).toMatchObject({ franchise: 'Wiedźmin', developer: 'CD Projekt' });
  });
});

describe('filler words around years', () => {
  it('does not turn "released between" into a genre', () => {
    const p = heuristicPlan('Video games released between 2000-2026');
    expect(p).toMatchObject({ kind: 'works', workType: 'video game', yearFrom: 2000, yearTo: 2026 });
    expect(p.genre).toBeUndefined();
    expect(heuristicPlan('films from 1990 to 1999').genre).toBeUndefined();
    expect(heuristicPlan('gry wydane w latach 2000-2010').genre).toBeUndefined();
  });
  it('keeps a real genre next to a year range', () => {
    expect(heuristicPlan('horror movies released between 1980-1989')).toMatchObject({ genre: 'horror', yearFrom: 1980, yearTo: 1989 });
  });
});

describe('year ranges in words (real prompt from a build log)', () => {
  it('reads "from years 2000 to 2026" as a range and ignores "most popular"', () => {
    const p = heuristicPlan('most popular video games from years 2000 to 2026');
    expect(p).toMatchObject({ kind: 'works', workType: 'video game', yearFrom: 2000, yearTo: 2026 });
    expect(p.genre).toBeUndefined();
  });
  it('understands other range phrasings', () => {
    expect(heuristicPlan('songs between 1995 and 2005')).toMatchObject({ yearFrom: 1995, yearTo: 2005 });
    expect(heuristicPlan('gry od 2000 do 2010')).toMatchObject({ yearFrom: 2000, yearTo: 2010 });
    expect(heuristicPlan('films 2010 – 2019')).toMatchObject({ yearFrom: 2010, yearTo: 2019 });
    expect(heuristicPlan('games since 2015')).toMatchObject({ yearFrom: 2015, yearTo: new Date().getFullYear() });
    expect(heuristicPlan('songs released before 1980')).toMatchObject({ yearFrom: 1950, yearTo: 1979 });
    expect(heuristicPlan('hits from 1985')).toMatchObject({ yearFrom: 1985, yearTo: new Date().getFullYear() });
  });
});

import { extractPerWork } from '../src/services/plan';
describe('songs per work ("one title per game")', () => {
  it('reads the limit and keeps it out of the genre', () => {
    const p = heuristicPlan('Most popular video games 2000-2026. Generate one title per game');
    expect(p).toMatchObject({ kind: 'works', workType: 'video game', yearFrom: 2000, yearTo: 2026, perWork: 1 });
    expect(p.genre).toBeUndefined();
    expect(p.franchise).toBeUndefined();
  });
  it('understands other phrasings', () => {
    expect(extractPerWork('Sci-fi movies, max 2 songs from each film').perWork).toBe(2);
    expect(extractPerWork('RPG games only one track per game').perWork).toBe(1);
    expect(extractPerWork('one song for each movie: Disney classics').perWork).toBe(1);
    expect(extractPerWork('Gry RPG, po jednym utworze z każdej gry').perWork).toBe(1);
    expect(extractPerWork('Horror films, main themes only').perWork).toBe(1);
    expect(heuristicPlan('RPG PC games, 3 tracks per game')).toMatchObject({ genre: 'role-playing', pcOnly: true, perWork: 3 });
  });
  it('does not invent a limit', () => {
    expect(extractPerWork('Top 3 songs of the 80s').perWork).toBeUndefined();
    expect(extractPerWork('80s songs').perWork).toBeUndefined();
    expect(heuristicPlan('Gothic video games series').perWork).toBeUndefined();
  });
});
