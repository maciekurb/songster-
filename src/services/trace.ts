/**
 * Build trace: a structured record of every step, tool, data-source call and decision made while
 * building a category. One Tracer is active per build; source clients report into it.
 */
export type TraceSource =
  | 'rules'
  | 'pageviews'
  | 'listenbrainz'
  | 'imdb-index'
  | 'steam-index'
  | 'wikipedia'
  | 'wikidata'
  | 'musicbrainz'
  | 'mb-index'
  | 'apple-rss'
  | 'lrclib'
  | 'deezer'
  | 'itunes'
  | 'youtube'
  | 'searxng'
  | 'app';

export type TraceKind = 'phase' | 'call' | 'decision' | 'log';
export type TraceStatus = 'ok' | 'error' | 'empty' | 'cached' | 'skipped';

export interface TraceEvent {
  id: number;
  /** ms since build start */
  t: number;
  dur?: number;
  phase: string;
  kind: TraceKind;
  source?: TraceSource;
  name: string;
  input?: unknown;
  output?: unknown;
  status?: TraceStatus;
  note?: string;
}

const MAX_EVENTS = 8000;
const MAX_STR = 1500;
const MAX_ARR = 25;

/** Keep stored payloads small: truncate long strings, long arrays and deep objects. */
export function compact(v: unknown, depth = 0): unknown {
  if (v === null || v === undefined) return v;
  if (typeof v === 'string') return v.length > MAX_STR ? `${v.slice(0, MAX_STR)}… (${v.length} chars)` : v;
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (depth > 4) return '…';
  if (Array.isArray(v)) {
    const out = v.slice(0, MAX_ARR).map((x) => compact(x, depth + 1));
    if (v.length > MAX_ARR) out.push(`… +${v.length - MAX_ARR} more`);
    return out;
  }
  if (typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (typeof x === 'function') continue;
      out[k] = compact(x, depth + 1);
    }
    return out;
  }
  return String(v);
}

export class Tracer {
  readonly events: TraceEvent[] = [];
  readonly started = performance.now();
  readonly startedAt = Date.now();
  phase = 'start';
  private seq = 0;
  dropped = 0;

  private push(e: Omit<TraceEvent, 'id' | 't' | 'phase'> & { phase?: string; t?: number }): TraceEvent | null {
    if (this.events.length >= MAX_EVENTS) {
      this.dropped++;
      return null;
    }
    const ev: TraceEvent = {
      id: ++this.seq,
      t: Math.round(e.t ?? performance.now() - this.started),
      phase: e.phase ?? this.phase,
      kind: e.kind,
      name: e.name,
      source: e.source,
      input: compact(e.input),
      output: compact(e.output),
      status: e.status,
      note: e.note,
      dur: e.dur,
    };
    this.events.push(ev);
    return ev;
  }

  /** Start a new phase (shown as a section in the log). */
  setPhase(phase: string, note?: string) {
    this.phase = phase;
    this.push({ kind: 'phase', name: phase, note, source: 'app' });
  }

  decision(name: string, data: { source?: TraceSource; input?: unknown; output?: unknown; note?: string; status?: TraceStatus } = {}) {
    this.push({ kind: 'decision', name, source: data.source ?? 'app', ...data });
  }

  log(message: string) {
    this.push({ kind: 'log', name: message, source: 'app' });
  }

  /** Record a timed call (data source, tool, model). */
  async call<T>(
    source: TraceSource,
    name: string,
    input: unknown,
    fn: () => Promise<T>,
    opts: { kind?: TraceKind; summarize?: (r: T) => unknown; status?: (r: T) => TraceStatus } = {},
  ): Promise<T> {
    const t0 = performance.now();
    const phase = this.phase;
    try {
      const r = await fn();
      this.push({
        kind: opts.kind ?? 'call',
        source,
        name,
        input,
        output: opts.summarize ? opts.summarize(r) : r,
        status: opts.status ? opts.status(r) : r === null || r === undefined || (Array.isArray(r) && !r.length) ? 'empty' : 'ok',
        dur: Math.round(performance.now() - t0),
        t: t0 - this.started,
        phase,
      });
      return r;
    } catch (e) {
      this.push({
        kind: opts.kind ?? 'call',
        source,
        name,
        input,
        status: 'error',
        note: e instanceof Error ? e.message : String(e),
        dur: Math.round(performance.now() - t0),
        t: t0 - this.started,
        phase,
      });
      throw e;
    }
  }
}

let current: Tracer | null = null;

export function activeTracer(): Tracer | null {
  return current;
}

export function setActiveTracer(t: Tracer | null) {
  current = t;
}

/** Trace a call if a build is running; otherwise just run it. */
export function traced<T>(
  source: TraceSource,
  name: string,
  input: unknown,
  fn: () => Promise<T>,
  opts?: { kind?: TraceKind; summarize?: (r: T) => unknown; status?: (r: T) => TraceStatus },
): Promise<T> {
  return current ? current.call(source, name, input, fn, opts) : fn();
}

/** Per-source totals for the log header. */
export function summarizeTrace(events: TraceEvent[]) {
  const by: Record<string, { calls: number; errors: number; ms: number }> = {};
  for (const e of events) {
    if (e.kind !== 'call') continue;
    const k = e.source ?? 'app';
    const s = (by[k] ??= { calls: 0, errors: 0, ms: 0 });
    s.calls++;
    if (e.status === 'error') s.errors++;
    s.ms += e.dur ?? 0;
  }
  return by;
}
