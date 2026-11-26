import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Bar, Page } from '../components/ui';
import { db, getSettings, saveSettings, type Track } from '../db/schema';
import { appBaseUrl } from '../lib/qrPayload';
import { makeLayout } from '../services/pdfLayout';

export default function Print() {
  const [params] = useSearchParams();
  const categories = useLiveQuery(() => db.categories.orderBy('createdAt').reverse().toArray(), []);
  const [catId, setCatId] = useState(params.get('cat') ?? '');
  const [paper, setPaper] = useState<'a4' | 'letter'>('a4');
  const [cropMarks, setCropMarks] = useState(true);
  const [onlyKnownYear, setOnlyKnownYear] = useState(true);
  const [baseUrl, setBaseUrl] = useState(appBaseUrl());
  const [busy, setBusy] = useState<{ done: number; total: number } | null>(null);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getSettings().then((s) => {
      setPaper(s.paper);
      setCropMarks(s.cropMarks);
    });
  }, []);
  useEffect(() => {
    if (!catId && categories?.length) setCatId(categories[0].id);
  }, [categories, catId]);
  useEffect(() => () => void (pdfUrl && URL.revokeObjectURL(pdfUrl)), [pdfUrl]);

  const cat = categories?.find((c) => c.id === catId);
  const layout = makeLayout(paper);
  const perPage = layout.cols * layout.rows;
  const isLocal = /localhost|127\.0\.0\.1|\[::1\]/.test(baseUrl);

  const generate = async () => {
    if (!cat) return;
    setError(null);
    setPdfUrl(null);
    try {
      let tracks = (await db.tracks.bulkGet(cat.trackIds)).filter((t): t is Track => !!t);
      if (onlyKnownYear) tracks = tracks.filter((t) => t.year);
      await saveSettings({ paper, cropMarks });
      setBusy({ done: 0, total: Math.ceil(tracks.length / perPage) });
      const { generateCardsPdf } = await import('../services/pdf');
      const blob = await generateCardsPdf(tracks, { paper, cropMarks, baseUrl, onProgress: (done, total) => setBusy({ done, total }) });
      setPdfUrl(URL.createObjectURL(blob));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page title="Print cards">
      {categories?.length === 0 ? (
        <div className="card-panel p-5 text-center">
          <p className="text-zinc-300">Create or build a category first.</p>
          <Link to="/categories" className="btn-primary mt-4">
            Categories
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <label className="flex flex-col gap-1 text-sm">
            Category
            <select className="input" value={catId} onChange={(e) => setCatId(e.target.value)}>
              {categories?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.trackIds.length})
                </option>
              ))}
            </select>
          </label>
          <div className="card-panel flex flex-col gap-3 p-4 text-sm">
            <label className="flex items-center justify-between">
              Paper
              <select className="input w-32" value={paper} onChange={(e) => setPaper(e.target.value as 'a4' | 'letter')}>
                <option value="a4">A4</option>
                <option value="letter">Letter</option>
              </select>
            </label>
            <label className="flex items-center justify-between">
              Crop marks
              <input type="checkbox" className="h-5 w-5 accent-[#facc15]" checked={cropMarks} onChange={(e) => setCropMarks(e.target.checked)} />
            </label>
            <label className="flex items-center justify-between">
              Skip songs without a year
              <input type="checkbox" className="h-5 w-5 accent-[#facc15]" checked={onlyKnownYear} onChange={(e) => setOnlyKnownYear(e.target.checked)} />
            </label>
            <label className="flex flex-col gap-1">
              App address in QR codes
              <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
              {isLocal && <span className="text-xs text-neon-orange">This is a local address; phones can't open it. Use the deployed app URL.</span>}
            </label>
          </div>
          <p className="text-sm text-zinc-400">
            6×6 cm cards, {perPage} per sheet. Odd pages are QR fronts, even pages are answer backs, mirrored. Print double-sided, <b>flip on long edge</b>, at 100% scale.
          </p>
          <button className="btn-primary" disabled={!cat || !!busy} onClick={generate}>
            {busy ? `Generating… ${busy.done}/${busy.total} sheets` : 'Generate PDF'}
          </button>
          {busy && <Bar value={busy.done} total={busy.total} />}
          {error && <p className="text-sm text-neon-orange">{error}</p>}
          {pdfUrl && (
            <div className="flex flex-col gap-3">
              <a className="btn-ghost" href={pdfUrl} download={`songster-${(cat?.name ?? 'cards').replace(/\W+/g, '-')}.pdf`}>
                ⬇ Download PDF
              </a>
              <iframe title="PDF preview" src={pdfUrl} className="h-[480px] w-full rounded-xl bg-white" />
            </div>
          )}
        </div>
      )}
    </Page>
  );
}
