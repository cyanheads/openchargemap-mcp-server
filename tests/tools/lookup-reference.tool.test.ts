/**
 * @fileoverview Tests for openchargemap_lookup_reference — offline resolution from the bundled
 * snapshot: alias resolution (the headline goal), exact + token matching, browse + truncation, the
 * filterParam mapping, and empty-query recovery. No network.
 * @module tests/tools/lookup-reference.tool.test
 */

import { createMockContext, getEnrichment, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { REFERENCE_SNAPSHOT_DATE } from '@/data/ocm-reference-data.js';
import { lookupReference } from '@/mcp-server/tools/definitions/lookup-reference.tool.js';
import { initReferenceDataService } from '@/services/reference-data/reference-data-service.js';

const serverConfig = {
  apiKey: 'test-key',
  baseUrl: 'https://api.openchargemap.io/v3',
  referenceRefresh: false,
};

beforeEach(async () => {
  await initReferenceDataService(serverConfig);
});

const ctx = () => createMockContext({ tenantId: 'test', errors: lookupReference.errors });

describe('openchargemap_lookup_reference', () => {
  it('pages only matches with complete numbers in a multiword query', async () => {
    const page = await runToolContract(lookupReference, {
      category: 'connectiontypes',
      query: 'Type 2',
      offset: 3,
      limit: 2,
    });
    expect(page.structuredContent).toMatchObject({ totalCount: 4, matches: [{ id: 33 }] });
    const text = JSON.stringify(page.content);
    expect(text).toContain('CCS (Type 2)');
    expect(text).not.toContain('J1772');
    expect(text).toContain('4 total');
  });

  it.each([
    { query: 'Operational', offset: 0, guidance: 'only the IDs' },
    { query: undefined, offset: 0, guidance: 'only the IDs' },
    { query: 'unknown-status-xyz', offset: 0, guidance: 'No statustypes entry' },
    { query: 'Operational', offset: 10, guidance: 'past the end' },
  ])('offers selected IDs on matches ($query, $offset)', async ({ query, offset, guidance }) => {
    const result = await runToolContract(lookupReference, {
      category: 'statustypes',
      ...(query ? { query } : {}),
      offset,
      limit: 1,
    });
    const text = JSON.stringify(result.content);
    expect(result.structuredContent).toMatchObject({ filterParam: 'statustypeid' });
    expect(text).toContain('statustypeid');
    expect(text).toContain(guidance);
    expect(text).not.toContain('Use these ids');
    if (guidance !== 'only the IDs') {
      expect(text).not.toContain('only the IDs');
      expect(result.structuredContent).toMatchObject({
        matches: [],
        notice: expect.stringContaining(guidance),
      });
    }
  });

  it.each([
    ['Moeve', 3584, 'Moeve (ES)'],
    ['AgeVolt (SK)', 4043, 'AgeVolt (SK)'],
  ] as const)('resolves %s offline on both surfaces', async (query, id, title) => {
    const result = await runToolContract(lookupReference, { category: 'operators', query });
    expect(result.structuredContent).toMatchObject({
      source: 'bundled',
      snapshotDate: REFERENCE_SNAPSHOT_DATE,
      filterParam: 'operatorid',
      matches: [{ id, title }],
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain(`Reference data: bundled (captured ${REFERENCE_SNAPSHOT_DATE})`);
    expect(text).toContain(`- ${id} — ${title}`);
  });

  it.each([
    ['missing category', {}],
    ['unknown category', { category: 'networks' }],
    ['empty query', { category: 'operators', query: '' }],
    ['zero limit', { category: 'operators', limit: 0 }],
    ['negative limit', { category: 'operators', limit: -1 }],
    ['fractional limit', { category: 'operators', limit: 1.5 }],
  ])('rejects %s at the Zod boundary', (_label, input) => {
    expect(() => lookupReference.input.parse(input)).toThrow();
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/13
  it.each(['   ', '\t', '\n', ' \t\n '])(
    'rejects the whitespace-only query %j instead of silently entering browse mode',
    (query) => {
      expect(() => lookupReference.input.parse({ category: 'operators', query })).toThrow();
    },
  );

  // The narrowed gate must not reach past whitespace-only: a padded real term still resolves, and
  // an omitted query is still the documented way to browse.
  it('still accepts a query padded with whitespace around real characters', () => {
    expect(
      lookupReference.input.safeParse({ category: 'operators', query: '  ChargePoint  ' }).success,
    ).toBe(true);
  });

  it('still browses when the query is omitted entirely', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', limit: 3 }),
      ctx(),
    );
    expect(result.matches).toHaveLength(3);
  });

  it('resolves "CCS" to connectiontypeid 33 (CCS Type 2) first (headline goal)', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'CCS' }),
      ctx(),
    );
    expect(result.matches[0]!.id).toBe(33);
    expect(result.matches[0]!.title).toBe('CCS (Type 2)');
    expect(result.matches.map((m) => m.id)).toContain(32);
    expect(result.filterParam).toBe('connectiontypeid');
  });

  it('resolves "Tesla Supercharger" and "NACS" to id 27 via curated aliases', async () => {
    for (const query of ['Tesla Supercharger', 'NACS']) {
      const result = await lookupReference.handler(
        lookupReference.input.parse({ category: 'connectiontypes', query }),
        ctx(),
      );
      expect(result.matches[0]!.id).toBe(27);
    }
  });

  it('resolves an operator name (ChargePoint) to an operatorid', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', query: 'ChargePoint' }),
      ctx(),
    );
    expect(result.matches.some((m) => m.title === 'ChargePoint')).toBe(true);
    expect(result.filterParam).toBe('operatorid');
  });

  it('resolves names case-insensitively with surrounding whitespace', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', query: '  cHaRgEpOiNt  ' }),
      ctx(),
    );
    expect(result.matches.some((match) => match.id === 5)).toBe(true);
  });

  it('returns ambiguous connector matches in documented priority order', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'Type 2', limit: 10 }),
      ctx(),
    );
    expect(result.matches.slice(0, 2).map((match) => match.id)).toEqual([25, 1036]);
  });

  it('resolves a country by name and by ISO code', async () => {
    const byName = await lookupReference.handler(
      lookupReference.input.parse({ category: 'countries', query: 'United States' }),
      ctx(),
    );
    expect(byName.matches[0]!.isoCode).toBe('US');
    const byCode = await lookupReference.handler(
      lookupReference.input.parse({ category: 'countries', query: 'FR' }),
      ctx(),
    );
    expect(byCode.matches[0]!.title).toBe('France');
    // Countries have no direct find_stations filter param (use countrycode).
    expect(byCode.filterParam).toBeUndefined();
  });

  it('browses a full category and discloses truncation when capped', async () => {
    const c = ctx();
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', limit: 5 }),
      c,
    );
    expect(result.matches).toHaveLength(5);
    const enrichment = getEnrichment(c) as {
      nextOffset?: number;
      notice?: string;
      totalCount?: number;
      truncated?: boolean;
    };
    expect(enrichment.truncated).toBe(true);
    expect(enrichment.totalCount).toBeGreaterThan(5);
    expect(enrichment.nextOffset).toBe(5);
    // enrich.truncated() routes its guidance through `notice`, and the effective-output parse
    // strips any enrichment key the block does not declare — so the declaration is what keeps the
    // continuation advice on the wire, not the write.
    expect(enrichment.notice).toContain('offset 5');
    expect(lookupReference.enrichment).toHaveProperty('notice');
    expect(lookupReference.enrichment).toHaveProperty('nextOffset');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/5
  // The old guidance told a caller already at limit=100 to raise limit — the only value it named
  // was the one that could not move.
  it('never advises raising a limit the caller has already exhausted', async () => {
    const c = ctx();
    await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', limit: 100 }),
      c,
    );

    const notice = getEnrichment(c).notice as string;
    expect(notice).not.toMatch(/raise limit/i);
    expect(notice).toContain('offset 100');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/5
  it('reaches entries past the browse cap by offset', async () => {
    const first = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', limit: 5 }),
      ctx(),
    );
    const second = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', limit: 5, offset: 5 }),
      ctx(),
    );

    const firstIds = first.matches.map((m) => m.id);
    const secondIds = second.matches.map((m) => m.id);
    expect(secondIds).toHaveLength(5);
    expect(firstIds.some((id) => secondIds.includes(id))).toBe(false);
    // Browse order is by ID, so the second page continues where the first stopped.
    expect(Math.min(...secondIds)).toBeGreaterThan(Math.max(...firstIds));
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/5
  it('reports the full match count for a query, not the page size, and pages it', async () => {
    const c = ctx();
    const capped = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'Type', limit: 1 }),
      c,
    );

    const enrichment = getEnrichment(c) as { nextOffset?: number; totalCount?: number };
    expect(capped.matches).toHaveLength(1);
    expect(enrichment.totalCount).toBeGreaterThan(1);
    expect(enrichment.nextOffset).toBe(1);

    const next = await lookupReference.handler(
      lookupReference.input.parse({
        category: 'connectiontypes',
        query: 'Type',
        limit: 1,
        offset: 1,
      }),
      ctx(),
    );
    expect(next.matches[0]!.id).not.toBe(capped.matches[0]!.id);
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/5
  it('says the offset is past the end rather than reporting no_match', async () => {
    const c = ctx();
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'CHAdeMO', offset: 500 }),
      c,
    );

    expect(result.matches).toEqual([]);
    expect(getEnrichment(c).notice).toMatch(/past the end/i);
  });

  it('surfaces statustypes operational detail and snapshotDate', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'statustypes', query: 'Operational' }),
      ctx(),
    );
    expect(result.matches.some((m) => m.detail?.includes('operational'))).toBe(true);
    expect(result.snapshotDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    // https://github.com/cyanheads/openchargemap-mcp-server/issues/11
    // This server ran with the refresh off, so the vintage it reports is the bundle's own.
    expect(result.source).toBe('bundled');
    expect(result).toEqual(expect.schemaMatching(lookupReference.output));
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/11
  it('renders the vintage and its source into the text surface', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'CHAdeMO' }),
      ctx(),
    );
    const text = (lookupReference.format!(result)[0] as { text: string }).text;

    expect(text).toContain(`Reference data: bundled (captured ${result.snapshotDate})`);
  });

  it.each([
    ['connectiontypes', 'connectiontypeid'],
    ['operators', 'operatorid'],
    ['usagetypes', 'usagetypeid'],
    ['statustypes', 'statustypeid'],
    ['levels', 'levelid'],
    ['currenttypes', undefined],
    ['countries', undefined],
  ] as const)('maps %s to its find_stations filter parameter', async (category, expected) => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category, limit: 1 }),
      ctx(),
    );
    expect(result.filterParam).toBe(expected);
  });

  it('returns empty matches for an unresolvable query', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'zzzznotaconnector' }),
      ctx(),
    );
    expect(result.matches).toEqual([]);
  });

  it('format() renders ids, titles, and the filter-param guidance', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'CHAdeMO' }),
      ctx(),
    );
    const text = (lookupReference.format!(result)[0] as { text: string }).text;
    expect(text).toContain('CHAdeMO');
    expect(text).toContain('connectiontypeid');
    expect(text).toContain('License terms vary by provider');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/12
  it('writes recovery enrichment for an empty successful query', async () => {
    const c = ctx();
    await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', query: 'zzzznotanetwork' }),
      c,
    );
    expect(getEnrichment(c).notice).toContain('zzzznotanetwork');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/36
  it('puts a curated country alias ahead of a word-prefix match on both surfaces', async () => {
    const result = await runToolContract(lookupReference, { category: 'countries', query: 'UK' });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      matches: [
        { id: 1, title: 'United Kingdom', isoCode: 'GB' },
        { id: 234, title: 'Ukraine', isoCode: 'UA' },
      ],
      totalCount: 2,
    });
    const text = JSON.stringify(result.content);
    expect(text).toContain('- 1 — United Kingdom (ISO: GB');
    expect(text.indexOf('United Kingdom')).toBeLessThan(text.indexOf('Ukraine'));
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/36
  it('resolves a Cyrillic operator title on both surfaces', async () => {
    const result = await runToolContract(lookupReference, { category: 'operators', query: 'МГТС' });
    expect(result.structuredContent).toMatchObject({
      matches: [{ id: 3487, title: 'МГТС' }],
      totalCount: 1,
    });
    expect(JSON.stringify(result.content)).toContain('- 3487 — МГТС');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/36
  it('answers a query found only inside words with the empty-result guidance', async () => {
    const result = await runToolContract(lookupReference, {
      category: 'countries',
      query: 'nited',
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      matches: [],
      totalCount: 0,
      notice: expect.stringContaining('No countries entry matched query "nited"'),
    });
    expect(JSON.stringify(result.content)).toContain('No countries entry matched query');
    for (const surface of [result.structuredContent, result.content]) {
      expect(JSON.stringify(surface)).toContain('Check spelling, try a shorter/more common term');
      expect(JSON.stringify(surface)).not.toContain('pick the id');
    }
    expect(JSON.stringify(result.content)).toContain('browse');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/10
  it('does not describe Temporarily Unavailable as operational', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'statustypes', query: 'Temporarily Unavailable' }),
      ctx(),
    );
    expect(result.matches[0]?.detail).not.toContain('counts as operational');
    expect(result.matches[0]?.detail).toContain('unavailable');
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/10
  it('describes Partly Operational (Mixed) as only partly working', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'statustypes', query: 'Partly Operational' }),
      ctx(),
    );
    expect(result.matches[0]?.id).toBe(75);
    expect(result.matches[0]?.detail).toContain('only part of the site works');
  });
});
