import { describe, expect, test } from 'bun:test';
import { parseFile } from '../src/lib/parse';
import {
  buildSokeriEnvelope,
  parseSokeriEnvelope,
  sokeriFileName,
  SOKERI_FORMAT_VERSION,
} from '../src/lib/sokeri';
import type { Dataset } from '../src/lib/types';

const dataset = (): Dataset => ({
  readings: [
    { t: Date.UTC(2026, 11, 14, 7, 12), v: 108, kind: 'cgm' },
    { t: Date.UTC(2026, 11, 14, 7, 27), v: 90.091, kind: 'scan' },
  ],
  insulin: [
    { t: Date.UTC(2026, 11, 14, 7, 40), units: 4.5, kind: 'rapid' },
    { t: Date.UTC(2026, 11, 13, 22, 0), units: 12, kind: 'long' },
  ],
  carbs: [{ t: Date.UTC(2026, 11, 14, 7, 35), grams: 62 }],
  meta: {
    source: 'LibreView',
    fileName: 'original.csv',
    unit: 'mg/dL',
    date: {
      order: 'DMY',
      source: 'detected',
      ambiguous: 0,
      examples: [],
      conflict: false,
      uncertain: false,
    },
    time: { absolute: false, utc: false },
  },
});

describe('.sokeri.json envelope', () => {
  test('export writes format 1.1 with mmol readings, meals and mapped doses', () => {
    const envelope = buildSokeriEnvelope(dataset(), new Date('2026-12-15T09:30:00Z'));
    expect(envelope.format).toBe('sokeri');
    expect(envelope.version).toBe(SOKERI_FORMAT_VERSION);
    expect(envelope.generator).toEqual({ tool: 'sokerireport', version: '1.1.0' });
    expect(envelope.exportedAt).toBe('2026-12-15T09:30:00.000Z');
    expect(envelope.units).toEqual({ glucose: 'mmol/L', insulin: 'U', carbohydrate: 'g', ketones: 'mmol/L' });
    expect(envelope.subject).toEqual({ type: 'self', timeZone: 'UTC' });
    expect(envelope.cycles).toEqual([]);
    expect(envelope.notes).toEqual([]);

    const readings = envelope.readings as Array<Record<string, unknown>>;
    expect(readings).toHaveLength(2);
    expect(readings[0]).toEqual({ at: '2026-12-14T07:12:00.000Z', mmol: 5.99, source: 'cgm' });
    expect(readings[1].source).toBe('scan');

    const meals = envelope.meals as Array<Record<string, unknown>>;
    expect(meals).toEqual([{ at: '2026-12-14T07:35:00.000Z', carbsG: 62 }]);

    const doses = envelope.doses as Array<Record<string, unknown>>;
    expect(doses.find((dose) => dose.units === 4.5)).toMatchObject({ kind: 'bolus' });
    expect(doses.find((dose) => dose.units === 12)).toMatchObject({ kind: 'basal' });
    // No patient or source filename leaves the device in the envelope.
    expect(JSON.stringify(envelope)).not.toContain('original.csv');
  });

  test('import reads the exported envelope back with the same numbers', () => {
    const source = dataset();
    const envelope = buildSokeriEnvelope(source, new Date('2026-12-15T09:30:00Z'));
    const outcome = parseSokeriEnvelope(envelope, 'roundtrip.sokeri.json');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || !('dataset' in outcome)) throw new Error('expected a dataset');

    expect(outcome.dataset.readings).toHaveLength(2);
    expect(outcome.dataset.readings[0].t).toBe(source.readings[0].t);
    expect(outcome.dataset.readings[0].v).toBeCloseTo(108, 0);
    expect(outcome.dataset.readings[0].kind).toBe('cgm');
    expect(outcome.dataset.readings[1].kind).toBe('scan');
    expect(outcome.dataset.meta.source).toBe('Sokeri JSON');
    expect(outcome.dataset.meta.fileName).toBe('roundtrip.sokeri.json');
    expect(outcome.dataset.meta.unit).toBe('mmol/L');

    expect(outcome.dataset.carbs).toEqual(source.carbs);
    expect(outcome.dataset.insulin).toHaveLength(2);
    expect(outcome.dataset.insulin.find((dose) => dose.kind === 'rapid')?.units).toBe(4.5);
    expect(outcome.dataset.insulin.find((dose) => dose.kind === 'long')?.units).toBe(12);
    expect(outcome.warnings).toEqual([]);
    expect(outcome.diagnostics?.kept).toBe(2);
    expect(outcome.diagnostics?.notes[0]).toContain('.sokeri.json version 1.1');
  });

  test('import rejects a wrong envelope, version or a file without readings', () => {
    const missingFormat = parseSokeriEnvelope({ version: '1.1', readings: [] }, 'x.sokeri.json');
    expect(missingFormat.ok).toBe(false);
    if (!missingFormat.ok) expect(missingFormat.error).toContain('format must be "sokeri"');

    const wrongVersion = parseSokeriEnvelope(
      { format: 'sokeri', version: '2.0', readings: [{ at: '2026-12-14T07:12:00Z', mmol: 6 }] },
      'x.sokeri.json',
    );
    expect(wrongVersion.ok).toBe(false);
    if (!wrongVersion.ok) expect(wrongVersion.error).toContain('Unsupported .sokeri.json version');

    const noArray = parseSokeriEnvelope({ format: 'sokeri', version: '1.1' }, 'x.sokeri.json');
    expect(noArray.ok).toBe(false);

    const noReadings = parseSokeriEnvelope(
      { format: 'sokeri', version: '1.1', readings: [], meals: [{ at: '2026-12-14T07:35:00Z', carbsG: 30 }] },
      'x.sokeri.json',
    );
    expect(noReadings.ok).toBe(false);
    if (!noReadings.ok) expect(noReadings.error).toContain('no valid glucose readings');
  });

  test('import skips invalid records, keeps their count and ignores sites', () => {
    const envelope = {
      format: 'sokeri',
      version: '1.1',
      readings: [
        { at: '2026-12-14T07:12:00Z', mmol: 6.4 },
        { at: '2026-12-14T07:27:00Z', mmol: 600 },
        { at: 'not-a-date', mmol: 6 },
        { at: '2026-12-14T07:40:00Z', mmol: 5 },
      ],
      meals: [
        { at: '2026-12-14T07:35:00Z', carbsG: 30 },
        { at: '2026-12-14T07:36:00Z', carbsG: -4 },
      ],
      doses: [
        { at: '2026-12-14T07:45:00Z', units: 3, kind: 'correction' },
        { at: '2026-12-14T07:46:00Z', units: 3, kind: 'guess' },
      ],
      sites: [{ device: 'sensor', zone: 'arm-r', at: '2026-12-14T08:00:00Z' }],
    };
    const outcome = parseSokeriEnvelope(envelope, 'mixed.sokeri.json');
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || !('dataset' in outcome)) throw new Error('expected a dataset');
    expect(outcome.dataset.readings).toHaveLength(2);
    expect(outcome.dataset.readings[1].t).toBe(Date.parse('2026-12-14T07:40:00Z'));
    expect(outcome.dataset.carbs).toHaveLength(1);
    expect(outcome.dataset.insulin).toHaveLength(1);
    expect(outcome.dataset.insulin[0].kind).toBe('rapid');
    expect(outcome.diagnostics?.removed.map((entry) => entry.count)).toEqual([2, 1, 1]);
    expect(outcome.warnings.join(' ')).toContain('site records');
  });

  test('parseFile reads a .sokeri.json file through the normal import path', async () => {
    const envelope = buildSokeriEnvelope(dataset(), new Date('2026-12-15T09:30:00Z'));
    const file = new File([JSON.stringify(envelope)], 'demo.sokeri.json', { type: 'application/json' });
    const outcome = await parseFile(file);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok || !('dataset' in outcome)) throw new Error('expected a dataset');
    expect(outcome.dataset.readings).toHaveLength(2);
    expect(outcome.dataset.meta.source).toBe('Sokeri JSON');
  });

  test('the export filename carries the date, not a name', () => {
    expect(sokeriFileName(new Date('2026-12-15T09:30:00Z'))).toBe('sokeri-report-2026-12-15.sokeri.json');
  });
});
