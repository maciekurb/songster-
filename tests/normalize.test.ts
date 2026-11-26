import { describe, expect, it } from 'vitest';
import { artistMatches, normTitle, titleMatches, trackId, trackKey } from '../src/lib/normalize';

describe('normalize', () => {
  it('strips remaster and version suffixes', () => {
    expect(normTitle('Take On Me - 2015 Remaster')).toBe('take on me');
    expect(normTitle('Bohemian Rhapsody (Remastered 2011)')).toBe('bohemian rhapsody');
    expect(normTitle('Smells Like Teen Spirit')).toBe('smells like teen spirit');
  });
  it('handles Polish characters', () => {
    expect(normTitle('Dziwny jest ten świat')).toBe('dziwny jest ten swiat');
    expect(normTitle('Przeżyj to sam')).toBe('przezyj to sam');
    expect(normTitle('Kocham cię, kochanie moje')).toBe('kocham cie kochanie moje');
    expect(normTitle('Łzy')).toBe('lzy');
  });
  it('dedupes the same song from different sources', () => {
    expect(trackKey('The Police', 'Every Breath You Take')).toBe(trackKey('Police', 'Every Breath You Take (Remastered 2003)'));
    expect(trackId('a-ha', 'Take On Me')).toBe(trackId('A-Ha', 'Take on Me - 2017 Remaster'));
  });
  it('fuzzy matches artists and titles', () => {
    expect(artistMatches('Daryl Hall & John Oates', 'Daryl Hall')).toBe(true);
    expect(artistMatches('Madonna', 'Metallica')).toBe(false);
    expect(titleMatches('Wake Me Up Before You Go-Go', 'Wake Me Up Before You Go Go')).toBe(true);
    expect(titleMatches('One', 'Beat It')).toBe(false);
  });
});

import { albumMatchesWork } from '../src/lib/normalize';
describe('albumMatchesWork', () => {
  it('rejects sequels and accepts the exact work', () => {
    expect(albumMatchesWork('DARK SOULS III Original Soundtrack', 'Dark Souls')).toBe(false);
    expect(albumMatchesWork('DARK SOULS III Original Soundtrack', 'Dark Souls III')).toBe(true);
    expect(albumMatchesWork('Gothic II', 'Gothic')).toBe(false);
    expect(albumMatchesWork('Gothic 3 Original Soundtrack', 'Gothic 3')).toBe(true);
    expect(albumMatchesWork('Gothic (Original Soundtrack)', 'Gothic')).toBe(true);
    expect(albumMatchesWork('Interstellar (Original Motion Picture Soundtrack)', 'Interstellar')).toBe(true);
    expect(albumMatchesWork('Iron Man 3', 'Iron Man')).toBe(false);
    expect(albumMatchesWork('Star Wars', 'Star Wars: Episode IV – A New Hope')).toBe(true);
  });
});

import { albumFitsMedium } from '../src/lib/normalize';
describe('albumFitsMedium', () => {
  it('keeps film and game soundtracks apart', () => {
    expect(albumFitsMedium('Shooter: Music From the Motion Picture', 'video game')).toBe(false);
    expect(albumFitsMedium('The Elder Scrolls V: Skyrim: Original Game Soundtrack', 'video game')).toBe(true);
    expect(albumFitsMedium('Interstellar (Original Motion Picture Soundtrack)', 'film')).toBe(true);
    expect(albumFitsMedium('Halo 3 Original Game Soundtrack', 'film')).toBe(false);
    expect(albumFitsMedium('PlayStation 2 System Music', 'film')).toBe(false);
    expect(albumFitsMedium('Gothic', 'video game')).toBe(true);
    expect(albumFitsMedium('Anything', undefined)).toBe(true);
  });
});

describe('albumMatchesWork: shorter album titles', () => {
  it('accepts subtitles but not sequels', () => {
    expect(albumMatchesWork('Star Wars', 'Star Wars: Episode IV – A New Hope')).toBe(true);
    expect(albumMatchesWork('Grand Theft Auto', 'Grand Theft Auto IV')).toBe(false);
    expect(albumMatchesWork('Half-Life', 'Half-Life 2')).toBe(false);
    expect(albumMatchesWork('Pokémon Original Soundtrack Best Vol.2 1997-2010', 'Pokémon Go')).toBe(false);
  });
});

import { REWORK_RE, yearFitsWork } from '../src/lib/normalize';
describe('soundtrack sanity checks', () => {
  it('treats OST volumes as the same work', () => {
    expect(albumMatchesWork('Minecraft - Volume Alpha', 'Minecraft')).toBe(true);
  });
  it('rejects soundtracks from a very different year', () => {
    expect(yearFitsWork(1986, 2017)).toBe(false); // The Legend of Zelda vs Breath of the Wild
    expect(yearFitsWork(2017, 2000)).toBe(false); // CS:GO music vs Counter-Strike
    expect(yearFitsWork(2005, 2003)).toBe(true); // OST released two years after the game
    expect(yearFitsWork(null, 2003)).toBe(true);
  });
  it('spots reworks and covers', () => {
    for (const t of ['Pokémon Crystal: Re-Engineered Soundtrack', 'Never Fade Away (SAMURAI Cover)', 'Main Theme (Orchestral Arrangement)', 'Live at Wembley']) expect(REWORK_RE.test(t)).toBe(true);
    for (const t of ['The Rebel Path', 'Oliver Twist', 'Delivery', 'Alive']) expect(REWORK_RE.test(t)).toBe(false);
  });
});

import { PARTIAL_ALBUM_RE, REWORK_RE } from '../src/lib/normalize';
describe('soundtrack matching (cases found by the source benchmark)', () => {
  it('does not accept a cover act whose name contains the composer', () => {
    expect(artistMatches('Angeli', 'Vangelis')).toBe(false);
    expect(artistMatches('Vangelis', 'Vangelis')).toBe(true);
    expect(artistMatches("Martin O'Donnell, Michael Salvatori", "Martin O'Donnell")).toBe(true);
    expect(artistMatches('Beyonce', 'Beyoncé')).toBe(true);
  });
  it('rejects expansions and other works that start with the same title', () => {
    expect(albumMatchesWork('The Elder Scrolls V: Skyrim: Dawnguard', 'The Elder Scrolls V: Skyrim')).toBe(false);
    expect(albumMatchesWork('DOOM Eternal (Original Game Soundtrack)', 'Doom')).toBe(false);
    expect(albumMatchesWork('Halo 3: ODST Original Soundtrack', 'Halo 3')).toBe(false);
    expect(albumMatchesWork('The Elder Scrolls V: Skyrim (Original Game Soundtrack)', 'The Elder Scrolls V: Skyrim')).toBe(true);
    expect(albumMatchesWork('Jurassic Park - 20th Anniversary', 'Jurassic Park')).toBe(true);
    expect(albumMatchesWork('Interstellar Suite', 'Interstellar')).toBe(true);
    expect(albumMatchesWork('The Witcher 3: Wild Hunt - Pre-Order EP', 'The Witcher 3: Wild Hunt')).toBe(true);
  });
  it('flags piano collections as reworks and EPs as partial', () => {
    expect(REWORK_RE.test('Hollow Knight Piano Collections')).toBe(true);
    expect(PARTIAL_ALBUM_RE.test('The Witcher 3: Wild Hunt - Pre-Order EP')).toBe(true);
    expect(PARTIAL_ALBUM_RE.test('The Witcher 3: Wild Hunt (Original Game Soundtrack)')).toBe(false);
  });
});

import { VARIOUS_ARTISTS_RE, cleanTrackTitle } from '../src/lib/normalize';
describe('card text cleanup', () => {
  it('drops album references from track titles', () => {
    expect(cleanTrackTitle('God of War (From "God of War" Soundtrack)')).toBe('God of War');
    expect(cleanTrackTitle('BB\'s Theme (From "Death Stranding" Score)')).toBe("BB's Theme");
    expect(cleanTrackTitle('Pull Up A Chair (Main Title)')).toBe('Pull Up A Chair (Main Title)');
    expect(cleanTrackTitle('Theme (From the Original Motion Picture Soundtrack)')).toBe('Theme');
  });
  it('recognises localised "Various Artists"', () => {
    expect(VARIOUS_ARTISTS_RE.test('Różni wykonawcy')).toBe(true);
    expect(VARIOUS_ARTISTS_RE.test('Various Artists')).toBe(true);
    expect(VARIOUS_ARTISTS_RE.test('Vangelis')).toBe(false);
  });
});
