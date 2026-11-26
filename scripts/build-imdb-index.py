"""
Build Songster's offline IMDb popularity index from the IMDb non-commercial datasets
(https://developer.imdb.com/non-commercial-datasets/ - personal and non-commercial use only).

Streams title.ratings.tsv.gz and title.basics.tsv.gz (downloaded, or local paths) and writes
public/imdb/<xx>.json shards keyed by tconst (xx = last two digits of the id):

  {"tt0111161": {"v": 3000000, "r": 9.3, "y": 1994, "t": "movie"}, ...}

plus public/imdb/manifest.json. The browser joins them to works through Wikidata's IMDb id (P345).

Usage:
  python -I scripts/build-imdb-index.py
  python -I scripts/build-imdb-index.py --ratings title.ratings.tsv.gz --basics title.basics.tsv.gz
  python -I scripts/build-imdb-index.py --min-votes 500
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
import os
import shutil
import sys
import time
import urllib.request
from collections import defaultdict

BASE = 'https://datasets.imdbws.com'
KEEP_TYPES = {'movie', 'tvMovie', 'tvSeries', 'tvMiniSeries', 'videoGame'}
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'imdb')


def shard_of(tconst: str) -> str:
    """Must match imdbShard() in src/sources/imdbLocal.ts."""
    digits = ''.join(c for c in tconst if c.isdigit())
    return digits[-2:].rjust(2, '0')


def open_tsv(path_or_name: str):
    if os.path.exists(path_or_name):
        raw = open(path_or_name, 'rb')
    else:
        url = f'{BASE}/{path_or_name}'
        print(f'Downloading {url}', file=sys.stderr)
        req = urllib.request.Request(url, headers={'User-Agent': 'songster-index-builder'})
        raw = urllib.request.urlopen(req)
    return io.TextIOWrapper(gzip.GzipFile(fileobj=raw), encoding='utf-8', newline='\n')


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--ratings', default='title.ratings.tsv.gz')
    ap.add_argument('--basics', default='title.basics.tsv.gz')
    ap.add_argument('--min-votes', type=int, default=1000)
    ap.add_argument('--out', default=OUT)
    a = ap.parse_args()

    ratings: dict[str, tuple[int, float]] = {}
    with open_tsv(a.ratings) as f:
        next(f)
        for line in f:
            tconst, rating, votes = line.rstrip('\n').split('\t')
            v = int(votes)
            if v >= a.min_votes:
                ratings[tconst] = (v, float(rating))
    print(f'{len(ratings)} titles with at least {a.min_votes} votes', file=sys.stderr)

    shards: dict[str, dict[str, dict]] = defaultdict(dict)
    with open_tsv(a.basics) as f:
        next(f)
        for line in f:
            cols = line.rstrip('\n').split('\t')
            tconst, ttype, start = cols[0], cols[1], cols[5]
            if ttype not in KEEP_TYPES or tconst not in ratings:
                continue
            v, r = ratings[tconst]
            shards[shard_of(tconst)][tconst] = {'v': v, 'r': r, 'y': int(start) if start.isdigit() else None, 't': ttype}

    if os.path.isdir(a.out):
        shutil.rmtree(a.out)
    os.makedirs(a.out)
    count = 0
    for key, rows in shards.items():
        count += len(rows)
        with open(os.path.join(a.out, f'{key}.json'), 'w', encoding='utf-8') as out:
            json.dump(rows, out, separators=(',', ':'))
    with open(os.path.join(a.out, 'manifest.json'), 'w', encoding='utf-8') as out:
        json.dump({'version': 1, 'built': time.strftime('%Y-%m-%d'), 'count': count, 'minVotes': a.min_votes}, out)
    print(f'Wrote {count} titles in {len(shards)} shards to {a.out}', file=sys.stderr)


if __name__ == '__main__':
    main()
