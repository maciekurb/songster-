import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';

const MOBILE_VIEWPORT = { width: 390, height: 664 };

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

async function seedDecks(page: Page, deckCount = 8) {
  await page.evaluate(async (count) => {
    const req = indexedDB.open('songster');
    await new Promise<void>((resolve, reject) => {
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(['tracks', 'categories', 'settings'], 'readwrite');
        const tracksStore = tx.objectStore('tracks');
        const catsStore = tx.objectStore('categories');
        const settingsStore = tx.objectStore('settings');

        settingsStore.put({
          id: 'app',
          clipLength: 20,
          randomStart: true,
          searxngUrl: '',
          youtubeApiKey: '',
          wikiLang: 'en',
          paper: 'a4',
          cropMarks: true,
          lang: 'en',
        });

        tracksStore.clear();
        catsStore.clear();

        const sampleTracks = [
          { id: 't1', title: 'Take On Me', artist: 'a-ha', year: 1985, yearSource: 'musicbrainz', deezerId: 101, previewUrl: 'https://example.com/1.mp3', previewSource: 'deezer' },
          { id: 't2', title: 'Smells Like Teen Spirit', artist: 'Nirvana', year: 1991, yearSource: 'musicbrainz', deezerId: 102, previewUrl: 'https://example.com/2.mp3', previewSource: 'deezer' },
          { id: 't3', title: 'Crazy in Love', artist: 'Beyonce', year: 2003, yearSource: 'musicbrainz', deezerId: 103, previewUrl: 'https://example.com/3.mp3', previewSource: 'deezer' },
          { id: 't4', title: 'Blinding Lights', artist: 'The Weeknd', year: 2019, yearSource: 'musicbrainz', deezerId: 104, previewUrl: 'https://example.com/4.mp3', previewSource: 'deezer' },
        ];
        for (const tr of sampleTracks) tracksStore.put(tr);

        const now = Date.now();
        for (let i = 0; i < count; i++) {
          catsStore.put({
            id: `deck-${i + 1}`,
            name: `Party Deck #${i + 1}`,
            builtIn: false,
            trackIds: sampleTracks.map((t) => t.id),
            createdAt: now - i * 1000,
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => reject(tx.error);
      };
    });
  }, deckCount);
}

describe('UI/UX regression suite (mobile viewport)', () => {
  let server: ViteDevServer;
  let browser: Browser;
  let baseUrl: string;

  beforeAll(async () => {
    server = await createServer({
      server: { host: '127.0.0.1', port: 0, strictPort: false },
      logLevel: 'silent',
    });
    await server.listen();
    const addr = server.httpServer?.address();
    const port = typeof addr === 'object' && addr ? addr.port : 5173;
    baseUrl = server.resolvedUrls?.local[0]?.replace(/\/$/, '') ?? `http://127.0.0.1:${port}`;

    const executablePath = findBrowserExecutable();
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
  }, 30000);

  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  async function openApp(hashPath = '/', viewport = MOBILE_VIEWPORT, seedCount = 8): Promise<Page> {
    const context = await browser.newContext({ viewport, locale: 'en-US' });
    const page = await context.newPage();
    await page.addInitScript(() => {
      localStorage.setItem('songster.lang', 'en');
    });
    // Open root once so Dexie initializes its schema cleanly, then seed if requested.
    await page.goto(`${baseUrl}/#/`, { waitUntil: 'networkidle' });
    if (seedCount > 0) {
      await seedDecks(page, seedCount);
    }
    await page.goto(`${baseUrl}/#${hashPath}`, { waitUntil: 'networkidle' });
    await page.reload({ waitUntil: 'networkidle' });
    return page;
  }

  it('1. Home page is not bloated with inline options form controls', async () => {
    const page = await openApp('/');
    try {
      // Options (clip slider, year inputs, era presets) should NOT clutter the main Home page inline.
      const inlineRangeSliders = await page.locator('input[type="range"]').count();
      const inlineNumericInputs = await page.locator('input[inputmode="numeric"]').count();
      expect(inlineRangeSliders).toBe(0);
      expect(inlineNumericInputs).toBe(0);
    } finally {
      await page.context().close();
    }
  });

  it('2. Home page displays the spinning NeonRings animation hero even when decks exist', async () => {
    const page = await openApp('/');
    try {
      const heroRing = await page.evaluate(() => {
        const svgs = [...document.querySelectorAll('main svg')];
        for (const svg of svgs) {
          const circle = svg.querySelector('circle.spin-a');
          if (!circle) continue;
          const wrapper = svg.parentElement;
          const rect = svg.getBoundingClientRect();
          const style = getComputedStyle(circle);
          return {
            width: rect.width,
            height: rect.height,
            pausedClass: wrapper?.classList.contains('paused') ?? false,
            playState: style.animationPlayState,
          };
        }
        return null;
      });
      expect(heroRing).not.toBeNull();
      expect(heroRing!.width).toBeGreaterThanOrEqual(110);
      expect(heroRing!.pausedClass).toBe(false);
      expect(heroRing!.playState).toBe('running');
    } finally {
      await page.context().close();
    }
  });

  it('3. Start game and Options trigger stay above the fold without scrolling even with many decks', async () => {
    const page = await openApp('/', MOBILE_VIEWPORT, 10);
    try {
      const startBtn = page.getByRole('button', { name: /Start game/i });
      const optionsBtn = page.getByRole('button', { name: /Options|Game options/i });

      await expect(startBtn.isVisible()).resolves.toBe(true);
      await expect(optionsBtn.isVisible()).resolves.toBe(true);

      const navBox = await page.locator('nav').boundingBox();
      const startBox = await startBtn.boundingBox();
      const optBox = await optionsBtn.boundingBox();

      expect(startBox).not.toBeNull();
      expect(optBox).not.toBeNull();
      const safeBottom = navBox ? navBox.y : MOBILE_VIEWPORT.height;
      // Both Start game and Options must sit fully visible above the bottom nav at scrollY = 0
      expect(startBox!.y).toBeGreaterThanOrEqual(0);
      expect(startBox!.y + startBox!.height).toBeLessThanOrEqual(safeBottom);
      expect(optBox!.y).toBeGreaterThanOrEqual(0);
      expect(optBox!.y + optBox!.height).toBeLessThanOrEqual(safeBottom);
    } finally {
      await page.context().close();
    }
  });

  it('4. Starter packs appear at the top of the Decks screen above Your decks', async () => {
    const page = await openApp('/categories', MOBILE_VIEWPORT, 6);
    try {
      const starterHeading = page.getByRole('heading', { name: /Starter packs/i });
      const yourDecksHeading = page.getByRole('heading', { name: /Your decks/i });

      const starterBox = await starterHeading.boundingBox();
      const yourBox = await yourDecksHeading.boundingBox();

      expect(starterBox).not.toBeNull();
      expect(yourBox).not.toBeNull();
      expect(starterBox!.y).toBeLessThan(yourBox!.y);
    } finally {
      await page.context().close();
    }
  });

  it('5. Playing game screen fits the entire UI including Next song / Skip with zero scrolling', async () => {
    // Realistic mobile Safari / Chrome usable viewport height (with URL bar + toolbar)
    const page = await openApp('/', { width: 390, height: 600 }, 4);
    try {
      await page.getByRole('button', { name: /Start game/i }).click();
      await page.waitForURL(/#\/play\/game/);

      const skipBtn = page.getByRole('button', { name: /Skip song|Next song/i });
      await skipBtn.waitFor({ state: 'visible' });

      const metrics = await page.evaluate(() => {
        const btn = [...document.querySelectorAll('button')].find((b) => /Skip song|Next song/i.test(b.textContent ?? ''));
        const rect = btn?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          scrollHeight: document.documentElement.scrollHeight,
          btnTop: rect?.top ?? -1,
          btnBottom: rect?.bottom ?? 9999,
        };
      });

      expect(metrics.btnTop).toBeGreaterThanOrEqual(0);
      expect(metrics.btnBottom).toBeLessThanOrEqual(metrics.innerHeight);
      expect(metrics.scrollHeight).toBeLessThanOrEqual(metrics.innerHeight + 2);
    } finally {
      await page.context().close();
    }
  });

  it('6. Creating a new deck prevents mobile Safari/iOS zoom (viewport maximum-scale=1, touch-action, >=16px inputs, no autofocus, no horizontal overflow)', async () => {
    const page = await openApp('/categories/new', MOBILE_VIEWPORT, 2);
    try {
      const check = await page.evaluate(() => {
        const vp = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
        const bodyStyle = getComputedStyle(document.body);
        const activeTag = document.activeElement?.tagName ?? '';
        const fields = [...document.querySelectorAll('input:not([type="range"]):not([type="checkbox"]):not([type="file"]), select, textarea')];
        const tooSmall = fields
          .map((el) => ({
            tag: el.tagName,
            placeholder: el.getAttribute('placeholder') ?? '',
            fontSize: parseFloat(getComputedStyle(el).fontSize),
          }))
          .filter((f) => f.fontSize < 16);
        return {
          vp,
          touchAction: bodyStyle.touchAction,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          activeTag,
          tooSmall,
          fieldCount: fields.length,
        };
      });

      expect(check.vp).toMatch(/maximum-scale\s*=\s*1(\.0)?/);
      expect(check.touchAction).toBe('manipulation');
      expect(check.scrollWidth).toBeLessThanOrEqual(check.innerWidth);
      expect(check.activeTag).not.toBe('INPUT');
      expect(check.fieldCount).toBeGreaterThan(0);
      expect(check.tooSmall).toEqual([]);
    } finally {
      await page.context().close();
    }
  });

  it('7. Top bar is a full-width fixed opaque header without viewport-fit=cover (prevents iOS 26 Dynamic Island top blur)', async () => {
    const page = await openApp('/', MOBILE_VIEWPORT, 4);
    try {
      const headerInfo = await page.evaluate(() => {
        const header = document.querySelector('header');
        const hs = header ? getComputedStyle(header) : null;
        const bs = getComputedStyle(document.body);
        const rect = header?.getBoundingClientRect();
        const vp = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
        const statusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')?.getAttribute('content') ?? '';
        return {
          position: hs?.position ?? '',
          top: rect?.top ?? -1,
          left: rect?.left ?? -1,
          width: rect?.width ?? 0,
          innerWidth: window.innerWidth,
          backdropFilter: hs?.backdropFilter ?? '',
          webkitBackdropFilter: hs?.getPropertyValue('-webkit-backdrop-filter') ?? '',
          backgroundColor: hs?.backgroundColor ?? '',
          bodyPaddingTop: bs.paddingTop,
          vp,
          statusMeta,
        };
      });

      expect(headerInfo.position).toBe('fixed');
      expect(headerInfo.top).toBe(0);
      expect(headerInfo.left).toBe(0);
      expect(headerInfo.width).toBe(headerInfo.innerWidth);
      expect(headerInfo.bodyPaddingTop).toBe('0px');
      expect(headerInfo.backdropFilter).toBe('none');
      expect(headerInfo.webkitBackdropFilter === '' || headerInfo.webkitBackdropFilter === 'none').toBe(true);
      expect(headerInfo.backgroundColor).toBe('rgb(7, 7, 13)');
      expect(headerInfo.vp).not.toMatch(/viewport-fit\s*=\s*cover/i);
      expect(headerInfo.statusMeta).toBe('black');
    } finally {
      await page.context().close();
    }
  });

  it('8. Top and bottom viewport edges stay uniform ink color while scrolling (no colored edge gradients or fixed bg seams)', async () => {
    const page = await openApp('/', MOBILE_VIEWPORT, 8);
    try {
      const edgeStyles = await page.evaluate(() => {
        const htmlStyle = getComputedStyle(document.documentElement);
        const bodyStyle = getComputedStyle(document.body);
        // Check for any fixed full-viewport gradient overlay washing across the top/bottom edges
        const fixedOverlays = [...document.querySelectorAll('div')].filter((el) => {
          const s = getComputedStyle(el);
          return s.position === 'fixed' && s.pointerEvents === 'none' && s.backgroundImage.includes('gradient');
        }).length;
        return {
          htmlBg: htmlStyle.backgroundColor,
          bodyBg: bodyStyle.backgroundColor,
          bodyBgImage: bodyStyle.backgroundImage,
          bodyBgAttachment: bodyStyle.backgroundAttachment,
          fixedOverlays,
        };
      });

      expect(edgeStyles.htmlBg).toBe('rgb(7, 7, 13)');
      expect(edgeStyles.bodyBg).toBe('rgb(7, 7, 13)');
      expect(edgeStyles.bodyBgImage).toBe('none');
      expect(edgeStyles.bodyBgAttachment).not.toBe('fixed');
      expect(edgeStyles.fixedOverlays).toBe(0);
    } finally {
      await page.context().close();
    }
  });

  it('9. Decks section places Search & merge playlists at the very top of the page above Starter packs', async () => {
    const page = await openApp('/categories', MOBILE_VIEWPORT, 4);
    try {
      const searchMergeLink = page.locator('main').getByRole('link', { name: /Search & merge playlists/i });
      const starterHeading = page.getByRole('heading', { name: /Starter packs/i });

      const linkBox = await searchMergeLink.boundingBox();
      const starterBox = await starterHeading.boundingBox();

      expect(linkBox).not.toBeNull();
      expect(starterBox).not.toBeNull();
      // Search & merge CTA must sit at the top of Decks, above Starter packs and above the fold
      expect(linkBox!.y).toBeLessThan(starterBox!.y);
      expect(linkBox!.y + linkBox!.height).toBeLessThan(220);
    } finally {
      await page.context().close();
    }
  });

  it('10. Adding playlists on New Deck puts the Mix/Configure action in the fixed top bar instead of a bottom floating bar', async () => {
    const page = await openApp('/categories/new', MOBILE_VIEWPORT, 2);
    try {
      // Mock Deezer JSONP playlist lookup so adding a playlist works deterministically offline
      await page.route(/api\.deezer\.com\/playlist\/12345/, async (route) => {
        const url = new URL(route.request().url());
        const cb = url.searchParams.get('callback');
        const payload = JSON.stringify({
          id: 12345,
          title: '90s Party Classics',
          nb_tracks: 42,
          fans: 1200,
          user: { name: 'Curator' },
        });
        await route.fulfill({
          status: 200,
          contentType: cb ? 'application/javascript' : 'application/json',
          body: cb ? `${cb}(${payload});` : payload,
        });
      });

      const searchInput = page.locator('input[placeholder*="Anime"], input[placeholder*="Polskie"]').first();
      await searchInput.fill('https://www.deezer.com/playlist/12345');
      await page.getByRole('button', { name: /^Search$/i }).click();

      // The Mix action appears right in the fixed top <header> (zero scrolling, no bottom floating bar)
      const headerAction = page.locator('header').getByRole('button', { name: /Merge mix|Mix|Configure/i });
      await headerAction.waitFor({ state: 'visible' });
      const box = await headerAction.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeLessThan(70);

      // Clicking the top header action opens the Configure & Build sheet immediately
      await headerAction.click();
      await expect(page.getByRole('dialog').isVisible()).resolves.toBe(true);
    } finally {
      await page.context().close();
    }
  });

  it('11. Deck settings sheet opens right inside the current viewport at any scroll position (not trapped at bottom of tall page)', async () => {
    const page = await openApp('/categories/new', MOBILE_VIEWPORT, 2);
    try {
      await page.route(/api\.deezer\.com\/playlist\/12345/, async (route) => {
        const url = new URL(route.request().url());
        const cb = url.searchParams.get('callback');
        const payload = JSON.stringify({
          id: 12345,
          title: '90s Party Classics',
          nb_tracks: 42,
          fans: 1200,
          user: { name: 'Curator' },
        });
        await route.fulfill({
          status: 200,
          contentType: cb ? 'application/javascript' : 'application/json',
          body: cb ? `${cb}(${payload});` : payload,
        });
      });

      const searchInput = page.locator('input[placeholder*="Anime"], input[placeholder*="Polskie"]').first();
      await searchInput.fill('https://www.deezer.com/playlist/12345');
      await page.getByRole('button', { name: /^Search$/i }).click();

      const headerAction = page.locator('header').getByRole('button', { name: /Merge mix|Mix|Configure/i });
      await headerAction.waitFor({ state: 'visible' });

      // Simulate a tall search results page (2400px tall) scrolled partway down
      await page.evaluate(() => {
        const spacer = document.createElement('div');
        spacer.style.height = '2200px';
        document.querySelector('main > div')?.appendChild(spacer);
        window.scrollTo(0, 600);
      });

      await headerAction.click();

      const sheetMetrics = await page.evaluate(async () => {
        const dialog = document.querySelector('[role="dialog"]');
        const panel = dialog?.firstElementChild as HTMLElement | null;
        if (panel) {
          await Promise.all(panel.getAnimations().map((a) => a.finished.catch(() => {})));
        }
        const rect = panel?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          top: rect?.top ?? -1,
          bottom: rect?.bottom ?? 9999,
          height: rect?.height ?? 0,
        };
      });

      // The Deck settings panel MUST sit inside the current visible viewport (0..innerHeight)
      expect(sheetMetrics.height).toBeGreaterThan(100);
      expect(sheetMetrics.top).toBeGreaterThanOrEqual(0);
      expect(sheetMetrics.bottom).toBeLessThanOrEqual(sheetMetrics.innerHeight + 2);
    } finally {
      await page.context().close();
    }
  });

  it('12. Large playlist (>250 tracks) allows selecting All songs or raising max songs above 250', async () => {
    const page = await openApp('/categories/new', MOBILE_VIEWPORT, 2);
    try {
      await page.route(/api\.deezer\.com\/playlist\/54321/, async (route) => {
        const url = new URL(route.request().url());
        const cb = url.searchParams.get('callback');
        const payload = JSON.stringify({
          id: 54321,
          title: 'Mega 420 Hits',
          nb_tracks: 420,
          fans: 5000,
          user: { name: 'Curator' },
        });
        await route.fulfill({
          status: 200,
          contentType: cb ? 'application/javascript' : 'application/json',
          body: cb ? `${cb}(${payload});` : payload,
        });
      });

      const searchInput = page.locator('input[placeholder*="Anime"], input[placeholder*="Polskie"]').first();
      await searchInput.fill('https://www.deezer.com/playlist/54321');
      await page.getByRole('button', { name: /^Search$/i }).click();

      const headerAction = page.locator('header').getByRole('button', { name: /Merge mix|Mix|Configure/i });
      await headerAction.waitFor({ state: 'visible' });
      await headerAction.click();

      const dialog = page.getByRole('dialog');
      await dialog.waitFor({ state: 'visible' });

      // Slider max expands to match the 420-track playlist (not stuck at 250)
      const slider = dialog.locator('input[type="range"]');
      await expect(slider.getAttribute('max')).resolves.toBe('420');

      // Clicking "All songs" switches to unlimited mode showing All (~420) and hides the cap slider
      const allBtn = dialog.getByRole('button', { name: /All songs/i });
      await allBtn.click();
      await expect(dialog.getByRole('button', { name: /All \(~420\)/i }).getAttribute('aria-pressed')).resolves.toBe('true');
      await expect(slider.count()).resolves.toBe(0);
    } finally {
      await page.context().close();
    }
  });
});
