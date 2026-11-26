import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Page } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db, getSettings, type Track } from '../db/schema';
import { decadeColor } from '../lib/year';
import { audio } from '../services/audio';
import { exportCategoryJson } from '../services/share';
import { parseYouTubeId, youtubeSearchUrl } from '../sources/youtube';
import { useGame } from '../store/game';

export default function CategoryDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const start = useGame((s) => s.start);
  const cat = useLiveQuery(() => db.categories.get(id), [id]);
  const tracks = useLiveQuery(async () => (cat ? (await db.tracks.bulkGet(cat.trackIds)).filter((t): t is Track => !!t) : []), [cat]);
  const [editing, setEditing] = useState<string | null>(null);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<'list' | 'year'>('list');
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<'audio' | 'youtube' | 'none'>('none');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const ytHost = useRef<HTMLDivElement>(null);
  const playerState = useRef({ playing: false, ready: false, mode: 'none' as 'audio' | 'youtube' | 'none' });
  // Small YouTube player for previewing tracks that only have a YouTube link.
  useEffect(() => {
    audio.attachYouTubeHost(ytHost.current);
    const unsub = audio.subscribe((st) => {
      playerState.current = { playing: st.playing, ready: st.ready, mode: st.mode };
      setPreviewPlaying(st.playing);
      setPreviewMode(st.mode);
      setPreviewError(st.error ?? null);
    });
    return () => {
      unsub();
      audio.stop();
      audio.attachYouTubeHost(null);
    };
  }, [cat?.id]);

  if (cat === undefined) return <Page title="…">{null}</Page>;
  if (cat === null || !cat) return <Page title="Not found">This category no longer exists.</Page>;

  const shown = (tracks ?? [])
    .filter((t) => !filter || `${t.artist} ${t.title} ${t.work ?? ''} ${t.year}`.toLowerCase().includes(filter.toLowerCase()))
    .sort((a, b) => (sort === 'year' ? (a.year ?? 0) - (b.year ?? 0) : 0));
  const uncertain = tracks?.filter((t) => t.yearUncertain || !t.year).length ?? 0;
  const builtin = BUILTIN_CATEGORIES.find((b) => b.id === cat.id);

  const play = async () => {
    const s = await getSettings();
    start(tracks ?? [], { clipLength: s.clipLength, randomStart: s.randomStart });
    nav('/play/game');
  };
  const remove = async (tid: string) => {
    await db.categories.update(cat.id, { trackIds: cat.trackIds.filter((x) => x !== tid) });
  };
  const exportJson = async () => {
    const blob = await exportCategoryJson(cat);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${cat.name.replace(/\W+/g, '-')}.songster.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const deleteCategory = async () => {
    if (!confirm(`Delete “${cat.name}”?`)) return;
    await db.categories.delete(cat.id);
    nav('/categories', { replace: true });
  };
  const preview = async (t: Track) => {
    if (previewing === t.id) {
      const st = playerState.current;
      if (st.playing) {
        audio.stop();
        setPreviewing(null);
      } else if (st.ready) audio.play(); // second tap: plays inside the tap, as YouTube requires
      return;
    }
    setPreviewing(t.id);
    await audio.prepare(t, { clipLength: 15, randomStart: false });
    // YouTube only starts from a direct tap; the network step above used up this one.
    if (playerState.current.mode === 'youtube') return;
    audio.play();
  };

  return (
    <Page title={cat.name} back="/categories">
      <div className="mb-4 flex gap-2">
        <button className="btn-primary flex-1" onClick={play} disabled={!tracks?.length}>
          ▶ Play
        </button>
        <Link to={`/print?cat=${cat.id}`} className="btn-ghost flex-1">
          🖨 Print
        </Link>
      </div>
      <p className="mb-3 text-sm text-zinc-400">
        {tracks?.length ?? 0} songs
        {cat.stats ? ` · ${cat.stats.verified} kept of ${cat.stats.suggested} candidates` : ''}
        {uncertain ? ` · ${uncertain} with uncertain year` : ''}
      </p>
      <div className="mb-3 flex gap-2">
        <input className="input flex-1" placeholder="Filter…" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <select className="input w-28" value={sort} onChange={(e) => setSort(e.target.value as 'list' | 'year')}>
          <option value="list">Default</option>
          <option value="year">By year</option>
        </select>
      </div>

      {previewing && previewError && <p className="mb-2 text-sm text-neon-orange">{previewError}</p>}
      {previewing && !previewError && previewMode === 'youtube' && !previewPlaying && (
        <p className="mb-2 text-sm text-neon-cyan">YouTube video ready. Tap the track's button again to play.</p>
      )}
      {/* Never display:none: YouTube won't initialise in a hidden box. Parked off-screen when unused. */}
      <div
        className="fixed z-30 h-[200px] w-[200px] overflow-hidden rounded-xl shadow-2xl ring-1 ring-line"
        style={previewing && previewMode === 'youtube' ? { right: 16, bottom: 16 } : { left: -10000, top: 0 }}
      >
        <div ref={ytHost} className="absolute inset-0" />
      </div>
      <ul className="flex flex-col gap-2">
        {shown.map((t) => (
          <li key={t.id} className="card-panel p-3">
            <div className="flex items-center gap-3">
              <button className="flex h-11 w-14 shrink-0 items-center justify-center rounded-lg text-sm font-black text-black" style={{ background: decadeColor(t.year) }} onClick={() => preview(t)} title="Preview">
                {previewing === t.id ? '■' : (t.year ?? '?')}
              </button>
              <button className="min-w-0 flex-1 text-left" onClick={() => setEditing(editing === t.id ? null : t.id)}>
                <span className="block truncate font-semibold">{t.title}</span>
                <span className="block truncate text-sm text-zinc-400">
                  {t.artist}
                  {t.work ? (
                    <>
                      {' · '}
                      <span className="underline decoration-zinc-500 underline-offset-2">{t.work}</span>
                    </>
                  ) : null}
                </span>
              </button>
              {(t.yearUncertain || !t.year) && <span title="Year uncertain" className="text-neon-orange">⚠</span>}
              {!t.previewUrl && !t.deezerId && !t.youtubeId && <span title="No audio" className="text-zinc-500">🔇</span>}
            </div>
            {editing === t.id && <TrackEditor track={t} onRemove={() => remove(t.id)} />}
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-col gap-2">
        {builtin ? (
          <Link to={`/categories/new?builtin=${builtin.id}`} className="btn-ghost">
            ↻ Rebuild
          </Link>
        ) : (
          cat.query && !cat.query.startsWith('deezer:') && (
            <Link to={`/categories/new?prompt=${encodeURIComponent(cat.query)}`} className="btn-ghost">
              ↻ Build again from “{cat.query}”
            </Link>
          )
        )}
        <Link to={`/logs?category=${cat.id}`} className="btn-ghost">
          🔎 Build logs (every step, source, input and output)
        </Link>
        <button className="btn-ghost" onClick={exportJson}>
          ⤓ Export / share (.json)
        </button>
        <button className="btn-ghost text-neon-orange" onClick={deleteCategory}>
          Delete category
        </button>
      </div>
    </Page>
  );
}

function TrackEditor({ track, onRemove }: { track: Track; onRemove: () => void }) {
  const [artist, setArtist] = useState(track.artist);
  const [title, setTitle] = useState(track.title);
  const [work, setWork] = useState(track.work ?? '');
  const [year, setYear] = useState(track.year ? String(track.year) : '');
  const [yt, setYt] = useState(track.youtubeId ?? '');
  const ytId = yt ? parseYouTubeId(yt) : null;

  const save = async () => {
    const y = Number(year);
    await db.tracks.update(track.id, {
      artist: artist.trim(),
      title: title.trim(),
      work: work.trim() || undefined,
      ...(y && y !== track.year ? { year: y, yearSource: 'manual' as const, yearUncertain: false } : {}),
      youtubeId: ytId ?? undefined,
    });
  };

  return (
    <div className="mt-3 flex flex-col gap-2 border-t border-line pt-3 text-sm">
      <div className="flex gap-2">
        <input className="input flex-1" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" />
        <input className="input w-24" value={year} inputMode="numeric" onChange={(e) => setYear(e.target.value)} placeholder="Year" />
      </div>
      <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" />
      <input className="input" value={work} onChange={(e) => setWork(e.target.value)} placeholder="Game / movie / TV series (optional, underlined on card)" />
      <div className="flex gap-2">
        <input className="input flex-1" value={yt} onChange={(e) => setYt(e.target.value)} placeholder="YouTube link (fallback audio)" />
        <a className="btn-ghost px-3 py-2" href={youtubeSearchUrl(track.artist, track.title)} target="_blank" rel="noreferrer">
          Find
        </a>
      </div>
      {yt && !ytId && <span className="text-xs text-neon-orange">Not a valid YouTube link</span>}
      <p className="text-xs text-zinc-500">
        Year source: {track.yearSource ?? 'unknown'}
        {track.yearUncertain ? ' (uncertain)' : ''} · audio: {track.previewSource ?? (track.youtubeId ? 'youtube' : 'none')}
      </p>
      <div className="flex gap-2">
        <button className="btn-primary flex-1 py-2" onClick={save}>
          Save
        </button>
        <button className="btn-ghost py-2 text-neon-orange" onClick={onRemove}>
          Remove
        </button>
      </div>
    </div>
  );
}
