import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Track } from '../src/db/schema';
import { generateCardsPdf } from '../src/services/pdf';

// Node: resolve the ?url font imports to files on disk.
const loadFont = async (url: string) => readFileSync(new URL(`..${url.replace(/^.*?\/node_modules/, '/node_modules')}`, import.meta.url)).toString('base64');

const TRACKS: Track[] = [
  { id: 'a1', artist: 'Eagles', title: 'Hotel California', year: 1976, yearSource: 'musicbrainz', deezerId: 1 },
  { id: 'a2', artist: 'Nirvana', title: 'Smells Like Teen Spirit', year: 1991, yearSource: 'musicbrainz', deezerId: 2 },
  { id: 'a3', artist: 'Lady Pank', title: 'Mniej niż zero', year: 1983, yearSource: 'wikidata' },
  { id: 'a4', artist: 'Hans Zimmer', title: 'Cornfield Chase', year: 2014, yearSource: 'work', work: 'Interstellar' },
  { id: 'a5', artist: 'Earth, Wind & Fire', title: 'September', year: 1978, yearSource: 'wikidata' },
  { id: 'a6', artist: 'Daryl Hall & John Oates', title: "I Can't Go for That (No Can Do)", year: 1981, yearSource: 'chart', yearUncertain: true },
  { id: 'a7', artist: 'Kult', title: 'Arahja', year: 1987, yearSource: 'musicbrainz' },
  { id: 'a8', artist: 'Dua Lipa', title: 'Levitating', year: 2020, yearSource: 'musicbrainz' },
  { id: 'a9', artist: 'Jeremy Soule', title: 'Dragonborn', year: 2011, yearSource: 'work', work: 'The Elder Scrolls V: Skyrim' },
  { id: 'b1', artist: 'Elvis Presley', title: 'Jailhouse Rock', year: 1957, yearSource: 'wikidata' },
  { id: 'b2', artist: 'ABBA', title: 'Dancing Queen', year: 1976, yearSource: 'wikidata' },
  { id: 'b3', artist: 'Dawid Podsiadło', title: 'Małomiasteczkowy', year: 2018, yearSource: 'musicbrainz' },
  { id: 'b4', artist: 'Queen', title: 'Bohemian Rhapsody', year: 1975, yearSource: 'wikidata' },
];

describe('cards PDF', () => {
  it('builds front and back pages for each sheet', async () => {
    const blob = await generateCardsPdf(TRACKS, { paper: 'a4', cropMarks: true, baseUrl: 'https://songster.example/', loadFont });
    const buf = Buffer.from(await blob.arrayBuffer());
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    // 13 cards = 2 sheets = 4 pages (front, back, front, back).
    expect((buf.toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(4);
    mkdirSync(new URL('../test-output', import.meta.url), { recursive: true });
    writeFileSync(new URL('../test-output/cards.pdf', import.meta.url), buf);
  });
});
