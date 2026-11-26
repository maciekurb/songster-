import { Link } from 'react-router-dom';
import { MenuTile, NeonRings } from '../components/ui';

export default function Home() {
  return (
    <div className="mx-auto flex min-h-dvh max-w-xl flex-col px-4 pb-10 pt-8">
      <div className="flex flex-col items-center">
        <NeonRings size={190}>
          <span className="text-3xl font-black tracking-tight">
            SONG<span className="text-neon-pink">STER</span>
          </span>
        </NeonRings>
        <p className="mt-2 text-center text-sm text-zinc-400">Guess the year. Build your timeline.</p>
      </div>

      <div className="mt-8 flex flex-col gap-3">
        <MenuTile to="/play" emoji="▶️" title="Play" subtitle="No cards needed: random songs from your categories" accent="#ff2e88" />
        <MenuTile to="/scan" emoji="📷" title="Scan card" subtitle="Play a printed card's QR code" accent="#22d3ee" />
        <MenuTile to="/print" emoji="🖨️" title="Print cards" subtitle="Duplex PDF with QR fronts and answer backs" accent="#facc15" />
        <MenuTile to="/categories" emoji="🗂️" title="Categories" subtitle="Search & merge playlists, built-in packs, or custom topics" accent="#a855f7" />
      </div>

      <div className="mt-auto pt-10 text-center">
        <Link to="/settings" className="text-sm text-zinc-500 underline-offset-4 hover:underline">
          Settings
        </Link>
        <span className="mx-3 text-zinc-700">·</span>
        <Link to="/logs" className="text-sm text-zinc-500 underline-offset-4 hover:underline">
          Build logs
        </Link>
      </div>
    </div>
  );
}
