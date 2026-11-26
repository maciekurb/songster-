"""
Build Songster's offline Steam popularity index from SteamSpy (https://steamspy.com/api.php).

Pages through request=all (1000 apps per page, most owned first; SteamSpy allows one call per
minute for this endpoint) and writes public/steam/<xx>.json shards keyed by appid (xx = appid % 100):

  {"292030": {"o": 35000000, "p": 800000, "n": 30000, "c": 20000}, ...}

o = owners (midpoint of SteamSpy's estimate range), p / n = positive / negative reviews,
c = peak concurrent players yesterday. Pages are cached in --cache, so an interrupted run resumes.
The browser joins the index to games through Wikidata's Steam application id (P1733).

Usage:
  python -I scripts/build-steam-index.py              # first 30 pages (the 30,000 most-owned apps)
  python -I scripts/build-steam-index.py --pages 80
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
import time
import urllib.request
from collections import defaultdict

API = 'https://steamspy.com/api.php?request=all&page={}'
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
OUT = os.path.join(ROOT, 'public', 'steam')


def shard_of(appid: int) -> str:
    """Must match steamShard() in src/sources/steamLocal.ts."""
    return str(appid % 100).rjust(2, '0')


def owners_mid(s: str) -> int:
    """'20,000,000 .. 50,000,000' -> 35000000."""
    nums = [int(x.replace(',', '')) for x in re.findall(r'[\d,]+', s or '')]
    return sum(nums) // len(nums) if nums else 0


def fetch_page(page: int, cache: str) -> dict:
    path = os.path.join(cache, f'page-{page}.json')
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    req = urllib.request.Request(API.format(page), headers={'User-Agent': 'songster-index-builder'})
    with urllib.request.urlopen(req, timeout=120) as r:
        data = json.loads(r.read().decode('utf-8'))
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(data, f)
    return data


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--pages', type=int, default=30)
    ap.add_argument('--cache', default=os.path.join(ROOT, '.cache', 'steamspy'))
    ap.add_argument('--out', default=OUT)
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)

    shards: dict[str, dict[str, dict]] = defaultdict(dict)
    for page in range(a.pages):
        was_cached = os.path.exists(os.path.join(a.cache, f'page-{page}.json'))
        data = fetch_page(page, a.cache)
        if not data:
            break
        for appid, app in data.items():
            if not str(appid).isdigit():
                continue
            shards[shard_of(int(appid))][str(appid)] = {
                'o': owners_mid(app.get('owners', '')),
                'p': int(app.get('positive') or 0),
                'n': int(app.get('negative') or 0),
                'c': int(app.get('ccu') or 0),
            }
        print(f'page {page}: {len(data)} apps', file=sys.stderr)
        if not was_cached and page + 1 < a.pages:
            time.sleep(61)  # SteamSpy: one request=all call per minute

    if os.path.isdir(a.out):
        shutil.rmtree(a.out)
    os.makedirs(a.out)
    count = 0
    for key, rows in shards.items():
        count += len(rows)
        with open(os.path.join(a.out, f'{key}.json'), 'w', encoding='utf-8') as out:
            json.dump(rows, out, separators=(',', ':'))
    with open(os.path.join(a.out, 'manifest.json'), 'w', encoding='utf-8') as out:
        json.dump({'version': 1, 'built': time.strftime('%Y-%m-%d'), 'count': count}, out)
    print(f'Wrote {count} apps in {len(shards)} shards to {a.out}', file=sys.stderr)


if __name__ == '__main__':
    main()
