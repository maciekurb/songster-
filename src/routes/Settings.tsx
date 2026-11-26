import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Page, formatBytes } from '../components/ui';
import { db, getSettings, saveSettings, type Settings as S } from '../db/schema';
import { mbIndex, type MbIndexManifest } from '../sources/mbLocal';

export default function Settings() {
  const [s, setS] = useState<S | null>(null);
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [index, setIndex] = useState<MbIndexManifest | null | undefined>(undefined);

  const refresh = async () => {
    const [cur, est] = await Promise.all([
      getSettings(),
      navigator.storage?.estimate?.().catch(() => null) ?? Promise.resolve(null),
    ]);
    setS(cur);
    setStorage(est ? { usage: est.usage ?? 0, quota: est.quota ?? 0 } : null);
  };

  useEffect(() => {
    refresh();
    mbIndex().then(setIndex);
  }, []);

  const update = async (patch: Partial<S>) => {
    await saveSettings(patch);
    setS(await getSettings());
  };

  if (!s) return <Page title="Settings">{null}</Page>;

  return (
    <Page title="Settings">
      <section className="card-panel flex flex-col gap-4 p-4">
        <h2 className="font-bold">Search &amp; audio sources</h2>
        <label className="flex flex-col gap-1 text-sm">
          Wikipedia language for extra pages
          <select className="input" value={s.wikiLang} onChange={(e) => update({ wikiLang: e.target.value })}>
            {['en', 'pl', 'de', 'fr', 'es', 'it', 'sv', 'cs', 'uk'].map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          SearXNG instance URL (optional web search)
          <input className="input" placeholder="https://searx.example.org" value={s.searxngUrl} onChange={(e) => setS({ ...s, searxngUrl: e.target.value })} onBlur={() => update({ searxngUrl: s.searxngUrl.trim() })} />
          <span className="text-xs text-zinc-500">The instance must allow JSON output and CORS. Wikipedia and Wikidata are always used.</span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          YouTube Data API key (optional)
          <input className="input" type="password" autoComplete="off" placeholder="AIza…" value={s.youtubeApiKey} onChange={(e) => setS({ ...s, youtubeApiKey: e.target.value })} onBlur={() => update({ youtubeApiKey: s.youtubeApiKey.trim() })} />
          <span className="text-xs text-zinc-500">
            Finds YouTube audio for soundtrack tracks that aren't on Deezer or iTunes (up to 40 searches per category; the free quota allows ~100 a day). Stored only on this device.
          </span>
        </label>
      </section>

      <section className="card-panel mt-4 flex flex-col gap-2 p-4 text-sm">
        <h2 className="font-bold">Offline MusicBrainz index</h2>
        {index === undefined ? (
          <p className="text-zinc-400">Checking…</p>
        ) : index ? (
          <p className="text-zinc-300">
            ✅ Built {index.built}: {index.songs.toLocaleString()} songs with original years, {index.soundtracks.toLocaleString()} soundtrack albums, {index.composers.toLocaleString()} composers. Used before the live
            MusicBrainz API (instant playlist year verification, no rate limits, works offline).
          </p>
        ) : (
          <p className="text-zinc-400">
            Not installed. Build it with <code>python -I scripts/build-mb-index.py</code>; the app uses live MusicBrainz meanwhile.
          </p>
        )}
      </section>

      <Link to="/logs" className="card-panel mt-4 flex items-center justify-between p-4 text-sm">
        <span>
          <span className="block font-bold">Build logs</span>
          <span className="block text-xs text-zinc-500">Every playlist import and topic build: steps, data sources, inputs and outputs</span>
        </span>
        <span className="text-zinc-500">›</span>
      </Link>

      <section className="card-panel mt-4 flex flex-col gap-3 p-4 text-sm">
        <h2 className="font-bold">Storage</h2>
        {storage && (
          <p className="text-zinc-400">
            Using {formatBytes(storage.usage)} of {formatBytes(storage.quota)} available.
          </p>
        )}
        <button
          className="btn-ghost"
          onClick={async () => {
            await db.cache.clear();
            setMsg('Search cache cleared.');
            refresh();
          }}
        >
          Clear search cache
        </button>
      </section>
      {msg && <p className="mt-4 text-center text-sm text-neon-cyan">{msg}</p>}
      <p className="mt-8 text-center text-xs text-zinc-600">
        Audio previews from Deezer and Apple. Data from Wikipedia, Wikidata, MusicBrainz and LRCLIB.
      </p>
    </Page>
  );
}
