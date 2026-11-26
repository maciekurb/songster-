import { afterEach, describe, expect, it } from 'vitest';
import { Tracer, compact, setActiveTracer, summarizeTrace, traced } from '../src/services/trace';

afterEach(() => setActiveTracer(null));

describe('build trace', () => {
  it('trims long strings, long arrays and deep objects', () => {
    expect((compact('x'.repeat(5000)) as string).length).toBeLessThan(1600);
    expect((compact(Array.from({ length: 100 }, (_, i) => i)) as unknown[]).length).toBe(26);
    expect(compact({ a: { b: { c: { d: { e: { f: 1 } } } } } })).toEqual({ a: { b: { c: { d: { e: '…' } } } } });
  });

  it('records calls with input, output summary, phase, duration and status', async () => {
    const t = new Tracer();
    setActiveTracer(t);
    t.setPhase('validate');
    const r = await traced('deezer', '/search', { q: 'Take On Me' }, async () => ({ data: [1, 2, 3] }), { summarize: (x) => ({ count: x.data.length }) });
    expect(r).toEqual({ data: [1, 2, 3] });
    const call = t.events.find((e) => e.kind === 'call')!;
    expect(call).toMatchObject({ source: 'deezer', name: '/search', phase: 'validate', input: { q: 'Take On Me' }, output: { count: 3 }, status: 'ok' });
    expect(call.dur).toBeGreaterThanOrEqual(0);
  });

  it('records errors and rethrows', async () => {
    const t = new Tracer();
    setActiveTracer(t);
    await expect(traced('musicbrainz', 'GET /recording', {}, async () => Promise.reject(new Error('busy')))).rejects.toThrow('busy');
    expect(t.events[0]).toMatchObject({ status: 'error', note: 'busy' });
  });

  it('marks empty results and does nothing without an active build', async () => {
    const t = new Tracer();
    setActiveTracer(t);
    await traced('wikidata', 'find', {}, async () => null);
    expect(t.events[0].status).toBe('empty');
    setActiveTracer(null);
    expect(await traced('wikidata', 'find', {}, async () => 7)).toBe(7);
    expect(t.events).toHaveLength(1);
  });

  it('totals calls, errors and time per source', () => {
    const t = new Tracer();
    t.decision('d');
    t.events.push({ id: 90, t: 0, phase: 'x', kind: 'call', source: 'deezer', name: 'a', dur: 10, status: 'ok' });
    t.events.push({ id: 91, t: 0, phase: 'x', kind: 'call', source: 'deezer', name: 'b', dur: 5, status: 'error' });
    t.events.push({ id: 92, t: 0, phase: 'x', kind: 'call', source: 'wikidata', name: 'find_works', dur: 3 });
    expect(summarizeTrace(t.events)).toEqual({ deezer: { calls: 2, errors: 1, ms: 15 }, wikidata: { calls: 1, errors: 0, ms: 3 } });
  });

  it('stops recording at the limit and counts what it dropped', () => {
    const t = new Tracer();
    for (let i = 0; i < 8010; i++) t.log(`line ${i}`);
    expect(t.events).toHaveLength(8000);
    expect(t.dropped).toBe(10);
  });
});
