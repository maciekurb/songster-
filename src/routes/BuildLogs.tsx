import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ChevronDown, ChevronRight, Download, Search, StopCircle, XCircle } from 'lucide-react';
import { Page } from '../components/ui';
import { db, type BuildLog } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { summarizeTrace, type TraceEvent, type TraceKind, type TraceSource } from '../services/trace';

const SOURCE_STYLE: Record<string, { label: string; color: string; what: string }> = {
  rules: { label: 'Rules', color: '#94a3b8', what: 'Prompt parsing in the app' },
  pageviews: { label: 'Pageviews', color: '#d1d5db', what: 'Wikipedia pageviews (Wikimedia REST)' },
  listenbrainz: { label: 'ListenBrainz', color: '#eb743b', what: 'ListenBrainz popularity API' },
  'imdb-index': { label: 'IMDb index', color: '#f5c518', what: 'Offline IMDb votes index' },
  'steam-index': { label: 'Steam index', color: '#66c0f4', what: 'Offline Steam / SteamSpy index' },
  wikipedia: { label: 'Wikipedia', color: '#e5e7eb', what: 'Wikipedia API' },
  wikidata: { label: 'Wikidata', color: '#22d3ee', what: 'Wikidata API / SPARQL' },
  musicbrainz: { label: 'MusicBrainz', color: '#fb923c', what: 'Live MusicBrainz API' },
  'mb-index': { label: 'MB index', color: '#facc15', what: 'Offline MusicBrainz index' },
  'apple-rss': { label: 'Apple RSS', color: '#f43f5e', what: 'Apple Top Charts RSS' },
  lrclib: { label: 'LRCLIB', color: '#34d399', what: 'LRCLIB lyrics API' },
  deezer: { label: 'Deezer', color: '#ff2e88', what: 'Deezer API' },
  itunes: { label: 'iTunes', color: '#f472b6', what: 'iTunes Search API' },
  youtube: { label: 'YouTube', color: '#ef4444', what: 'YouTube Data API' },
  searxng: { label: 'SearXNG', color: '#60a5fa', what: 'Web search' },
  app: { label: 'App', color: '#64748b', what: 'App logic / decisions' },
};

const KIND_LABEL: Record<TraceKind, string> = { phase: 'Phase', call: 'Data call', decision: 'Decision', log: 'Log line' };

function fmtMs(ms: number) {
  return ms >= 60000
    ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`
    : ms >= 1000
      ? `${(ms / 1000).toFixed(1)}s`
      : `${ms}ms`;
}

function SourceBadge({ source }: { source?: TraceSource }) {
  const s = SOURCE_STYLE[source ?? 'app'] ?? SOURCE_STYLE.app;
  return (
    <span className="inline-block shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-bold text-black" style={{ background: s.color }} title={s.what}>
      {s.label}
    </span>
  );
}

/** List of builds: all, or one category's. */
export function BuildLogList() {
  const [params] = useSearchParams();
  const { t } = useI18n();
  const categoryId = params.get('category');
  const logs = useLiveQuery(async () => {
    const all = await db.buildLogs.orderBy('createdAt').reverse().toArray();
    return all.filter((l) => !categoryId || l.categoryId === categoryId);
  }, [categoryId]);

  return (
    <Page title={categoryId ? t('logs.titleCat') : t('logs.title')} back={categoryId ? `/categories/${categoryId}` : '/settings'} wide>
      {logs?.length === 0 && <div className="card-panel p-6 text-center text-sm text-zinc-400">{t('logs.empty')}</div>}
      <ul className="flex flex-col gap-2">
        {logs?.map((l) => (
          <li key={l.id}>
            <Link to={`/logs/${l.id}`} className="card-panel flex items-center gap-3 p-3.5 transition hover:border-white/[0.16] hover:bg-white/[0.04]">
              {l.outcome === 'ok' ? (
                <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-400" />
              ) : l.outcome === 'cancelled' ? (
                <StopCircle className="h-5 w-5 shrink-0 text-zinc-400" />
              ) : (
                <XCircle className="h-5 w-5 shrink-0 text-neon-orange" />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-display text-sm font-bold text-white">{l.categoryName || l.prompt}</span>
                <span className="block truncate text-xs text-zinc-500">
                  {new Date(l.createdAt).toLocaleString()} · {fmtMs(l.durationMs)} · {l.events.length} steps
                  {l.stats ? ` · ${l.stats.songs} songs` : ''}
                  {l.options.source === 'playlists' ? ' · playlists' : ''}
                  {l.error ? ` · ${l.error}` : ''}
                </span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-zinc-500" />
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}

/** One build: every phase, data-source call, and decision with its input and output. */
export function BuildLogView() {
  const { id = '' } = useParams();
  const { t } = useI18n();
  const log = useLiveQuery(() => db.buildLogs.get(Number(id)), [id]);
  const [sources, setSources] = useState<Set<string>>(new Set());
  const [kinds, setKinds] = useState<Set<TraceKind>>(new Set(['call', 'decision', 'log']));
  const [query, setQuery] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);

  const totals = useMemo(() => (log ? summarizeTrace(log.events) : {}), [log]);
  const phases = useMemo(() => {
    if (!log) return [];
    const q = query.toLowerCase();
    const out: { name: string; note?: string; t: number; events: TraceEvent[] }[] = [];
    for (const e of log.events) {
      if (e.kind === 'phase') {
        out.push({ name: e.name, note: e.note, t: e.t, events: [] });
        continue;
      }
      if (!out.length || out[out.length - 1].name !== e.phase) out.push({ name: e.phase, t: e.t, events: [] });
      if (!kinds.has(e.kind)) continue;
      if (sources.size && !sources.has(e.source ?? 'app')) continue;
      if (errorsOnly && e.status !== 'error') continue;
      if (q && !`${e.name} ${JSON.stringify(e.input ?? '')} ${JSON.stringify(e.output ?? '')} ${e.note ?? ''}`.toLowerCase().includes(q)) continue;
      out[out.length - 1].events.push(e);
    }
    return out;
  }, [log, sources, kinds, query, errorsOnly]);

  if (log === undefined) return <Page title={t('logs.detailTitle')} back="/logs">{null}</Page>;
  if (!log) return <Page title={t('logs.detailTitle')} back="/logs">{t('logs.notFound')}</Page>;

  const exportJson = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(log, null, 1)], { type: 'application/json' }));
    a.download = `songster-build-${log.id}-${(log.categoryName || 'category').replace(/\W+/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const toggle = <T,>(set: Set<T>, v: T, apply: (s: Set<T>) => void) => {
    const s = new Set(set);
    if (s.has(v)) s.delete(v);
    else s.add(v);
    apply(s);
  };
  const shown = phases.reduce((n, p) => n + p.events.length, 0);
  const filtering = !!query || sources.size > 0 || errorsOnly || kinds.size < 3;

  return (
    <Page
      title={t('logs.detailTitle')}
      back={log.categoryId ? `/logs?category=${log.categoryId}` : '/logs'}
      wide
      actions={
        <button type="button" className="btn-ghost h-9 gap-1.5 rounded-xl px-3 py-0 text-xs text-neon-cyan" onClick={exportJson}>
          <Download className="h-3.5 w-3.5" />
          {t('logs.exportJson')}
        </button>
      }
    >
      <LogHeader log={log} openDeckLabel={t('logs.openDeck')} />

      <h2 className="mb-2 mt-5 font-display text-xs font-bold uppercase tracking-wider text-zinc-400">
        {t('logs.sourcesHeader')}
      </h2>
      <div className="flex flex-wrap gap-2">
        {Object.entries(totals)
          .sort((a, b) => b[1].calls - a[1].calls)
          .map(([src, stats]) => (
            <button
              key={src}
              type="button"
              onClick={() => toggle(sources, src, setSources)}
              className={`card-panel flex items-center gap-2 px-2.5 py-1.5 text-xs transition cursor-pointer ${
                sources.has(src) ? 'ring-2 ring-neon-cyan' : 'hover:border-white/[0.16]'
              }`}
              title={SOURCE_STYLE[src]?.what}
            >
              <SourceBadge source={src as TraceSource} />
              <span>
                {stats.calls} calls · {fmtMs(stats.ms)}
                {stats.errors ? <span className="text-neon-orange"> · {stats.errors} errors</span> : null}
              </span>
            </button>
          ))}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        {(['call', 'decision', 'log'] as TraceKind[]).map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => toggle(kinds, k, setKinds)}
            className={`rounded-full border px-2.5 py-1 font-medium cursor-pointer ${
              kinds.has(k) ? 'border-neon-cyan bg-neon-cyan/15 text-neon-cyan' : 'border-white/[0.1] text-zinc-400 opacity-70'
            }`}
          >
            {KIND_LABEL[k]}
          </button>
        ))}
        <label className="ml-1 flex items-center gap-1.5 text-zinc-300 cursor-pointer">
          <input type="checkbox" className="accent-[#fb923c]" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} />
          {t('logs.errorsOnly')}
        </label>
      </div>

      <div className="relative mt-3">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
        <input
          className="input pl-10 text-sm"
          placeholder={t('logs.searchPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <p className="mt-2 text-xs text-zinc-500">
        {t('logs.stepsShown', { shown, total: log.events.filter((e) => e.kind !== 'phase').length })}
        {log.droppedEvents ? ` · ${log.droppedEvents} dropped` : ''}
      </p>

      <div className="mt-3 flex flex-col gap-2 pb-10">
        {phases.map(
          (p, i) =>
            (filtering ? p.events.length > 0 : true) && (
              <details key={`${i}-${filtering}`} className="card-panel overflow-hidden" open={filtering ? true : i < 3 && p.events.length < 40}>
                <summary className="cursor-pointer select-none p-3.5 hover:bg-white/[0.03]">
                  <span className="font-display font-bold text-white">{p.name}</span>
                  <span className="ml-2 text-xs text-zinc-500">
                    +{fmtMs(p.t)} · {p.events.length} steps
                  </span>
                  {p.note && <span className="mt-0.5 block text-xs text-zinc-400">{p.note}</span>}
                </summary>
                <ul className="flex flex-col border-t border-white/[0.07]">
                  {p.events.map((e) => (
                    <EventRow key={e.id} e={e} />
                  ))}
                </ul>
              </details>
            ),
        )}
      </div>
    </Page>
  );
}

function LogHeader({ log, openDeckLabel }: { log: BuildLog; openDeckLabel: string }) {
  return (
    <div className="card-panel flex flex-col gap-1.5 p-4 text-sm">
      <div className="font-display text-base font-bold text-white">{log.categoryName || log.prompt}</div>
      <div className="text-zinc-400">
        Prompt: <span className="text-zinc-200">“{log.prompt}”</span>
      </div>
      <div className="text-zinc-400">
        {new Date(log.createdAt).toLocaleString()} · {fmtMs(log.durationMs)} ·{' '}
        <span className={log.outcome === 'ok' ? 'text-emerald-400' : 'text-neon-orange'}>{log.outcome}</span>
        {log.error ? ` (${log.error})` : ''}
      </div>
      <div className="text-zinc-400">
        {log.options.target == null ? 'All songs' : `Target ${log.options.target} songs`}
        {log.options.source ? ` · ${log.options.source}` : ''}
        {log.stats ? ` · ${log.stats.candidates} candidates → ${log.stats.songs} songs` : ''}
      </div>
      {log.categoryId && (
        <Link to={`/categories/${log.categoryId}`} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-neon-cyan hover:underline">
          {openDeckLabel} →
        </Link>
      )}
    </div>
  );
}

function EventRow({ e }: { e: TraceEvent }) {
  const [open, setOpen] = useState(false);
  const hasDetail = e.input !== undefined || e.output !== undefined || e.note;
  const statusColor =
    e.status === 'error'
      ? 'text-neon-orange'
      : e.status === 'skipped'
        ? 'text-zinc-500'
        : e.status === 'empty'
          ? 'text-yellow-500'
          : 'text-emerald-400';
  return (
    <li className="border-b border-white/[0.05] last:border-0">
      <button
        type="button"
        className="flex w-full items-start gap-2 px-3.5 py-2 text-left text-xs hover:bg-white/[0.04] cursor-pointer"
        onClick={() => hasDetail && setOpen((o) => !o)}
      >
        <span className="w-12 shrink-0 tabular-nums text-zinc-600">+{fmtMs(e.t)}</span>
        <SourceBadge source={e.source} />
        <span className={`min-w-0 flex-1 ${e.kind === 'log' ? 'text-zinc-400' : 'text-zinc-200'}`}>
          {e.kind === 'decision' ? '◆ ' : ''}
          {e.name}
          {e.note && !open && <span className="ml-1 text-neon-orange">– {e.note}</span>}
        </span>
        {e.status && <span className={`shrink-0 ${statusColor}`}>{e.status}</span>}
        {e.dur !== undefined && <span className="w-12 shrink-0 text-right tabular-nums text-zinc-500">{fmtMs(e.dur)}</span>}
        {hasDetail && (open ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-zinc-500" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-zinc-500" />)}
      </button>
      {open && (
        <div className="flex flex-col gap-2 px-3.5 pb-3 text-[11px]">
          <div className="text-zinc-500">
            {KIND_LABEL[e.kind]} · {SOURCE_STYLE[e.source ?? 'app']?.what}
          </div>
          {e.input !== undefined && <Json label="Input" value={e.input} />}
          {e.output !== undefined && <Json label="Output" value={e.output} />}
          {e.note && <div className="text-neon-orange">Note: {e.note}</div>}
        </div>
      )}
    </li>
  );
}

function Json({ label, value }: { label: string; value: unknown }) {
  return (
    <div>
      <div className="mb-0.5 font-semibold text-zinc-400">{label}</div>
      <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-black/50 p-2.5 text-zinc-200">
        {typeof value === 'string' ? value : JSON.stringify(value, null, 2)}
      </pre>
    </div>
  );
}
