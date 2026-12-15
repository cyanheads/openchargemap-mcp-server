/**
 * @fileoverview Validate the same OCM projection at startup and during bundle regeneration.
 * @module services/reference-data/parse-reference-data
 */
import { z } from 'zod';
import type { ReferenceEntry } from '@/data/ocm-reference-data.js';
import type { ReferenceCategory } from './types.js';

/** OCM categories the live `/referencedata` response carries, mapped to this server's slugs. */
export const LIVE_CATEGORY_KEYS: Record<ReferenceCategory, string> = {
  connectiontypes: 'ConnectionTypes',
  operators: 'Operators',
  usagetypes: 'UsageTypes',
  statustypes: 'StatusTypes',
  currenttypes: 'CurrentTypes',
  levels: 'ChargerTypes',
  countries: 'Countries',
};

const base = {
  ID: z.int().nonnegative(),
  Title: z.string().refine((value) => value.trim().length > 0),
};
const text = z.string().nullable();
const flag = z.boolean().nullable();

// Require even the nullable columns so a partial upstream projection cannot become the bundle.
const rows = {
  connectiontypes: z.object({ ...base, FormalName: text, IsDiscontinued: flag, IsObsolete: flag }),
  operators: z.object({ ...base, WebsiteURL: text }),
  usagetypes: z.object({
    ...base,
    IsPayAtLocation: flag,
    IsMembershipRequired: flag,
    IsAccessKeyRequired: flag,
  }),
  statustypes: z.object({ ...base, IsOperational: flag }),
  currenttypes: z.object({ ...base, Description: text }),
  levels: z.object({ ...base, IsFastChargeCapable: flag, Comments: text }),
  countries: z.object({ ...base, ISOCode: z.string().regex(/^[A-Z]{2}$/), ContinentCode: text }),
} satisfies Record<ReferenceCategory, z.ZodType<ReferenceEntry>>;

/** Reject the whole response if any category is missing, empty, malformed or ambiguous. */
export function parseReferenceData(raw: unknown): Record<ReferenceCategory, ReferenceEntry[]> {
  const data = z.record(z.string(), z.unknown()).parse(raw);
  function category(name: ReferenceCategory): ReferenceEntry[] {
    const key = LIVE_CATEGORY_KEYS[name];
    const parsed = z.array(rows[name]).nonempty().safeParse(data[key]);
    if (!parsed.success) {
      const paths = parsed.error.issues.map((issue) => [key, ...issue.path].join('.'));
      throw new Error(`Invalid OCM reference data at ${paths.join(', ')}`);
    }
    const ids = new Set<number>();
    for (const { ID } of parsed.data) {
      if (ids.has(ID)) throw new Error(`Duplicate ${key} ID ${ID}`);
      ids.add(ID);
    }
    return parsed.data;
  }
  return {
    connectiontypes: category('connectiontypes'),
    operators: category('operators'),
    usagetypes: category('usagetypes'),
    statustypes: category('statustypes'),
    currenttypes: category('currenttypes'),
    levels: category('levels'),
    countries: category('countries'),
  };
}
