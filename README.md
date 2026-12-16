# SokeriReport

**A glycemic control report that never leaves the browser.** Import a LibreView, Dexcom Clarity or
Nightscout export and print the one-page summary you take to an appointment — no account, no upload,
no server.

[![Deploy GitHub Pages](https://github.com/ErdalBirinci/SokeriReport/actions/workflows/pages.yml/badge.svg)](https://github.com/ErdalBirinci/SokeriReport/actions/workflows/pages.yml)
![No account](https://img.shields.io/badge/account-none-0d9488)
![Data stays local](https://img.shields.io/badge/data-never%20uploaded-0d9488)
![License: MIT](https://img.shields.io/badge/license-MIT-0d9488)

**[Open SokeriReport →](https://erdalbirinci.github.io/SokeriReport/)**

---

## What it does

- **Reads the exports you already have.** CSV, TSV and JSON from LibreView, Dexcom Clarity and
  Nightscout, plus clinic PDFs (parsed in a worker, never uploaded).
- **One page, A4, for the appointment.** Time in range, average, GMI, CV, hypoglycemia hours, dawn
  phenomenon and a day-by-day profile, laid out to print or save as PDF in one page. Long summaries
  are set in two columns or scaled, and the app tells you when it cannot fit.
- **Compares two exports.** Load the previous file beside the current one to see what moved.
- **Receipt for every import.** Rows read, rows skipped, duplicates, a date-order warning when the
  format is ambiguous, and manual exclusion of individual readings.
- **Anonymised printing.** Turning on anonymise redacts filenames from warnings and keeps your name
  and note out of the printed summary; the PDF filename is built from the dates, not the patient.
- **Encrypted local archive.** Save a report in the browser under a passphrase (PBKDF2 + AES-GCM) and
  reopen it later without keeping the original export around.
- **Shared `.sokeri.json` envelope.** Import a `.sokeri.json` file from another Sokeri tool (its
  readings, meals and doses are read; site records are ignored with a note), and export the current
  report through **More → Export .sokeri.json** in format version 1.1, the open format specified at
  https://github.com/ErdalBirinci/SokeriLabs/blob/main/docs/format/sokeri-format.md.
- **Sample data.** `Try with sample data` loads 90 synthetic days, so the report can be seen before
  any real file is opened.

SokeriReport is **not a medical device** and **not a dosing calculator**. It describes the readings in
a file; decisions belong to the person and their diabetes team.

## Privacy

There is no backend. The page is a static Vite build served from GitHub Pages, the CSP is
`connect-src 'none'`, and nothing is sent anywhere: files are parsed in the tab, the archive lives in
IndexedDB, and only the print and display preferences are stored in `localStorage`. Sharing a file
uses the Web Share Target API through a cache entry the app deletes as soon as it reads it.

## Run it

```bash
npm install
npm run dev        # http://127.0.0.1:5173
npm run build      # tsc --noEmit && vite build, base /SokeriReport/
npm run preview    # serve the production build
npm test           # bun test — the suite is written for Bun's runner
```

Deployment: every push to `main` runs `.github/workflows/pages.yml`, which installs with
`bun install --frozen-lockfile`, builds, and publishes `dist/` to GitHub Pages.

## Tests

`test/` holds the unit and corpus tests (`bun test`): metric maths, period slicing, comparison,
date-order detection, import diagnostics, CSV/JSON parsing, the PDF extractor against a corpus of
clinic files, the archive format, and the A4 print layout. Fixtures live in `test/fixtures`.

## Project structure

```
src/
├── App.tsx                 state, file handling, print preflight
├── components/             landing, report, comparison, archive, print dialogs
└── lib/                    parse, metrics, period, summary, archive, sokeri envelope, print fit
test/                       unit, corpus and layout tests
public/                     manifest, icons, service worker
.github/workflows/          Pages deploy and the A4 print check
```

## Licence

MIT — see [LICENSE](LICENSE).
