import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PlayView } from '../components/PlayView';
import { Page } from '../components/ui';
import { getSettings } from '../db/schema';
import { decodePayload } from '../lib/qrPayload';

/** Opened from a printed card's QR (phone camera or in-app scanner). */
export default function CardLink() {
  const { payload = '' } = useParams();
  const p = decodePayload(payload);
  const [opts, setOpts] = useState({ clipLength: 20, randomStart: true });
  useEffect(() => {
    getSettings().then((s) => setOpts({ clipLength: s.clipLength, randomStart: s.randomStart }));
  }, []);

  if (!p) {
    return (
      <Page title="Card">
        <p className="text-zinc-400">This QR code isn't a Songster card.</p>
      </Page>
    );
  }
  const track = { artist: p.a, title: p.t, year: p.y, work: p.w, deezerId: p.d, youtubeId: p.v, previewSource: p.d ? ('deezer' as const) : undefined };
  return (
    <Page title="Card" actions={<Link to="/scan" className="text-sm text-neon-cyan">Scan next</Link>}>
      <PlayView track={track} trackKey={payload} clipLength={opts.clipLength} randomStart={opts.randomStart} />
    </Page>
  );
}
