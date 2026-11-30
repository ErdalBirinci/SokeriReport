import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * Asset names are hashed by the build, so the service worker cannot list them
 * itself: pdf.js and its worker are lazy imports that never appear in
 * index.html, and a visitor who opens a PDF offline after a first visit that
 * never needed one would hit a missing chunk. Publish the built asset list next
 * to the worker and let it precache that.
 */
function offlinePrecacheManifest(): Plugin {
  let outDir = 'dist';

  return {
    name: 'offline-precache-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = config.build.outDir;
    },
    async closeBundle() {
      const assetDir = join(outDir, 'assets');
      const files: string[] = [];
      const walk = async (dir: string): Promise<void> => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const full = join(dir, entry.name);
          if (entry.isDirectory()) await walk(full);
          else if (entry.isFile()) files.push(relative(outDir, full).split(sep).join('/'));
        }
      };

      try {
        await walk(assetDir);
      } catch {
        // A build without assets still gets an empty list, not a failed build.
      }
      files.sort();
      await writeFile(join(outDir, 'sw-assets.json'), `${JSON.stringify(files, null, 2)}\n`);
    },
  };
}

/**
 * The hub fetches this to show which build a visitor is looking at. Written from
 * package.json, so the number cannot drift from the one in the build.
 */
function statusFile(): Plugin {
  return {
    name: 'status-json',
    apply: 'build',
    async closeBundle() {
      const { version } = JSON.parse(await readFile('package.json', 'utf8'));
      await writeFile(
        join('dist', 'status.json'),
        `${JSON.stringify(
          {
            name: 'SokeriReport',
            title: 'SokeriReport',
            url: 'https://erdalbirinci.github.io/SokeriReport/',
            version,
          },
          null,
          2,
        )}\n`,
      );
    },
  };
}

export default defineConfig({
  base: '/SokeriReport/',
  plugins: [
    react(),
    offlinePrecacheManifest(),
    statusFile(),
    {
      name: 'inject-csp',
      apply: 'build',
      transformIndexHtml(html) {
        return {
          html,
          tags: [
            {
              tag: 'meta',
              attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
              injectTo: 'head-prepend',
            },
          ],
        };
      },
    },
  ],
  worker: {
    // parse.worker.ts dynamically imports the PDF extractor, which needs an ES
    // module worker (the IIFE default cannot code-split).
    format: 'es',
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
});
