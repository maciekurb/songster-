import QrScanner from 'qr-scanner';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Camera, QrCode } from 'lucide-react';
import { Page } from '../components/ui';
import { useI18n } from '../lib/i18n';
import { encodePayload, parseCardText } from '../lib/qrPayload';

export default function Scan() {
  const video = useRef<HTMLVideoElement>(null);
  const nav = useNavigate();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!video.current) return;
    let done = false;
    const scanner = new QrScanner(
      video.current,
      (res) => {
        if (done) return;
        const p = parseCardText(res.data);
        if (p) {
          done = true;
          scanner.stop();
          navigator.vibrate?.(40);
          nav(`/c/${encodePayload(p)}`, { replace: true });
        }
      },
      { returnDetailedScanResult: true, highlightScanRegion: true, highlightCodeOutline: true, preferredCamera: 'environment' },
    );
    scanner.start().catch((e) => setError(String(e?.message ?? e)));
    return () => {
      scanner.stop();
      scanner.destroy();
    };
  }, [nav]);

  return (
    <Page brandHeader ambientColor="#22d3ee">
      <div className="animate-fade-up flex flex-col gap-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-neon-cyan/15 text-neon-cyan ring-1 ring-neon-cyan/25">
            <QrCode className="h-4 w-4" />
          </div>
          <h1 className="font-display text-xl font-extrabold text-white">{t('scan.title')}</h1>
        </div>

        <div className="relative overflow-hidden rounded-[2rem] bg-black shadow-2xl ring-1 ring-white/[0.12]">
          <video ref={video} className="aspect-square w-full object-cover" playsInline muted />
          {!error && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="h-56 w-56 rounded-3xl border-2 border-neon-cyan/60 shadow-[0_0_0_9999px_rgba(7,7,13,0.45)]" />
            </div>
          )}
        </div>

        {error ? (
          <div className="card-panel flex items-start gap-2.5 border-neon-orange/35 bg-neon-orange/10 p-4 text-xs leading-relaxed text-neon-orange">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{t('scan.error', { err: error })}</span>
          </div>
        ) : (
          <p className="flex items-center justify-center gap-2 text-center text-sm text-zinc-400">
            <Camera className="h-4 w-4 text-neon-cyan" />
            {t('scan.hint')}
          </p>
        )}
      </div>
    </Page>
  );
}
