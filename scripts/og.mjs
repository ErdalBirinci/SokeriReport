/* Render the social card to public/og.png.
   Run: npm run og

   Text in a generated image is unreliable, so the card is a real HTML page that
   Chromium screenshots at the 1200×630 size social previews expect. */
import { chromium } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const card = pathToFileURL(resolve(import.meta.dirname, 'og-card.html')).href;
const out = resolve(import.meta.dirname, '..', 'public', 'og.png');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(card);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.screenshot({ path: out });
} finally {
  await browser.close();
}

console.log(`wrote ${out}`);
