import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Page } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db } from '../db/schema';
import { importCategoryJson } from '../services/share';

export default function Categories() {
  const nav = useNavigate();
  const categories = useLiveQuery(() => db.categories.orderBy('createdAt').reverse().toArray(), []);
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const builtIds = new Set(categories?.map((c) => c.id));
  const mine = categories?.filter((c) => !c.builtIn) ?? [];

  const onImport = async (f: File | undefined) => {
    if (!f) return;
    try {
      const cat = await importCategoryJson(await f.text());
      nav(`/categories/${cat.id}`);
    } catch (e) {
      setMsg(`Import failed: ${e instanceof Error ? e.message : e}`);
    }
  };

  return (
    <Page
      title="Categories"
      actions={
        <Link to="/categories/new" className="btn-primary px-3 py-2 text-sm">
          + New
        </Link>
      }
    >
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-zinc-400">Your categories</h2>
      <div className="flex flex-col gap-2">
        {mine.map((c) => (
          <Link key={c.id} to={`/categories/${c.id}`} className="card-panel flex items-center gap-3 p-3">
            <span className="text-2xl">✨</span>
            <span className="flex-1">
              <span className="block font-semibold">{c.name}</span>
              <span className="block text-xs text-zinc-500">
                {c.trackIds.length} songs{c.query?.startsWith('deezer:') ? ' · playlists' : ''}
              </span>
            </span>
            <span className="text-zinc-500">›</span>
          </Link>
        ))}
        <Link to="/categories/new" className="card-panel flex items-center justify-center gap-2 border-dashed p-4 text-zinc-300">
          ＋ Search &amp; merge playlists, or build from a topic
        </Link>
        <button className="text-sm text-zinc-500 underline-offset-4 hover:underline" onClick={() => file.current?.click()}>
          Import a shared category (.json)
        </button>
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => onImport(e.target.files?.[0])} />
        {msg && <p className="text-sm text-neon-orange">{msg}</p>}
      </div>

      <h2 className="mb-2 mt-8 text-sm font-semibold uppercase tracking-wider text-zinc-400">Built-in</h2>
      <div className="grid grid-cols-2 gap-2">
        {BUILTIN_CATEGORIES.map((b) => {
          const built = builtIds.has(b.id);
          const count = categories?.find((c) => c.id === b.id)?.trackIds.length;
          return (
            <Link
              key={b.id}
              to={built ? `/categories/${b.id}` : `/categories/new?builtin=${b.id}`}
              className="card-panel flex flex-col gap-1 p-3"
            >
              <span className="text-2xl">{b.emoji}</span>
              <span className="font-semibold leading-tight">{b.name}</span>
              <span className="text-xs text-zinc-500">{built ? `${count} songs` : 'Tap to build'}</span>
            </Link>
          );
        })}
      </div>
    </Page>
  );
}
