import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '../components/ui';
import { db, getSettings, saveSettings, type Track } from '../db/schema';
import { useGame } from '../store/game';

const ERA_PRESETS: { label: string; from: string; to: string }[] = [
  { label: 'All', from: '', to: '' },
  { label: '80s', from: '1980', to: '1989' },
  { label: '90s', from: '1990', to: '1999' },
  { label: '00s', from: '2000', to: '2009' },
  { label: '10s', from: '2010', to: '2019' },
  { label: "Born '95 (01–14)", from: '2001', to: '2014' },
];

export default function PlaySetup() {
  const nav = useNavigate();
  const start = useGame((s) => s.start);
  const categories = useLiveQuery(() => db.categories.orderBy('createdAt').reverse().toArray(), []);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [clip, setClip] = useState(20);
  const [randomStart, setRandomStart] = useState(true);
  const [yearFrom, setYearFrom] = useState('');
  const [yearTo, setYearTo] = useState('');

  useEffect(() => {
    getSettings().then((s) => {
      setClip(s.clipLength);
      setRandomStart(s.randomStart);
    });
  }, []);
  useEffect(() => {
    if (categories?.length && selected.size === 0) setSelected(new Set([categories[0].id]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categories]);

  const trackIds = useMemo(() => {
    const ids = new Set<string>();
    categories?.filter((c) => selected.has(c.id)).forEach((c) => c.trackIds.forEach((id) => ids.add(id)));
    return [...ids];
  }, [categories, selected]);

  const selectedTracks = useLiveQuery(
    async () => (trackIds.length ? (await db.tracks.bulkGet(trackIds)).filter((t): t is Track => !!t) : []),
    [trackIds],
  );

  const playablePool = useMemo(() => {
    const yf = Number(yearFrom) || 0;
    const yt = Number(yearTo) || 9999;
    const hasYearFilter = !!(yearFrom.trim() || yearTo.trim());
    return (selectedTracks ?? []).filter(
      (t) =>
        (t.previewUrl || t.deezerId || t.youtubeId) &&
        (!hasYearFilter || (t.year !== null && t.year >= yf && t.year <= yt)),
    );
  }, [selectedTracks, yearFrom, yearTo]);

  const go = async () => {
    if (!playablePool.length) {
      alert('No playable songs match the selected categories and year filter.');
      return;
    }
    await saveSettings({ clipLength: clip, randomStart });
    start(playablePool, { clipLength: clip, randomStart });
    nav('/play/game');
  };

  return (
    <Page title="Play">
      {categories && categories.length === 0 && (
        <div className="card-panel p-5 text-center">
          <p className="text-zinc-300">No categories yet.</p>
          <Link to="/categories" className="btn-primary mt-4">
            Pick or create one
          </Link>
        </div>
      )}
      {!!categories?.length && (
        <>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Categories (mix any)</h2>
            <div className="flex gap-2 text-xs">
              <button type="button" className="text-neon-cyan" onClick={() => setSelected(new Set(categories.map((c) => c.id)))}>
                All
              </button>
              <span className="text-zinc-600">·</span>
              <button type="button" className="text-zinc-400" onClick={() => setSelected(new Set())}>
                Clear
              </button>
            </div>
          </div>
          <div className="flex flex-col gap-2">
            {categories.map((c) => (
              <label key={c.id} className="card-panel flex items-center gap-3 p-3">
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-[#ff2e88]"
                  checked={selected.has(c.id)}
                  onChange={(e) => {
                    const s = new Set(selected);
                    if (e.target.checked) s.add(c.id);
                    else s.delete(c.id);
                    setSelected(s);
                  }}
                />
                <span className="flex-1 font-medium">{c.name}</span>
                <span className="text-sm text-zinc-500">{c.trackIds.length}</span>
              </label>
            ))}
          </div>

          <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wider text-zinc-400">Options</h2>
          <div className="card-panel flex flex-col gap-4 p-4">
            <label className="flex flex-col gap-2">
              <span className="flex justify-between text-sm">
                <span>Clip length</span>
                <span className="text-zinc-400">{clip} s</span>
              </span>
              <input type="range" min={5} max={30} step={5} value={clip} onChange={(e) => setClip(Number(e.target.value))} className="accent-[#22d3ee]" />
            </label>
            <label className="flex items-center justify-between text-sm">
              <span>Random start point</span>
              <input type="checkbox" className="h-5 w-5 accent-[#22d3ee]" checked={randomStart} onChange={(e) => setRandomStart(e.target.checked)} />
            </label>
            <div className="flex flex-col gap-2 text-sm">
              <div className="flex items-center gap-2">
                <span className="flex-1">Years</span>
                <input className="input w-24" inputMode="numeric" placeholder="from" value={yearFrom} onChange={(e) => setYearFrom(e.target.value)} />
                <span>–</span>
                <input className="input w-24" inputMode="numeric" placeholder="to" value={yearTo} onChange={(e) => setYearTo(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ERA_PRESETS.map((era) => {
                  const active = yearFrom === era.from && yearTo === era.to;
                  return (
                    <button
                      key={era.label}
                      type="button"
                      onClick={() => {
                        setYearFrom(era.from);
                        setYearTo(era.to);
                      }}
                      className={`rounded-full border px-2.5 py-0.5 text-xs ${active ? 'border-neon-cyan bg-neon-cyan/15 text-neon-cyan' : 'border-line text-zinc-400'}`}
                    >
                      {era.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <button className="btn-primary mt-6 w-full text-lg" disabled={playablePool.length === 0} onClick={go}>
            Start · {playablePool.length} playable songs
          </button>
        </>
      )}
    </Page>
  );
}
