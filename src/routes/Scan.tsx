import QrScanner from 'qr-scanner';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Page } from '../components/ui';
import { encodePayload, parseCardText } from '../lib/qrPayload';

export default function Scan() {
  const video = useRef<HTMLVideoElement>(null);
  const nav = useNavigate();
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
    <Page title="Scan card">
      <div className="relative overflow-hidden rounded-3xl bg-black ring-1 ring-line">
        <video ref={video} className="aspect-square w-full object-cover" playsInline muted />
      </div>
      {error ? (
        <p className="mt-4 text-center text-sm text-neon-orange">
          Camera unavailable: {error}. The app needs HTTPS and camera permission. You can also scan cards with the phone's camera app.
        </p>
      ) : (
        <p className="mt-4 text-center text-sm text-zinc-400">Point the camera at the QR code on a card.</p>
      )}
    </Page>
  );
}
