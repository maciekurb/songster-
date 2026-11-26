"""
Build Songster's local MusicBrainz database shards from the official CC0 data dump.

Streams mbdump.tar.bz2 straight from the MetaBrainz server (or a local file), verifying its
SHA-256 on the fly, and writes compact JSON shards to public/mbdata/:

  y/<xxx>.json  dated songs (>= min-count releases): {artistKey: {titleKey: year}}
                uniformly hash-sharded across --buckets (default 2048) FNV-1a buckets
  s/<xx>.json   soundtrack albums:                   [[title, artist, year, [tracks...]], ...]
  c/<xx>.json   composers' soundtracks:              {artist: [[title, year], ...]}
  manifest.json

Nothing huge is kept in RAM: the archive is never saved to disk; recording names are spilled
to a temporary gzip file (~0.5 GB) and partitioned into 16 hash buckets on disk before
aggregating per-song release counts (so split recording IDs are merged before --min-count).

Usage:
  python -I scripts/build-mb-index.py                     # latest dump, all >= 2-release songs
  python -I scripts/build-mb-index.py --file mbdump.tar.bz2
  python -I scripts/build-mb-index.py --min-count 1       # every dated song in MusicBrainz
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
UA = 'songster-index-builder/2.0 (offline index for a music quiz app)'
NULL = '\\N'
TABLES = {
    'artist_credit', 'medium', 'recording', 'release', 'release_country', 'release_group',
    'release_group_secondary_type', 'release_group_secondary_type_join', 'release_unknown_country', 'track',
}
MAX_TRACKS = 40
MIN_YEAR = 1900
MAX_YEAR = int(time.strftime('%Y')) + 1
PARTITIONS = 16

t0 = time.time()


def log(msg: str) -> None:
    print(f'[{time.time() - t0:7.0f}s] {msg}', flush=True)


# ---------- normalization & shard naming (must match src/sources/mbLocal.ts) ----------
FEAT_SPLIT_RE = re.compile(r'\s+(?:feat\.?|ft\.?|featuring|&|and|x|with|,)\s+', re.I)
CLEAN_FROM_PARENS_RE = re.compile(r'\s*[(\[]\s*from\s+(?:the\s+)?["“\'‘].*?["”\'’].*?[)\]]', re.I)
CLEAN_FROM_ST_RE = re.compile(
    r'\s*[(\[]\s*from\s+the\s+.*?(?:soundtrack|score|motion picture|video game|series).*?[)\]]',
    re.I,
)
CLEAN_FROM_DASH_RE = re.compile(r'\s+[-–]\s+from\s+["“].*$', re.I)
TITLE_PARENS_RE = re.compile(
    r'\s*[(\[].*?(?:remaster|version|edit|mix|mono|stereo|live|from|feat|ft\.|theme|soundtrack|ost|deluxe|anniversary).*?[)\]]',
    re.I,
)
TITLE_DASH_RE = re.compile(r'\s+-\s+.*(?:remaster|version|edit|mix|live|mono|stereo).*$', re.I)
NON_ALNUM_RE = re.compile(r'[^a-z0-9 ]+')
SPACES_RE = re.compile(r'\s+')
SKIP_ARTIST_RE = re.compile(
    r'^(?:various(?:\s+artists)?|\[unknown\]|\[no artist\]|\[dialogue\]|\[traditional\]|v\.?a\.?)$',
    re.I,
)


def strip_common(s: str) -> str:
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if not (0x0300 <= ord(c) <= 0x036F))
    s = s.replace('ł', 'l').replace('Ł', 'l').lower().replace('&', ' and ')
    s = NON_ALNUM_RE.sub(' ', s)
    return SPACES_RE.sub(' ', s).strip()


def strip_unicode(s: str) -> str:
    s = unicodedata.normalize('NFKC', s).lower()
    s = ''.join(c if c.isalnum() else ' ' for c in s)
    return SPACES_RE.sub(' ', s).strip()


def artist_key(s: str) -> str:
    primary = FEAT_SPLIT_RE.split(s, maxsplit=1)[0] if s else ''
    k = strip_common(primary)
    if k.startswith('the '):
        k = k[4:]
    if k:
        return k
    return strip_unicode(primary)


def title_key(s: str) -> str:
    c = CLEAN_FROM_PARENS_RE.sub('', s)
    c = CLEAN_FROM_ST_RE.sub('', c)
    c = CLEAN_FROM_DASH_RE.sub('', c).strip() or s
    t = TITLE_PARENS_RE.sub('', c)
    t = TITLE_DASH_RE.sub('', t)
    k = strip_common(t)
    return k if k else strip_unicode(t)


def fnv1a32(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode('utf-8'):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def y_bucket_of(akey: str, buckets: int) -> int:
    return fnv1a32(akey) % buckets


def y_shard_name(bucket: int, buckets: int) -> str:
    width = max(2, len(f'{buckets - 1:x}'))
    return f'{bucket:0{width}x}'


def shard_of(s: str) -> str:
    s = unicodedata.normalize('NFD', s.lower()).replace('ł', 'l')
    s = ''.join(c for c in s if not (0x0300 <= ord(c) <= 0x036F))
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
    if v != NULL and v.isdigit():
        y = int(v)
        if MIN_YEAR <= y <= MAX_YEAR:
            return y
    return 0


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
    ap.add_argument('--songs', type=int, default=0, help='max songs to keep (0 = all matching --min-count)')
    ap.add_argument('--min-count', type=int, default=2, help='total releases a song must appear on')
    ap.add_argument('--buckets', type=int, default=2048, help='number of uniform hash shards for y/')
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

    # ---------- release group years (earliest valid release) ----------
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

    # ---------- prepare staging output dir ----------
    out = os.path.abspath(args.out)
    stage = f'{out}.staging'
    if os.path.isdir(stage):
        shutil.rmtree(stage)
    for sub in ('y', 's', 'c'):
        os.makedirs(os.path.join(stage, sub))

    # ---------- partition dated recordings into PARTITIONS disk buckets ----------
    min_count = args.min_count
    buckets = args.buckets
    log(f'partitioning dated recordings across {PARTITIONS} temp buckets (min-count={min_count}, buckets={buckets})')
    part_paths = [os.path.join(args.tmp, f'part_{p:02d}.tsv') for p in range(PARTITIONS)]
    part_files = [open(pp, 'w', encoding='utf-8', buffering=1 << 18) for pp in part_paths]
    ac_cache: dict[int, tuple[str, int] | None] = {}
    dated_rows = 0
    try:
        with gzip.open(spill_path, 'rt', encoding='utf-8') as fin:
            for line in fin:
                rid_s, ac_s, title = line.rstrip('\n').split('\t', 2)
                rid = int(rid_s)
                c = int(counts[rid])
                if c <= 0:
                    continue
                y = int(rec_year[rid])
                if y == 32767:
                    continue
                ac_id = int(ac_s)
                cached = ac_cache.get(ac_id, False)
                if cached is False:
                    raw_artist = ac_name.get(ac_id)
                    if not raw_artist or SKIP_ARTIST_RE.match(raw_artist.strip()):
                        cached = None
                    else:
                        akey = artist_key(raw_artist)
                        cached = (akey, y_bucket_of(akey, buckets)) if akey else None
                    ac_cache[ac_id] = cached
                if cached is None:
                    continue
                tkey = title_key(unescape(title))
                if not tkey:
                    continue
                akey, bucket = cached
                part_files[bucket % PARTITIONS].write(f'{bucket}\t{akey}\t{tkey}\t{c}\t{y}\n')
                dated_rows += 1
    finally:
        for pf in part_files:
            pf.close()
    os.remove(spill_path)
    del ac_cache, counts, rec_year
    log(f'  partitioned {dated_rows:,} dated recordings')

    # ---------- aggregate each partition and write y/ shards ----------
    kept = 0
    distinct_all = 0
    collected_for_cap: list[tuple[int, int, str, str, int]] = []
    y_dir = os.path.join(stage, 'y')
    for p, pp in enumerate(part_paths):
        songs: dict[tuple[int, str, str], list] = {}
        with open(pp, 'r', encoding='utf-8', buffering=1 << 18) as fin:
            for line in fin:
                b_s, akey, tkey, c_s, y_s = line.rstrip('\n').split('\t')
                key = (int(b_s), akey, tkey)
                c = int(c_s)
                y = int(y_s)
                e = songs.get(key)
                if e is None:
                    songs[key] = [c, [(y, c)]]
                else:
                    e[0] += c
                    e[1].append((y, c))
        os.remove(pp)
        distinct_all += len(songs)

        if args.songs > 0:
            for (bucket, akey, tkey), (total_c, ys) in songs.items():
                if total_c < min_count:
                    continue
                y = robust_earliest(ys)
                if y:
                    collected_for_cap.append((total_c, bucket, akey, tkey, y))
        else:
            shard_data: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(dict))
            for (bucket, akey, tkey), (total_c, ys) in songs.items():
                if total_c < min_count:
                    continue
                y = robust_earliest(ys)
                if y:
                    shard_data[y_shard_name(bucket, buckets)][akey][tkey] = y
                    kept += 1
            write_shards(y_dir, {k: {a: dict(ts) for a, ts in v.items()} for k, v in shard_data.items()})
            del shard_data
        del songs
        if (p + 1) % 4 == 0 or p == PARTITIONS - 1:
            log(f'  partition {p + 1}/{PARTITIONS}: {kept:,} songs kept so far ({distinct_all:,} distinct seen)')

    if args.songs > 0:
        collected_for_cap.sort(key=lambda e: -e[0])
        top = collected_for_cap[: args.songs]
        shard_data_cap: dict[str, dict[str, dict[str, int]]] = defaultdict(lambda: defaultdict(dict))
        for _, bucket, akey, tkey, y in top:
            shard_data_cap[y_shard_name(bucket, buckets)][akey][tkey] = y
            kept += 1
        write_shards(y_dir, {k: {a: dict(ts) for a, ts in v.items()} for k, v in shard_data_cap.items()})
        del collected_for_cap, shard_data_cap

    # ---------- write soundtrack (s/) and composer (c/) shards ----------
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
    write_shards(os.path.join(stage, 's'), st_shard)
    write_shards(os.path.join(stage, 'c'), {k: dict(v) for k, v in comp.items()})

    manifest = {
        'version': 2,
        'source': 'MusicBrainz database dump (CC0)',
        'built': time.strftime('%Y-%m-%d'),
        'sha256': digest,
        'songs': kept,
        'minCount': min_count,
        'yBuckets': buckets,
        'soundtracks': n_st,
        'composers': sum(len(v) for v in comp.values()),
    }
    with open(os.path.join(stage, 'manifest.json'), 'w', encoding='utf-8') as fh:
        json.dump(manifest, fh)

    # Atomic swap into public/mbdata (fall back to in-place subdir replacement on Windows
    # when a watcher like Vite holds a handle on the parent folder).
    backup = f'{out}.old'
    if os.path.isdir(backup):
        shutil.rmtree(backup)
    try:
        if os.path.isdir(out):
            os.rename(out, backup)
        os.rename(stage, out)
        if os.path.isdir(backup):
            shutil.rmtree(backup)
    except PermissionError:
        os.makedirs(out, exist_ok=True)
        for sub in ('y', 's', 'c'):
            dst = os.path.join(out, sub)
            src = os.path.join(stage, sub)
            if os.path.isdir(dst):
                shutil.rmtree(dst)
            shutil.move(src, dst)
        shutil.move(os.path.join(stage, 'manifest.json'), os.path.join(out, 'manifest.json'))
        shutil.rmtree(stage, ignore_errors=True)

    total_size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(out) for f in fs)
    log(f'done: {kept:,} songs (min-count={min_count}), {n_st:,} soundtracks, {manifest["composers"]:,} composers, {total_size / 1e6:.1f} MB in {out}')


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
