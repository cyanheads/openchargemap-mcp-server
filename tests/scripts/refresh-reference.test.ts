/**
 * @fileoverview Offline regeneration from the OCM wire shape into a throwaway bundle.
 * @module tests/scripts/refresh-reference.test
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  REFERENCE_SNAPSHOT as bundle,
  REFERENCE_SNAPSHOT_DATE,
} from '@/data/ocm-reference-data.js';
import { refreshReference } from '../../scripts/refresh-reference.js';

const config = { apiKey: 'test-key', baseUrl: 'https://example.org/v3', referenceRefresh: false };
const original = await readFile('src/data/ocm-reference-data.ts', 'utf8');
const raw = {
  ConnectionTypes: bundle.connectiontypes,
  Operators: bundle.operators,
  UsageTypes: bundle.usagetypes,
  StatusTypes: bundle.statustypes,
  CurrentTypes: bundle.currenttypes,
  ChargerTypes: bundle.levels,
  Countries: bundle.countries,
};

let directory: string;
let destination: string;
const request = vi.fn<typeof fetch>();

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ocm-reference-'));
  destination = join(directory, 'bundle.ts');
  await writeFile(destination, original);
  vi.stubGlobal('fetch', request.mockReset());
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  await rm(directory, { recursive: true });
});

it('round-trips every bundled field, sorts by ID, drops extra fields and uses UTC', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T23:30:00-08:00'));
  const shuffled = Object.fromEntries(
    Object.entries(raw).map(([name, entries]) => [
      name,
      entries.toReversed().map((row) => ({ ...row, Extra: 'ignored' })),
    ]),
  );
  request.mockResolvedValueOnce(Response.json(shuffled)).mockResolvedValueOnce(Response.json(raw));
  const expected = original.replace(REFERENCE_SNAPSHOT_DATE, '2027-01-02');
  for (let run = 0; run < 2; run++) {
    await refreshReference(config, destination);
    expect(await readFile(destination, 'utf8')).toBe(expected);
  }
  expect(request).toHaveBeenCalledWith(
    'https://example.org/v3/referencedata?output=json',
    expect.objectContaining({ headers: { 'X-API-Key': 'test-key' } }),
  );
});

it('accepts additions, changed nonblank fields and unknown flags', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      ...raw,
      StatusTypes: [...raw.StatusTypes, { ID: 9001, Title: 'New status', IsOperational: null }],
      Operators: raw.Operators.map((row) =>
        row.ID === 2 ? { ...row, Title: 'Renamed', WebsiteURL: 'https://example.org' } : row,
      ),
    }),
  );
  await refreshReference(config, destination);
  const result = await readFile(destination, 'utf8');
  expect(result).toContain("ID: 9001, Title: 'New status', IsOperational: null");
  expect(result).toContain("ID: 2, Title: 'Renamed', WebsiteURL: 'https://example.org'");
});

it('keeps the bundle when the request fails before a response', async () => {
  request.mockRejectedValueOnce(new Error('offline'));
  await expect(refreshReference(config, destination)).rejects.toThrow('offline');
  expect(await readFile(destination, 'utf8')).toBe(original);
});

it.each([
  ['non-success', () => new Response(null, { status: 503 }), 'HTTP 503'],
  ['partial', () => new Response(null, { status: 206 }), 'HTTP 206'],
  ['invalid JSON', () => new Response('{'), SyntaxError],
  ['missing category', () => Response.json({ ...raw, Countries: undefined }), 'Countries'],
  ['empty category', () => Response.json({ ...raw, UsageTypes: [] }), 'UsageTypes'],
  [
    'duplicate',
    () => Response.json({ ...raw, StatusTypes: [...raw.StatusTypes, raw.StatusTypes[0]] }),
    'Duplicate StatusTypes ID 0',
  ],
  [
    'missing nullable field',
    () => Response.json({ ...raw, Operators: [{ ID: 0, Title: 'X' }] }),
    'Operators.0.WebsiteURL',
  ],
  [
    'blank title',
    () => Response.json({ ...raw, CurrentTypes: [{ ...raw.CurrentTypes[0], Title: '  ' }] }),
    'CurrentTypes.0.Title',
  ],
  [
    'bad ID',
    () => Response.json({ ...raw, Countries: [{ ...raw.Countries[0], ID: 1.5 }] }),
    'Countries.0.ID',
  ],
  [
    'bad ISO code',
    () => Response.json({ ...raw, Countries: [{ ...raw.Countries[0], ISOCode: '   ' }] }),
    'Countries.0.ISOCode',
  ],
  [
    'bad flag',
    () =>
      Response.json({
        ...raw,
        ChargerTypes: [{ ...raw.ChargerTypes[0], IsFastChargeCapable: 'false' }],
      }),
    'ChargerTypes.0.IsFastChargeCapable',
  ],
] as const)('leaves the file untouched on %s', async (_name, response, error) => {
  request.mockResolvedValueOnce(response());
  await expect(refreshReference(config, destination)).rejects.toThrow(error);
  expect(await readFile(destination, 'utf8')).toBe(original);
});

it('lists lost IDs and populated fields together even if counts hold steady', async () => {
  request.mockResolvedValueOnce(
    Response.json({
      ...raw,
      ConnectionTypes: raw.ConnectionTypes.map((row) =>
        row.ID === 0 ? { ...row, ID: 9001 } : row,
      ),
      Operators: raw.Operators.map((row) => (row.ID === 2 ? { ...row, WebsiteURL: ' ' } : row)),
      StatusTypes: raw.StatusTypes.map((row) =>
        row.ID === 100 ? { ...row, IsOperational: null } : row,
      ),
    }),
  );
  await expect(refreshReference(config, destination)).rejects.toThrow(
    'ConnectionTypes ID 0, Operators ID 2.WebsiteURL, StatusTypes ID 100.IsOperational',
  );
  expect(await readFile(destination, 'utf8')).toBe(original);
});
