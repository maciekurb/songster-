"""
Build Songster's offline MusicBrainz index from the full data dump (CC0).

Streams mbdump.tar.bz2 straight from the MetaBrainz server (or a local file), verifying its
SHA-256 on the fly, and writes small JSON shards to public/mbdata/:

  y/<xx>.json  most-released songs:        [[artist, title, year], ...]   (sharded by artist)
  s/<xx>.json  soundtrack albums:          [[title, artist, year, [tracks...]], ...]  (by title)
  c/<xx>.json  composers' soundtracks:     {artist: [[title, year], ...]}  (by artist)
  manifest.json

Nothing large is written to disk: the archive is never saved; only the recording names are
spilled to a temporary gzip file (~0.5 GB) and deleted afterwards.

Usage:
  python -I scripts/build-mb-index.py                     # latest dump from data.metabrainz.org
  python -I scripts/build-mb-index.py --file mbdump.tar.bz2
  python -I scripts/build-mb-index.py --songs 500000      # size of the years table
"""
from __future__ import annotations

import argparse
import array
import gzip
import hashlib
import io
import json
import os
import re
import shutil
import sys
import tarfile
import time
import unicodedata
import urllib.request
from collections import defaultdict

import numpy as np

BASE = 'https://data.metabrainz.org/pub/musicbrainz/data/fullexport'
UA = 'songster-index-builder/1.0 (offline index for a music quiz app)'
NULL = '\\N'
TABLES = {
    'artist_credit', 'medium', 'recording', 'release', 'release_country', 'release_group',
    'release_group_secondary_type', 'release_group_secondary_type_join', 'release_unknown_country', 'track',
}
MAX_TRACKS = 40

t0 = time.time()


def log(msg: str) -> None:
    print(f'[{time.time() - t0:7.0f}s] {msg}', flush=True)


# ---------- shard naming (must match src/sources/mbLocal.ts shardOf) ----------
def shard_of(s: str) -> str:
    s = unicodedata.normalize('NFD', s.lower()).replace('ł', 'l')
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'^the\s+', '', s.strip())
    latin = re.sub(r'[^a-z0-9]', '', s)
    if latin:
        return (latin + '_')[:2]
    # Non-Latin names (Japanese, Cyrillic…): spread by code point instead of one huge "__" shard.
    first = next((c for c in s if not c.isspace()), '')
    return f'x{ord(first) % 97}' if first else '__'


# ---------- streaming input with progress + SHA-256 ----------
class HashingReader(io.RawIOBase):
    def __init__(self, raw, total: int | None):
        self.raw, self.total, self.read_bytes = raw, total, 0
        self.sha = hashlib.sha256()
        self.last = 0.0

    def readable(self) -> bool:
        return True

    def readinto(self, b) -> int:
        chunk = self.raw.read(len(b))
        if not chunk:
            return 0
        n = len(chunk)
        b[:n] = chunk
        self.sha.update(chunk)
        self.read_bytes += n
        now = time.time()
        if now - self.last > 30:
            self.last = now
            pct = f'{100 * self.read_bytes / self.total:5.1f}%' if self.total else ''
            log(f'  input {self.read_bytes / 1e9:6.2f} GB {pct}')
        return n


def open_input(args) -> tuple[HashingReader, str | None]:
    if args.file:
        f = open(args.file, 'rb')
        return HashingReader(f, os.path.getsize(args.file)), None
    stamp = urllib.request.urlopen(urllib.request.Request(f'{BASE}/LATEST', headers={'User-Agent': UA})).read().decode().strip()
    sums = urllib.request.urlopen(urllib.request.Request(f'{BASE}/{stamp}/SHA256SUMS', headers={'User-Agent': UA})).read().decode()
    expected = next((l.split()[0] for l in sums.splitlines() if l.strip().endswith('mbdump.tar.bz2')), None)
    log(f'dump {stamp}, expected sha256 {expected}')
    resp = urllib.request.urlopen(urllib.request.Request(f'{BASE}/{stamp}/mbdump.tar.bz2', headers={'User-Agent': UA}), timeout=120)
    total = int(resp.headers.get('Content-Length') or 0) or None
    return HashingReader(resp, total), expected


def rows(f):
    # Streamed tar members aren't seekable, so no TextIOWrapper: read byte lines and decode.
    readline = f.readline
    while True:
        line = readline()
        if not line:
            return
        yield line.decode('utf-8', 'replace').rstrip('\n').split('\t')


def unescape(s: str) -> str:
    # PostgreSQL COPY text format
    return s.replace('\\t', '\t').replace('\\n', ' ').replace('\\\\', '\\') if '\\' in s else s


def year_of(v: str) -> int:
    return int(v) if v != NULL and v.isdigit() else 0


def grow(a: np.ndarray, n: int, fill) -> np.ndarray:
    if n < len(a):
        return a
    b = np.full(max(n + 1, len(a) * 2), fill, dtype=a.dtype)
    b[: len(a)] = a
    return b


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--file')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', 'public', 'mbdata'))
    ap.add_argument('--tmp', default=os.path.join(os.path.dirname(__file__), '..', 'data'))
    ap.add_argument('--songs', type=int, default=500_000)
    ap.add_argument('--min-count', type=int, default=3, help='releases a recording must appear on')
    args = ap.parse_args()
    os.makedirs(args.tmp, exist_ok=True)
    spill_path = os.path.join(args.tmp, 'recordings.tsv.gz')

    reader, expected = open_input(args)
    buffered = io.BufferedReader(reader, buffer_size=1 << 20)
    tar = tarfile.open(fileobj=buffered, mode='r|bz2')

    ac_name: dict[int, str] = {}
    med_rel = np.zeros(1, dtype=np.int32)
    med_tracks = np.zeros(1, dtype=np.int16)
    rel_rg = np.zeros(1, dtype=np.int32)
    rel_official = np.zeros(1, dtype=np.bool_)
    rel_year = np.zeros(1, dtype=np.int16)
    rg_info: dict[int, tuple[str, int]] = {}
    soundtrack_type = None
    soundtrack_rgs: set[int] = set()
    tr_rec = array.array('i')
    tr_med = array.array('i')
    st_media: dict[int, int] = {}  # medium id -> release id (releases of soundtrack albums)
    st_tracks: dict[int, list[tuple[int, int, str]]] = defaultdict(list)  # release -> (medium, track pos, name)
    max_rec = 0
    seen: list[str] = []

    for m in tar:
        name = m.name.split('/')[-1]
        if not m.isfile() or name not in TABLES:
            continue
        seen.append(name)
        log(f'table {name} ({m.size / 1e9:.2f} GB)')
        f = tar.extractfile(m)
        n = 0
        if name == 'artist_credit':
            for r in rows(f):
                ac_name[int(r[0])] = unescape(r[1])
                n += 1
        elif name == 'medium':
            ids, rels, cnts = array.array('i'), array.array('i'), array.array('i')
            for r in rows(f):
                ids.append(int(r[0])); rels.append(int(r[1])); cnts.append(int(r[7]) if r[7] != NULL else 0)
                n += 1
            ids_np = np.frombuffer(ids, dtype=np.int32)
            med_rel = np.zeros(ids_np.max() + 1, dtype=np.int32); med_rel[ids_np] = np.frombuffer(rels, dtype=np.int32)
            med_tracks = np.zeros(ids_np.max() + 1, dtype=np.int16); med_tracks[ids_np] = np.minimum(np.frombuffer(cnts, dtype=np.int32), 32000)
            del ids, rels, cnts
        elif name == 'release':
            ids, rgs, off = array.array('i'), array.array('i'), array.array('b')
            for r in rows(f):
                ids.append(int(r[0])); rgs.append(int(r[4])); off.append(1 if r[5] == '1' else 0)
                n += 1
            ids_np = np.frombuffer(ids, dtype=np.int32)
            rel_rg = np.zeros(ids_np.max() + 1, dtype=np.int32); rel_rg[ids_np] = np.frombuffer(rgs, dtype=np.int32)
            rel_official = np.zeros(ids_np.max() + 1, dtype=np.bool_); rel_official[ids_np] = np.frombuffer(off, dtype=np.int8).astype(bool)
            rel_year = grow(rel_year, int(ids_np.max()), 0)
        elif name in ('release_country', 'release_unknown_country'):
            col = 2 if name == 'release_country' else 1
            for r in rows(f):
                rid, y = int(r[0]), year_of(r[col])
                if y:
                    rel_year = grow(rel_year, rid, 0)
                    if rel_year[rid] == 0 or y < rel_year[rid]:
                        rel_year[rid] = y
                n += 1
        elif name == 'release_group':
            for r in rows(f):
                rg_info[int(r[0])] = (unescape(r[2]), int(r[3]))
                n += 1
        elif name == 'release_group_secondary_type':
            for r in rows(f):
                if r[1].lower() == 'soundtrack':
                    soundtrack_type = r[0]
                n += 1
        elif name == 'release_group_secondary_type_join':
            for r in rows(f):
                if r[1] == soundtrack_type:
                    soundtrack_rgs.add(int(r[0]))
                n += 1
        elif name == 'recording':
            with gzip.open(spill_path, 'wt', encoding='utf-8', compresslevel=1) as out:
                for r in rows(f):
                    out.write(f'{r[0]}\t{r[3]}\t{r[2]}\n')
                    rid = int(r[0])
                    if rid > max_rec:
                        max_rec = rid
                    n += 1
        elif name == 'track':
            if not st_media:
                choose_soundtrack_media(soundtrack_rgs, rel_rg, rel_official, med_rel, med_tracks, st_media)
                log(f'  {len(soundtrack_rgs)} soundtrack albums, tracklists from {len(set(st_media.values()))} releases')
            for r in rows(f):
                rec, med = int(r[2]), int(r[3])
                tr_rec.append(rec); tr_med.append(med)
                rel = st_media.get(med)
                if rel is not None and (len(r) < 12 or r[11] != 't'):
                    st_tracks[rel].append((med, int(r[4]), unescape(r[6])))
                n += 1
        log(f'  {n:,} rows')

    # Drain the rest of the stream (tar end padding) so the checksum covers the whole file.
    while buffered.read(1 << 20):
        pass
    reader.close()
    digest = reader.sha.hexdigest()
    if expected and digest != expected:
        sys.exit(f'SHA-256 mismatch: got {digest}, expected {expected}. Output not written.')
    log(f'download complete, {reader.read_bytes / 1e9:.2f} GB, sha256 ok' if expected else 'input read')
    missing = TABLES - set(seen)
    if missing:
        sys.exit(f'Tables missing from dump: {missing}')

    # ---------- release group years (earliest release) ----------
    n_rel = min(len(rel_rg), len(rel_year))
    rg_year = np.full(max(max(rg_info) if rg_info else 0, int(rel_rg.max())) + 1, 32767, dtype=np.int16)
    has = (rel_rg[:n_rel] > 0) & (rel_year[:n_rel] > 0)
    np.minimum.at(rg_year, rel_rg[:n_rel][has], rel_year[:n_rel][has])
    rg_year[rg_year == 32767] = 0

    # ---------- recording popularity + year ----------
    log('computing recording counts and years')
    rec = np.frombuffer(tr_rec, dtype=np.int32)
    med = np.frombuffer(tr_med, dtype=np.int32)
    size = max(max_rec, int(rec.max()) if len(rec) else 0) + 1
    counts = np.bincount(rec, minlength=size).astype(np.int32)
    t_year = rg_year[rel_rg[med_rel[med]]]
    rec_year = np.full(size, 32767, dtype=np.int16)
    ok = t_year > 0
    np.minimum.at(rec_year, rec[ok], t_year[ok])
    del rec, med, t_year, tr_rec, tr_med

    # ---------- aggregate songs by artist + title ----------
    min_count = args.min_count
    log(f'reading recording names (recordings on >= {min_count} releases)')
    songs: dict[tuple[str, str], list] = {}
    with gzip.open(spill_path, 'rt', encoding='utf-8') as fin:
        for line in fin:
            rid_s, ac_s, title = line.rstrip('\n').split('\t', 2)
            rid = int(rid_s)
            c = counts[rid]
            if c < min_count:
                continue
            artist = ac_name.get(int(ac_s))
            if not artist:
                continue
            title = unescape(title)
            key = (norm(artist), norm_title(title))
            y = int(rec_year[rid])
            e = songs.get(key)
            if e is None:
                songs[key] = [artist, title, int(c), [(y, int(c))] if y != 32767 else []]
            else:
                e[2] += int(c)
                if y != 32767:
                    e[3].append((y, int(c)))
    os.remove(spill_path)
    log(f'  {len(songs):,} distinct songs; keeping top {args.songs:,}')
    top = sorted(songs.values(), key=lambda e: -e[2])[: args.songs]

    # ---------- write shards ----------
    out = os.path.abspath(args.out)
    if os.path.isdir(out):
        shutil.rmtree(out)
    for sub in ('y', 's', 'c'):
        os.makedirs(os.path.join(out, sub))

    by_shard: dict[str, list] = defaultdict(list)
    kept = 0
    for artist, title, c, ys in top:
        y = robust_earliest(ys)
        if y:
            by_shard[shard_of(artist)].append([artist, title, y])
            kept += 1
    write_shards(os.path.join(out, 'y'), by_shard)

    st_shard: dict[str, list] = defaultdict(list)
    comp: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    n_st = 0
    rg_releases: dict[int, list[int]] = defaultdict(list)
    for rel in set(st_media.values()):
        rg_releases[int(rel_rg[rel])].append(rel)
    for rg in soundtrack_rgs:
        info = rg_info.get(rg)
        if not info:
            continue
        title, ac = info
        artist = ac_name.get(ac, '')
        y = int(rg_year[rg]) if rg < len(rg_year) else 0
        tracks = best_tracklist(rg_releases.get(rg, []), st_tracks, rel_official)
        st_shard[shard_of(title)].append([title, artist, y or None, tracks])
        if artist and not artist.lower().startswith('various'):
            comp[shard_of(artist)][artist].append([title, y or None])
        n_st += 1
    write_shards(os.path.join(out, 's'), st_shard)
    write_shards(os.path.join(out, 'c'), {k: dict(v) for k, v in comp.items()})

    manifest = {
        'version': 1,
        'source': 'MusicBrainz database dump (CC0)',
        'built': time.strftime('%Y-%m-%d'),
        'sha256': digest,
        'songs': kept,
        'soundtracks': n_st,
        'composers': sum(len(v) for v in comp.values()),
    }
    with open(os.path.join(out, 'manifest.json'), 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh)
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs)
    log(f'done: {kept:,} songs, {n_st:,} soundtracks, {manifest["composers"]:,} composers, {size / 1e6:.1f} MB in {out}')


def choose_soundtrack_media(soundtrack_rgs, rel_rg, rel_official, med_rel, med_tracks, st_media) -> None:
    """Mark the media of every release of every soundtrack release group (medium id -> release id).
    The best release per album is picked after the track pass, once track names are known."""
    st = np.zeros(max(soundtrack_rgs) + 1 if soundtrack_rgs else 1, dtype=np.bool_)
    st[list(soundtrack_rgs)] = True
    in_st = np.zeros(len(rel_rg), dtype=np.bool_)
    ok = (rel_rg > 0) & (rel_rg < len(st))
    in_st[ok] = st[rel_rg[ok]]
    meds = np.nonzero(med_rel > 0)[0]
    for m in meds[in_st[med_rel[meds]]].tolist():
        st_media[m] = int(med_rel[m])


PLACEHOLDER = re.compile(r'^\s*(\[.*\]|track\s*\d+|piste\s*\d+|titel\s*\d+|untitled|\d+)\s*$', re.I)


def best_tracklist(releases: list[int], st_tracks, rel_official) -> list[str]:
    """Pick the tracklist: releases whose tracks are (mostly) really named first, then official
    releases (the actual OST, not game-file rips or bootlegs), then the most named tracks."""
    best, best_score = [], (-1, -1, -1)
    for r in releases:
        tracks = [t[2] for t in sorted(st_tracks.get(r, []))]
        real = [t for t in tracks if not PLACEHOLDER.match(t)]
        named = 1 if real and len(real) >= len(tracks) * 0.6 else 0
        score = (named, 1 if rel_official[r] else 0, len(real))
        if score > best_score:
            best, best_score = real, score
    return best[:MAX_TRACKS]


def norm(s: str) -> str:
    s = unicodedata.normalize('NFD', s.lower()).replace('ł', 'l')
    s = ''.join(c for c in s if not unicodedata.combining(c))
    s = re.sub(r'^the\s+', '', s)
    return re.sub(r'[^a-z0-9]+', ' ', s).strip()


def norm_title(s: str) -> str:
    s = re.sub(r'\s*[(\[].*?(remaster|version|edit|mix|mono|stereo|live|feat).*?[)\]]', '', s, flags=re.I)
    s = re.sub(r'\s+-\s+.*(remaster|version|edit|mix|live|mono|stereo).*$', '', s, flags=re.I)
    return norm(s)


def robust_earliest(ys: list[tuple[int, int]]) -> int | None:
    """Earliest year backed by at least two releases within a year (guards against mis-dated entries)."""
    if not ys:
        return None
    ys = sorted(ys)
    total = sum(c for _, c in ys)
    if total <= 2:
        return ys[0][0]
    for y, _ in ys:
        if sum(c for yy, c in ys if y <= yy <= y + 1) >= 2:
            return y
    return ys[0][0]


def write_shards(folder: str, shards: dict) -> None:
    for k, v in shards.items():
        with open(os.path.join(folder, f'{k}.json'), 'w', encoding='utf-8') as fh:
            json.dump(v, fh, ensure_ascii=False, separators=(',', ':'))


if __name__ == '__main__':
    main()
