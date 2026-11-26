import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AlertTriangle, Download, Layers, Loader2, Printer } from 'lucide-react';
import { useFeedback } from '../components/Feedback';
import { Bar, Page, Toggle } from '../components/ui';
import { BUILTIN_CATEGORIES } from '../data/builtinCategories';
import { db, getSettings, saveSettings, type Track } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { appBaseUrl } from '../lib/qrPayload';
import { makeLayout } from '../services/pdfLayout';

export default function Print() {
  const [params] = useSearchParams();
  const { t, builtinName } = useI18n();
  const { toast } = useFeedback();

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
      let tracks = (await db.tracks.bulkGet(cat.trackIds)).filter((tr): tr is Track => !!tr);
      if (onlyKnownYear) tracks = tracks.filter((tr) => tr.year);
      await saveSettings({ paper, cropMarks });
      setBusy({ done: 0, total: Math.ceil(tracks.length / perPage) });
      const { generateCardsPdf } = await import('../services/pdf');
      const blob = await generateCardsPdf(tracks, {
        paper,
        cropMarks,
        baseUrl,
        onProgress: (done, total) => setBusy({ done, total }),
      });
      setPdfUrl(URL.createObjectURL(blob));
      toast.success(t('print.readyToast'));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Page brandHeader wide={!!pdfUrl}>
      <div className="animate-fade-up flex flex-col gap-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-neon-yellow/15 text-neon-yellow ring-1 ring-neon-yellow/25">
            <Printer className="h-4 w-4" />
          </div>
          <h1 className="font-display text-xl font-extrabold text-white">{t('print.title')}</h1>
        </div>

        {categories?.length === 0 ? (
          <div className="card-panel flex flex-col items-center gap-3 p-7 text-center">
            <Layers className="h-9 w-9 text-zinc-500" />
            <p className="text-sm text-zinc-300">{t('print.empty')}</p>
            <Link to="/categories" className="btn-primary mt-1">
              {t('print.goDecks')}
            </Link>
          </div>
        ) : (
          <div className={`grid grid-cols-1 gap-6 ${pdfUrl ? 'lg:grid-cols-12 lg:items-start' : ''}`}>
            <div className={`flex flex-col gap-4 ${pdfUrl ? 'lg:col-span-5' : ''}`}>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-400">{t('print.deckLabel')}</span>
                <select className="input text-sm" value={catId} onChange={(e) => setCatId(e.target.value)}>
                  {categories?.map((c) => {
                    const b = BUILTIN_CATEGORIES.find((x) => x.id === c.id);
                    const label = b ? builtinName(b.id, c.name) : c.name;
                    return (
                      <option key={c.id} value={c.id}>
                        {label} ({c.trackIds.length})
                      </option>
                    );
                  })}
                </select>
              </label>

              <div className="card-panel flex flex-col gap-4 p-4 text-sm">
                <label className="flex items-center justify-between gap-3">
                  <span className="font-medium text-zinc-200">{t('print.paper')}</span>
                  <select className="input w-32 py-1.5 text-sm" value={paper} onChange={(e) => setPaper(e.target.value as 'a4' | 'letter')}>
                    <option value="a4">A4</option>
                    <option value="letter">Letter</option>
                  </select>
                </label>

                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-zinc-200">{t('print.cropMarks')}</span>
                  <Toggle checked={cropMarks} onChange={setCropMarks} accent="yellow" />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="font-medium text-zinc-200">{t('print.skipNoYear')}</span>
                  <Toggle checked={onlyKnownYear} onChange={setOnlyKnownYear} accent="yellow" />
                </div>

                <label className="flex flex-col gap-1.5 border-t border-white/[0.06] pt-3.5">
                  <span className="text-xs font-medium text-zinc-400">{t('print.qrAddress')}</span>
                  <input className="input text-sm" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
                  {isLocal && (
                    <span className="mt-1 flex items-start gap-1.5 text-xs text-neon-orange">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      {t('print.localWarning')}
                    </span>
                  )}
                </label>
              </div>

              <p className="text-xs leading-relaxed text-zinc-400">{t('print.duplexNote', { perPage })}</p>

              <button type="button" className="btn-primary w-full py-3.5 text-sm sm:text-base" disabled={!cat || !!busy} onClick={generate}>
                {busy ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    {t('print.generating', { done: busy.done, total: busy.total })}
                  </>
                ) : (
                  <>
                    <Printer className="h-4 w-4" />
                    {t('print.generate')}
                  </>
                )}
              </button>

              {busy && <Bar value={busy.done} total={busy.total} />}
              {error && (
                <p className="card-panel border-neon-orange/30 bg-neon-orange/10 px-3.5 py-2 text-xs text-neon-orange">{error}</p>
              )}
            </div>

            {pdfUrl && (
              <div className="flex flex-col gap-3 lg:col-span-7">
                <a
                  className="btn-ghost w-full text-sm"
                  href={pdfUrl}
                  download={`songster-${(cat?.name ?? 'cards').replace(/\W+/g, '-')}.pdf`}
                >
                  <Download className="h-4 w-4 text-neon-cyan" />
                  {t('print.download')}
                </a>
                <iframe title="PDF preview" src={pdfUrl} className="h-[540px] w-full rounded-2xl border border-white/10 bg-white shadow-xl" />
              </div>
            )}
          </div>
        )}
      </div>
    </Page>
  );
}
