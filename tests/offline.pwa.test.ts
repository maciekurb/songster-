import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type BrowserContext } from 'playwright-core';
import { encodePayload } from '../src/lib/qrPayload';

const DIST_DIR = resolve(process.cwd(), 'dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
};

function findBrowserExecutable(): string | undefined {
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter((p): p is string => !!p);
  return candidates.find((p) => existsSync(p));
}

function detectMountPrefix(rootDir: string): string {
  try {
    const manifest = JSON.parse(readFileSync(join(rootDir, 'manifest.webmanifest'), 'utf8')) as { start_url?: string };
    const start = manifest.start_url ?? './';
    if (start.startsWith('/') && start.length > 1) return start.replace(/\/+$/, '');
  } catch {
    /* default root */
  }
  return '';
}

function startDistServer(rootDir: string): Promise<{ server: Server; url: string; close: () => Promise<void> }> {
  const prefix = detectMountPrefix(rootDir);
  return new Promise((resolveStart, rejectStart) => {
    const sockets = new Set<import('node:net').Socket>();
    const server = createServer((req, res) => {
      const rawPath = (req.url ?? '/').split('?')[0];
      if (prefix && rawPath === prefix) {
        res.writeHead(301, { Location: `${prefix}/` });
        res.end();
        return;
      }
      if (prefix && !rawPath.startsWith(`${prefix}/`)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const stripped = prefix ? rawPath.slice(prefix.length) : rawPath;
      const rel = stripped === '/' || stripped === '' ? 'index.html' : stripped.replace(/^\/+/, '');
      const full = resolve(rootDir, rel);
      if (!full.startsWith(rootDir) || !existsSync(full) || statSync(full).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = extname(full).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] ?? 'application/octet-stream' });
      res.end(readFileSync(full));
    });
    server.on('connection', (sock) => {
      sockets.add(sock);
      sock.on('close', () => sockets.delete(sock));
    });
    server.on('error', rejectStart);
    // Bind on localhost (treated as a Secure Context by Chromium so real Service Workers register).
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      const close = () =>
        new Promise<void>((res) => {
          for (const sock of sockets) sock.destroy();
          server.close(() => res());
        });
      resolveStart({ server, url: `http://localhost:${port}${prefix}`, close });
    });
  });
}

describe.skipIf(!existsSync(join(DIST_DIR, 'sw.js')))('Offline PWA (works when hosting server is completely unreachable)', () => {
  let browser: Browser;
  let context: BrowserContext;
  let baseUrl: string;
  let closeServer: () => Promise<void>;

  beforeAll(async () => {
    const started = await startDistServer(DIST_DIR);
    baseUrl = started.url;
    closeServer = started.close;

    const executablePath = findBrowserExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    context = await browser.newContext({ viewport: { width: 390, height: 740 }, locale: 'en-US' });

    // 1. First visit while hosting server is online: install & activate the Service Worker.
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('songster.lang', 'en');
    });
    await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' });

    await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.ready;
      if (!reg.active) throw new Error('Service worker did not activate');
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) => {
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
        });
      }
    });

    // Seed a sample deck in IndexedDB while online.
    await page.evaluate(async () => {
      const req = indexedDB.open('songster');
      await new Promise<void>((resolve, reject) => {
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const db = req.result;
          const tx = db.transaction(['tracks', 'categories'], 'readwrite');
          tx.objectStore('tracks').put({
            id: 'offline-t1',
            title: 'Take On Me',
            artist: 'a-ha',
            year: 1985,
            yearSource: 'musicbrainz',
            deezerId: 101,
            previewUrl: 'https://example.com/1.mp3',
            previewSource: 'deezer',
          });
          tx.objectStore('categories').put({
            id: 'offline-deck',
            name: 'Offline Party Mix',
            builtIn: false,
            trackIds: ['offline-t1'],
            createdAt: Date.now(),
          });
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      });
    });

    await page.close();

    // 2. COMPLETELY SHUT DOWN THE HOSTING SERVER!
    await closeServer();
    await expect(fetch(`${baseUrl}/`)).rejects.toThrow();
  }, 45_000);

  afterAll(async () => {
    await context?.close();
    await browser?.close();
  });

  it('generates a self-contained sw.js with zero duplicate precache entries and ignores URL params', () => {
    const sw = readFileSync(join(DIST_DIR, 'sw.js'), 'utf8');
    // Workbox runtime is inlined — no external workbox-*.js importScripts needed.
    expect(sw).not.toMatch(/workbox-[a-f0-9]+\.js/i);
    expect(sw).toContain('ignoreURLParametersMatching');

    const urls = [...sw.matchAll(/\{url:"([^"]+)",revision:/g)].map((m) => m[1]);
    expect(urls.length).toBeGreaterThan(15);
    // Zero duplicates in precache manifest.
    expect(new Set(urls).size).toBe(urls.length);
    // Essential runtime chunks & assets are all precached.
    expect(urls).toContain('index.html');
    expect(urls).toContain('manifest.webmanifest');
    expect(urls.some((u) => /qr-scanner-worker.*\.js$/.test(u))).toBe(true);
    expect(urls.some((u) => /pdf-.*\.js$/.test(u))).toBe(true);
    expect(urls.some((u) => /\.ttf$/.test(u))).toBe(true);
    expect(urls.some((u) => /\.woff2$/.test(u))).toBe(true);
  });

  it('launches fresh tabs and renders saved decks when the hosting server is completely down', async () => {
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Offline Party Mix').waitFor({ state: 'visible', timeout: 10_000 });
      await expect(page.getByRole('button', { name: /Start game/i }).isVisible()).resolves.toBe(true);
    } finally {
      await page.close();
    }
  });

  it('serves navigations with query strings and direct QR card URLs while the hosting server is down', async () => {
    const page = await context.newPage();
    try {
      // Arbitrary query params must still hit precached app shell.
      await page.goto(`${baseUrl}/?source=pwa&ref=homescreen#/categories`, { waitUntil: 'domcontentloaded' });
      await page.getByText('Offline Party Mix').waitFor({ state: 'visible', timeout: 10_000 });

      // Direct QR card scan URL (e.g. phone camera opening printed QR while server is dead).
      const payload = encodePayload({ a: 'Daft Punk', t: 'One More Time', y: 2000 });
      await page.goto(`${baseUrl}/#/c/${payload}`, { waitUntil: 'domcontentloaded' });
      const revealBtn = page.getByRole('button', { name: 'Reveal', exact: true });
      await revealBtn.waitFor({ state: 'visible', timeout: 10_000 });
      await revealBtn.click();
      await page.getByText('Daft Punk').waitFor({ state: 'visible' });
      await page.getByText('2000').waitFor({ state: 'visible' });
    } finally {
      await page.close();
    }
  });

  it('generates a full duplex PDF (lazy PDF chunk + 3 TTF fonts) while the hosting server is down', async () => {
    const page = await context.newPage();
    try {
      await page.goto(`${baseUrl}/#/print`, { waitUntil: 'domcontentloaded' });
      const genBtn = page.getByRole('button', { name: /Generate duplex PDF/i });
      await genBtn.waitFor({ state: 'visible', timeout: 10_000 });
      await genBtn.click();

      const downloadLink = page.getByRole('link', { name: /Download PDF/i });
      await downloadLink.waitFor({ state: 'visible', timeout: 15_000 });
      const href = await downloadLink.getAttribute('href');
      expect(href).toMatch(/^blob:/);
    } finally {
      await page.close();
    }
  });

  it('shows offline readiness in Settings quickly and serves qr-scanner worker from cache while server is down', async () => {
    const page = await context.newPage();
    try {
      const t0 = Date.now();
      await page.goto(`${baseUrl}/#/settings`, { waitUntil: 'domcontentloaded' });
      await page.getByText(/Ready to work without server/i).waitFor({ state: 'visible', timeout: 10_000 });
      expect(Date.now() - t0).toBeLessThan(8000);

      // Verify the QR scanner worker script is served cleanly from SW precache while server is dead.
      const workerOk = await page.evaluate(async () => {
        const names = await caches.keys();
        for (const n of names) {
          const c = await caches.open(n);
          const keys = await c.keys();
          const workerReq = keys.find((k) => /qr-scanner-worker.*\.js/.test(k.url));
          if (workerReq) {
            const res = await fetch(workerReq.url);
            return res.ok && (await res.text()).length > 1000;
          }
        }
        return false;
      });
      expect(workerOk).toBe(true);
    } finally {
      await page.close();
    }
  });
});
