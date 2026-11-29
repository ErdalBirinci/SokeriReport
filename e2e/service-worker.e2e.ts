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
