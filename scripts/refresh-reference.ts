/**
 * @fileoverview Regenerate the offline OCM bundle from a complete reference response.
 * @module scripts/refresh-reference
 */
import { execFileSync } from 'node:child_process';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { getServerConfig, type ServerConfig } from '../src/config/server-config.js';
import { REFERENCE_SNAPSHOT, type ReferenceEntry } from '../src/data/ocm-reference-data.js';
import {
  LIVE_CATEGORY_KEYS,
  parseReferenceData,
} from '../src/services/reference-data/parse-reference-data.js';
import type { ReferenceCategory } from '../src/services/reference-data/types.js';

function populated(value: ReferenceEntry[keyof ReferenceEntry]): boolean {
  return typeof value === 'string' ? value.trim().length > 0 : value != null;
}

function project(raw: unknown) {
  const snapshot = parseReferenceData(raw);
  const losses: string[] = [];
  for (const category of Object.keys(LIVE_CATEGORY_KEYS) as ReferenceCategory[]) {
    const key = LIVE_CATEGORY_KEYS[category];
    const entries = snapshot[category].sort((a, b) => a.ID - b.ID);
    const byId = new Map(entries.map((entry) => [entry.ID, entry]));
    for (const old of REFERENCE_SNAPSHOT[category]) {
      const next = byId.get(old.ID);
      if (!next) {
        losses.push(`${key} ID ${old.ID}`);
        continue;
      }
      for (const field of Object.keys(old) as (keyof ReferenceEntry)[]) {
        if (populated(old[field]) && !populated(next[field])) {
          losses.push(`${key} ID ${old.ID}.${field}`);
        }
      }
    }
  }
  if (losses.length)
    throw new Error(
      `Review missing reference data before replacing the bundle: ${losses.join(', ')}`,
    );
  return snapshot;
}

/** Replace the destination atomically only after validation, loss checks and formatting succeed. */
export async function refreshReference(config: ServerConfig, destination: string): Promise<void> {
  const response = await fetch(`${config.baseUrl}/referencedata?output=json`, {
    headers: { 'X-API-Key': config.apiKey },
    signal: AbortSignal.timeout(15_000),
    redirect: 'error',
  });
  if (response.status !== 200)
    throw new Error(`OCM reference request returned HTTP ${response.status}`);
  const snapshot = project(await response.json());
  const date = new Date().toISOString().slice(0, 10);
  const source = await readFile(destination, 'utf8');
  const marker = 'export const REFERENCE_SNAPSHOT_DATE = ';
  const at = source.indexOf(marker);
  if (at < 0) throw new Error('Missing snapshot date declaration');
  const input = `${source.slice(0, at)}${marker}'${date}';

/** The bundled snapshot. */
export const REFERENCE_SNAPSHOT: ReferenceSnapshot = ${JSON.stringify(snapshot)};
`;
  const formatted = execFileSync(
    'node_modules/.bin/biome',
    ['format', '--stdin-file-path=src/data/ocm-reference-data.ts'],
    { input, timeout: 15_000 },
  );
  const temp = `${destination}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temp, formatted, { flag: 'wx' });
    await rename(temp, destination);
  } finally {
    await rm(temp, { force: true });
  }
}

if (import.meta.main) {
  await refreshReference(
    getServerConfig(),
    fileURLToPath(new URL('../src/data/ocm-reference-data.ts', import.meta.url)),
  );
}
