# Songster

An installable PWA (iOS + Android + Desktop) for a music year-guessing party game. Play from printed QR cards, or with no cards at all — **100% client-side, zero AI downloads, no API keys required**.

- **Print cards**: a duplex A4/Letter PDF of 6×6 cm cards. The front has a QR code with neon rings; the back has the artist, the year (big) and the title, colored by decade. Print double-sided, flip on the long edge, at 100% scale.
- **Scan card**: the in-app camera scanner, or any phone camera, opens the card and plays the clip. Each card's data lives in its QR URL, so printed cards work on any phone.
- **Play without cards**: mix any combination of categories + optional year range filter, play a clip (Deezer/iTunes 30 s previews, no ads, no login), then tap the card to flip and reveal the answer (with optional spoiler-redacted lyrics hint from LRCLIB and streaming links via Songlink).
- **Human-curated playlist search & merge**: search Deezer playlists (or paste playlist links), select 1 or more across different themes (e.g. *Video game soundtracks* + *Movie soundtracks* + *Anime openings*), and merge them into a balanced deck with verified original release years.
- **Topic search builder**: build categories deterministically from Wikidata, Wikipedia song tables, Billboard Year-End charts, Apple Top Charts RSS, and Deezer (e.g. *"Sci-fi movies"*, *"RPG PC games"*, *"Anime"*, *"80's songs"*, *"Polskie przeboje lat 90"*).

## How categories are built (Zero-AI, no server, no API key)

### 1. Playlist Search & Merge (Recommended)
1. **Search & pick**: search Deezer's human-curated playlists across one or more queries (or paste a Deezer playlist URL/ID) and add as many as you want to the merge tray.
2. **Balanced merge**: tracks without previews are skipped; duplicates across playlists are merged and promoted (multi-curator consensus); tracks are interleaved round-robin so mixed themes stay balanced, with an optional **max 1 song per artist** filter.
3. **Original release years**: every song is checked against the local MusicBrainz database shards first (8.5M+ songs, instant), falling back to the live MusicBrainz API only for missing tracks and then Deezer release dates (marked "year uncertain" if only store dates exist) so remasters never spoil the answer. Optional year filtering runs *after* original years are resolved.

### 2. Deterministic Topic Search (`src/pipeline/`)
1. **Plan**: rule-based prompt parser (`src/services/plan.ts`) or built-in `SearchPlan`.
2. **Discover**: works or artists from Wikidata (genres, `P31` subclasses like anime TV series, franchises, studios), Wikipedia song tables, Billboard Year-End charts, Apple Top Charts RSS, and matching Deezer playlists.
3. **Verify**: works are verified on Wikidata inside the requested year range; IMDb / Steam ids and Wikipedia article titles are fetched as join keys.
4. **Popularity**: weighted percentile mix of Wikipedia pageviews (12 months), Wikidata sitelinks, offline IMDb votes / Steam owners, Deezer fans, and ListenBrainz listens.
5. **Pick & Accept**: soundtrack tracks (prioritized by main-theme keywords + Deezer rank) or artist hits, verified playable on Deezer → iTunes → YouTube.
6. **Years & Save**: original release years resolved and saved to IndexedDB (Dexie), with a full step-by-step build trace in **Build logs**.

## Development

```sh
npm install
npm run dev        # http://localhost:5173
npm run dev:lan    # HTTPS LAN dev server on port 5443 (development only; no offline SW)
npm test           # unit & E2E tests (also writes test-output/cards.pdf)
node scripts/check-pdf.mjs test-output/cards.pdf   # rasterize the PDF + decode every QR
npm run build      # static PWA in dist/
npm run preview:lan  # serve production dist/ over LAN HTTPS (supports SSL_CERT & SSL_KEY)
```

## Offline & server-independent mode

Once visited or installed from a **production build** served over **trusted HTTPS** (GitHub Pages, Cloudflare Pages, Netlify, Tailscale HTTPS, or `mkcert` with `SSL_CERT`/`SSL_KEY` + `npm run preview:lan`) or `http://localhost`, Songster precaches its entire app shell, fonts, QR scanner worker, and PDF generator in a self-contained Service Worker and requests persistent storage:

- **Hosting server down / phone off home LAN**: Songster still launches, plays your saved decks, scans printed QR cards, generates duplex PDFs, and builds/verifies new decks (falling back immediately from unreachable local `mbdata` shards to live MusicBrainz/Wikidata/Deezer APIs without hanging).
- **Note on dev & self-signed certs**: `npm run dev` / `npm run dev:lan` (and untrusted self-signed certificates) cannot register a Service Worker in mobile browsers; check **Settings → Storage & diagnostics** to confirm the app shows *"Ready to work without server"*.

## Local MusicBrainz database (recommended)

Songster checks a local database built from the official [MusicBrainz CC0 data dump](https://data.metabrainz.org/pub/musicbrainz/data/fullexport/) as compact static JSON shards in `public/mbdata/` first (instant, zero rate limit), and only falls back to the live MusicBrainz API for tracks missing from the local dump (e.g. single-release or brand-new songs):

```sh
python -I scripts/build-mb-index.py          # streams the latest ~7.8 GB dump; keeps all >= 2-release songs (~150-240 MB)
python -I scripts/build-mb-index.py --file mbdump.tar.bz2   # or use a dump you already downloaded
python -I scripts/build-mb-index.py --min-count 1           # optional: include every dated recording (~800 MB - 1 GB)
```

The script writes small JSON shards to `public/mbdata/` (format v2):

| Folder | Content | Sharded by |
|---|---|---|
| `y/` | all dated songs appearing on ≥ 2 releases → original release year | 2,048 uniform FNV-1a artist buckets |
| `s/` | every soundtrack album → artist, year, tracklist | album title |
| `c/` | composer → their soundtrack albums | artist |

`public/mbdata/` is git-ignored; deploy it together with `dist/`.

## Offline popularity indexes (optional)

```sh
python -I scripts/build-imdb-index.py     # IMDb datasets → public/imdb/ (votes, rating, year)
python -I scripts/build-steam-index.py    # SteamSpy → public/steam/ (owners, reviews)
```

## Deploy

`dist/` is a static PWA with hash routing. It supports both relative builds (`npm run build`, default `base: './'`) and subpath builds (`VITE_BASE=/songster/ npm run build`).

### GitHub Pages (automatic via GitHub Actions)

This repository includes [.github/workflows/deploy.yml](.github/workflows/deploy.yml), which automatically sets `VITE_BASE` for your repository path (e.g. `/songster/`), builds the production PWA with its Service Worker, and deploys `dist/` to GitHub Pages on every push to `master`/`main`:

1. Create the repository on GitHub (e.g. `songster`) and push: `git push -u origin master`.
2. In GitHub **Settings → Pages**, set **Source** to **GitHub Actions**.
3. Open `https://<user>.github.io/songster/` in Safari on iOS → **Share → Add to Home Screen** → launch the Home Screen icon once while online so iOS caches the app for offline/server-independent use.

HTTPS is required for the camera scanner and PWA installation. When printing, set **App address in QR codes** to the deployed URL.

## Data sources

Deezer API (playlist search, track previews), iTunes Search API (fallback previews), MusicBrainz (original release years & soundtrack tracklists), Wikipedia & Wikidata (works, years, composers, charts), Apple Marketing Tools RSS (current charts), LRCLIB (lyric hints), and Songlink (streaming links).
