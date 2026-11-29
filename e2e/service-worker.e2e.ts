import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

/**
 * The offline cache is what a returning visitor gets, and it is invisible to the
 * unit tests, which never open a page. SokeriReport is a single-page app, so the
 * rules that matter are:
 *
 *  - the cached shell stays the app: a cache-busting query string must not add a
 *    second copy of it, and a failed navigation must not replace it;
 *  - the app still opens with no network at all.
 */

const CACHE_PREFIX = 'sokerireport-shell-';
const BASE_PATH = '/SokeriReport/';

/** This app's shell cache entries, as { path, search }. */
function readCache(page: Page) {
  return page.evaluate(async (prefix) => {
    const entries: { path: string; search: string }[] = [];
    for (const key of (await caches.keys()).filter((name) => name.startsWith(prefix))) {
      const cache = await caches.open(key);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        entries.push({ path: url.pathname, search: url.search });
      }
    }
    return entries;
  }, CACHE_PREFIX);
}

/** The cached body of one path, or null. */
function cachedText(page: Page, path: string) {
  return page.evaluate(async (target) => {
    const response = await caches.match(new URL(target, location.origin).href);
    return response ? response.text() : null;
  }, path);
}

/** Opens the site and waits until the worker controls the page. */
async function activateWorker(page: Page) {
  await page.goto(BASE_PATH);
  await page.evaluate(async (swPath) => {
    await navigator.serviceWorker.register(swPath);
    await navigator.serviceWorker.ready;
  }, `${BASE_PATH}sw.js`);
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
}

test('the app still opens when the network is gone', async ({ page, context }) => {
  await activateWorker(page);
  await expect(page.locator('#root')).not.toBeEmpty();

  expect(await cachedText(page, BASE_PATH)).toContain('id="root"');

  await context.setOffline(true);
  try {
    const response = await page.reload();
    expect(response?.status()).toBe(200);
    await expect(page.locator('#root')).not.toBeEmpty();
    await expect(page).toHaveTitle(/SokeriReport/);
  } finally {
    await context.setOffline(false);
  }
});

test('a cache-busting query string does not duplicate the shell', async ({ page }) => {
  await activateWorker(page);

  await page.goto(`${BASE_PATH}?v=one`);
  await page.goto(`${BASE_PATH}?v=two`);

  const cached = await readCache(page);
  expect(cached.filter((entry) => entry.path === BASE_PATH).length).toBe(1);
  expect(cached.filter((entry) => entry.search !== '')).toEqual([]);
});

test('with no network, a navigation still opens the app from the cached shell', async ({ page, context }) => {
  await activateWorker(page);
  expect(await cachedText(page, BASE_PATH)).toContain('id="root"');

  await context.setOffline(true);
  try {
    const response = await page.goto(`${BASE_PATH}?from=offline`);
    expect(response?.status()).toBe(200);
    await expect(page.locator('#root')).not.toBeEmpty();
  } finally {
    await context.setOffline(false);
  }
});

/**
 * The app is only offline-complete if the parsers are offline too. The PDF path
 * is lazy: pdf.js itself (a 0.5 MB chunk) and its worker (1.3 MB) are fetched
 * the first time a PDF is opened, and a build-time precache list is what keeps a
 * first visit that never opened a PDF from breaking here. The WASM decoders in
 * pdfjs-dist are not used for text extraction and Vite emits none of them.
 */

const FIXTURES = path.resolve('test/fixtures');

/** Uploads a file through the landing drop zone and waits for the report. */
async function importFile(page: Page, file: string) {
  await page.locator('.dropzone input[type="file"]').setInputFiles(file);
  await expect(page.locator('.report-title')).toBeVisible();
  await expect(page.getByText('Could not analyze the file.')).toHaveCount(0);
}

test('every asset the build ships is cached, including the pdf.js worker', async ({ page, request }) => {
  await activateWorker(page);

  // The page's CSP sets connect-src 'none', so the manifest is read over HTTP by
  // the test rather than by the app.
  const response = await request.get(new URL('sw-assets.json', page.url()).href);
  expect(response.ok(), 'the build must publish sw-assets.json').toBe(true);
  const manifest = (await response.json()) as string[];

  const cached = (await readCache(page)).map((entry) => entry.path.slice(BASE_PATH.length));
  for (const asset of manifest) expect(cached).toContain(asset);

  expect(manifest.some((asset) => /pdf\.worker\.min-.*\.mjs$/.test(asset))).toBe(true);
  expect(manifest.some((asset) => /parse\.worker-.*\.js$/.test(asset))).toBe(true);
});

test('a PDF still imports with the network gone', async ({ page, context }) => {
  await activateWorker(page);

  await context.setOffline(true);
  try {
    const response = await page.reload();
    expect(response?.status()).toBe(200);

    await importFile(page, path.join(FIXTURES, 'pdf', 'libreview-readings.pdf'));
    await expect(page.getByText('Time in range (TIR)')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});

test('a CSV still imports with the network gone', async ({ page, context }) => {
  await activateWorker(page);

  await context.setOffline(true);
  try {
    const response = await page.reload();
    expect(response?.status()).toBe(200);

    await importFile(page, path.join(FIXTURES, 'dexcom-clarity.csv'));
    await expect(page.getByText('Time in range (TIR)')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
});
