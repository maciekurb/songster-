import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { QrCode } from 'lucide-react';
import { PlayView } from '../components/PlayView';
import { Page } from '../components/ui';
import { getSettings } from '../db/schema';
import { useI18n } from '../lib/i18n';
import { decodePayload } from '../lib/qrPayload';
import { decadeColor } from '../lib/year';

/** Opened from a printed card's QR (phone camera or in-app scanner). */
export default function CardLink() {
  const { payload = '' } = useParams();
  const { t } = useI18n();
  const p = decodePayload(payload);
  const [opts, setOpts] = useState({ clipLength: 20, randomStart: true });
  const [flipped, setFlipped] = useState(false);

  useEffect(() => {
    getSettings().then((s) => setOpts({ clipLength: s.clipLength, randomStart: s.randomStart }));
  }, []);

  if (!p) {
    return (
      <Page title={t('card.title')} back="/scan" hideNav>
        <div className="card-panel my-auto flex flex-col items-center p-7 text-center">
          <QrCode className="h-10 w-10 text-neon-orange" />
          <p className="mt-3 text-sm text-zinc-300">{t('card.invalid')}</p>
          <Link to="/scan" className="btn-primary mt-5">
            {t('card.backToScan')}
          </Link>
        </div>
      </Page>
    );
  }

  const track = {
    artist: p.a,
    title: p.t,
    year: p.y,
    work: p.w,
    deezerId: p.d,
    youtubeId: p.v,
    previewSource: p.d ? ('deezer' as const) : undefined,
  };

  return (
    <Page
      title={t('card.title')}
      back="/scan"
      hideNav
      ambientColor={flipped ? decadeColor(track.year) : '#22d3ee'}
      actions={
        <Link to="/scan" className="btn-ghost h-9 gap-1.5 rounded-xl px-3 py-0 text-xs text-neon-cyan">
          <QrCode className="h-3.5 w-3.5" />
          {t('card.scanNext')}
        </Link>
      }
    >
      <div className="my-auto py-2">
        <PlayView
          track={track}
          trackKey={payload}
          clipLength={opts.clipLength}
          randomStart={opts.randomStart}
          onFlipChange={setFlipped}
        />
      </div>
    </Page>
  );
}
