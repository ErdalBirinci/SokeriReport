import type {
  CarbEntry,
  Dataset,
  InsulinDose,
  ParseDiagnostics,
  ParseOutcome,
  Reading,
  ReadingKind,
} from './types';

/**
 * The shared .sokeri.json envelope, version 1.1.
 *
 * Specification: https://github.com/ErdalBirinci/SokeriLabs/blob/main/docs/format/sokeri-format.md
 *
 * Export writes readings, meals and doses in the units the format fixes: mmol
 * for glucose, units for insulin, grams for carbohydrate, UTC timestamps. Import
 * accepts any 1.x envelope that carries readings; unknown arrays such as `sites`
 * are ignored, and invalid records are counted and skipped rather than trusted.
 */
export const SOKERI_FORMAT_VERSION = '1.1';
export const SOKERI_GENERATOR_VERSION = '1.1.0';

const MMOL_FACTOR = 18.0182;
const VERSION = /^1\.\d+$/;

type JsonRecord = Record<string, unknown>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const round = (value: number, digits: number): number => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

const iso = (t: number): string => new Date(t).toISOString();

const fail = (error: string, notes: string[] = []): ParseOutcome => ({
  ok: false,
  error,
  diagnostics: {
    rows: 0,
    dates: 0,
    values: 0,
    kept: 0,
    removed: [],
    notes,
  },
});

/** Write the dataset as a .sokeri.json envelope. Times are UTC, glucose mmol. */
export function buildSokeriEnvelope(dataset: Dataset, now: Date = new Date()): JsonRecord {
  const readings = dataset.readings.map((reading) => ({
    at: iso(reading.t),
    mmol: round(reading.v / MMOL_FACTOR, 2),
    source: reading.kind,
  }));
  const meals = dataset.carbs.map((entry) => ({
    at: iso(entry.t),
    carbsG: round(entry.grams, 1),
  }));
  const doses = dataset.insulin.map((dose) => ({
    at: iso(dose.t),
    units: round(dose.units, 2),
    kind: dose.kind === 'rapid' ? 'bolus' : 'basal',
  }));

  return {
    format: 'sokeri',
    version: SOKERI_FORMAT_VERSION,
    generator: { tool: 'sokerireport', version: SOKERI_GENERATOR_VERSION },
    exportedAt: now.toISOString(),
    units: { glucose: 'mmol/L', insulin: 'U', carbohydrate: 'g', ketones: 'mmol/L' },
    subject: { type: 'self', timeZone: 'UTC' },
    readings,
    meals,
    doses,
    cycles: [],
    notes: [],
  };
}

/** A filename built from the date, never from the patient or the source file. */
export function sokeriFileName(now: Date = new Date()): string {
  return `sokeri-report-${now.toISOString().slice(0, 10)}.sokeri.json`;
}

function recordTime(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value.trim()) && !value.includes('T')) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Read a .sokeri.json envelope (version 1.x) into a Dataset for the report. */
export function parseSokeriEnvelope(value: unknown, fileName: string): ParseOutcome {
  if (!isRecord(value)) {
    return fail('The .sokeri.json file must contain a JSON object.');
  }
  if (value.format !== 'sokeri') {
    return fail('This file is not a .sokeri.json envelope (format must be "sokeri").');
  }
  const version = typeof value.version === 'string' ? value.version : '';
  if (!VERSION.test(version)) {
    return fail(`Unsupported .sokeri.json version "${version || 'none'}"; this reader understands 1.x.`);
  }
  if (!Array.isArray(value.readings)) {
    return fail('The .sokeri.json file has no readings array.');
  }

  const rawReadings = value.readings;
  const rawMeals = Array.isArray(value.meals) ? value.meals : [];
  const rawDoses = Array.isArray(value.doses) ? value.doses : [];
  const notes: string[] = [];
  if (!Array.isArray(value.meals) || !Array.isArray(value.doses)) {
    notes.push('The file has no meals or doses array; those lists were read as empty.');
  }
  if (Array.isArray(value.sites) && value.sites.length > 0) {
    notes.push('The file has site records (sites); SokeriReport does not use them.');
  }

  const readings: Reading[] = [];
  let skippedReadings = 0;
  for (const raw of rawReadings) {
    if (!isRecord(raw)) {
      skippedReadings += 1;
      continue;
    }
    const t = recordTime(raw.at);
    const mmol = raw.mmol;
    if (t === null || typeof mmol !== 'number' || !Number.isFinite(mmol) || mmol <= 0 || mmol > 60) {
      skippedReadings += 1;
      continue;
    }
    const kind: ReadingKind = raw.source === 'scan' || raw.source === 'bg' ? raw.source : 'cgm';
    readings.push({ t, v: mmol * MMOL_FACTOR, kind });
  }

  const carbs: CarbEntry[] = [];
  let skippedMeals = 0;
  for (const raw of rawMeals) {
    if (!isRecord(raw)) {
      skippedMeals += 1;
      continue;
    }
    const t = recordTime(raw.at);
    const grams = raw.carbsG;
    if (t === null || typeof grams !== 'number' || !Number.isFinite(grams) || grams < 0 || grams > 2000) {
      skippedMeals += 1;
      continue;
    }
    carbs.push({ t, grams });
  }

  const insulin: InsulinDose[] = [];
  let skippedDoses = 0;
  for (const raw of rawDoses) {
    if (!isRecord(raw)) {
      skippedDoses += 1;
      continue;
    }
    const t = recordTime(raw.at);
    const units = raw.units;
    if (
      t === null ||
      typeof units !== 'number' ||
      !Number.isFinite(units) ||
      units <= 0 ||
      units > 200 ||
      !['basal', 'bolus', 'correction'].includes(String(raw.kind))
    ) {
      skippedDoses += 1;
      continue;
    }
    insulin.push({ t, units, kind: raw.kind === 'basal' ? 'long' : 'rapid' });
  }

  if (readings.length === 0) {
    return {
      ok: false,
      error: 'The .sokeri.json file contains no valid glucose readings.',
      diagnostics: {
        rows: rawReadings.length + rawMeals.length + rawDoses.length,
        dates: 0,
        values: 0,
        kept: 0,
        removed: skippedReadings ? [{ label: '.sokeri.json readings that were invalid', count: skippedReadings }] : [],
        notes: [...notes, 'A reading needs an ISO 8601 timestamp (at) and mmol between 0 and 60.'],
      },
    };
  }

  readings.sort((a, b) => a.t - b.t);
  carbs.sort((a, b) => a.t - b.t);
  insulin.sort((a, b) => a.t - b.t);

  const warnings: string[] = [];
  const removed: ParseDiagnostics['removed'] = [];
  if (skippedReadings) removed.push({ label: '.sokeri.json readings without a valid time or mmol', count: skippedReadings });
  if (skippedMeals) removed.push({ label: '.sokeri.json meals without a valid time or carbsG', count: skippedMeals });
  if (skippedDoses) removed.push({ label: '.sokeri.json doses without a valid time, units or kind', count: skippedDoses });
  if (removed.length) {
    warnings.push(
      `Ignored ${removed.map((entry) => `${entry.count} ${entry.label}`).join('; ')}.`,
    );
  }
  warnings.push(...notes);

  const dataset: Dataset = {
    readings,
    insulin,
    carbs,
    meta: {
      source: 'Sokeri JSON',
      fileName,
      unit: 'mmol/L',
      date: {
        order: 'DMY',
        source: 'default',
        ambiguous: 0,
        examples: [],
        conflict: false,
        uncertain: false,
      },
      time: { absolute: true, utc: true },
    },
  };

  return {
    ok: true,
    dataset,
    warnings,
    diagnostics: {
      rows: rawReadings.length + rawMeals.length + rawDoses.length,
      dates: readings.length + carbs.length + insulin.length,
      values: readings.length,
      kept: readings.length,
      removed,
      notes: [`Read as .sokeri.json version ${version}; glucose converted from mmol/L to mg/dL for the report.`],
    },
  };
}
