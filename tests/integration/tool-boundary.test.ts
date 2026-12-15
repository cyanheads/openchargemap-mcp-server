/**
 * @fileoverview Offline integration tests for all tools through the real service/normalization
 * boundary, with only the Open Charge Map HTTP request faked.
 * @module tests/integration/tool-boundary.test
 */

import { type AnyToolDefinition, z } from '@cyanheads/mcp-ts-core';
import type { ErrorContract } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fetchWithTimeout = vi.fn();
const clampCount = vi.fn();

vi.mock('@cyanheads/mcp-ts-core/utils', async (importActual) => {
  const actual = await importActual<typeof import('@cyanheads/mcp-ts-core/utils')>();
  return {
    ...actual,
    createCounter: () => ({ add: clampCount }),
    fetchWithTimeout: (...args: unknown[]) => fetchWithTimeout(...args),
    withRetry: ((fn, options) =>
      fn({
        signal: options?.signal ?? new AbortController().signal,
        remainingMs: Number.POSITIVE_INFINITY,
      })) satisfies typeof actual.withRetry,
  };
});

const { findStations } = await import('@/mcp-server/tools/definitions/find-stations.tool.js');
const { getStation } = await import('@/mcp-server/tools/definitions/get-station.tool.js');
const { getStationComments } = await import(
  '@/mcp-server/tools/definitions/get-station-comments.tool.js'
);
const { lookupReference } = await import('@/mcp-server/tools/definitions/lookup-reference.tool.js');
const { getServerConfig, resetServerConfig } = await import('@/config/server-config.js');
const { initOpenChargeMapService } = await import(
  '@/services/openchargemap/openchargemap-service.js'
);
const { initReferenceDataService } = await import(
  '@/services/reference-data/reference-data-service.js'
);
const { contentText, FULL_POI, FULL_POI_DETAIL, jsonResponse } = await import('../fixtures/ocm.js');

const serverConfig = {
  apiKey: 'test-key',
  baseUrl: 'https://api.openchargemap.io/v3',
  referenceRefresh: false,
};

beforeEach(async () => {
  fetchWithTimeout.mockReset();
  clampCount.mockReset();
  vi.stubEnv('OPENCHARGEMAP_CLAMP_LIMITS', 'true');
  fetchWithTimeout.mockImplementation((url: string) => {
    const request = new URL(String(url));
    return Promise.resolve(
      jsonResponse(request.searchParams.get('verbose') === 'true' ? [FULL_POI_DETAIL] : [FULL_POI]),
    );
  });
  await initReferenceDataService(serverConfig);
  initOpenChargeMapService(serverConfig);
});

afterEach(() => vi.unstubAllEnvs());

const toolContext = <const TErrors extends readonly ErrorContract[] | undefined>(errors: TErrors) =>
  createMockContext({ tenantId: 'integration', errors });

describe('station identifiers', () => {
  // Aliases and malformed requests reach the wire before the canonical input schema applies.
  const runWireInput = runToolContract<AnyToolDefinition>;

  it('rejects overflow before fetching through every station identifier', async () => {
    for (const tool of [getStation, getStationComments]) {
      for (const key of ['id', 'ocmid', 'stationid']) {
        const result = await runWireInput(tool, { [key]: 2147483648 });
        expect(result.structuredContent).toMatchObject({
          error: { data: { reason: 'invalid_arguments' } },
        });
        expect(contentText(result)).toContain('2147483647');
      }
      expect(z.toJSONSchema(tool.input).properties?.id).toHaveProperty('maximum', 2147483647);
    }
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('rejects an overflowing scalar or list member without applying a partial filter', async () => {
    for (const field of [
      'connectiontypeid',
      'operatorid',
      'dataproviderid',
      'usagetypeid',
      'levelid',
      'statustypeid',
    ]) {
      const area = { latitude: 47, longitude: -122 };
      for (const value of [2147483647, [1, 2147483647]]) {
        expect(findStations.input.safeParse({ ...area, [field]: value }).success).toBe(true);
      }
      for (const value of [2147483648, [1, 2147483648]]) {
        const result = await runWireInput(findStations, { ...area, [field]: value });
        const path = Array.isArray(value) ? `${field}.1` : field;
        expect(result.structuredContent).toMatchObject({
          error: {
            data: {
              reason: 'invalid_arguments',
              recovery: { hint: expect.stringContaining(path) },
            },
          },
        });
        expect(contentText(result)).toContain(path);
      }
    }
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('guides callers from reference candidates to filters and from stations to details', () => {
    for (const tool of [findStations, lookupReference]) {
      expect(tool.description).toContain('only the IDs');
      expect(tool.description).toContain('[32, 33]');
    }
    for (const tool of [getStation, getStationComments]) {
      expect(tool.input.shape.id.description).toContain('openchargemap_find_stations');
      expect(tool.input.shape.id.description).toContain('stations[].id');
    }
  });

  it('forwards the largest Int32 station ID and preserves a genuine miss', async () => {
    fetchWithTimeout.mockImplementation(() => Promise.resolve(jsonResponse([])));
    for (const tool of [getStation, getStationComments]) {
      const result = await runWireInput(tool, { id: 2147483647 });
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'not_found' } },
      });
      expect(contentText(result)).toContain('not_found');
      expect(fetchWithTimeout.mock.calls.at(-1)?.[0]).toContain('chargepointid=2147483647');
    }
  });

  it('advertises only id and keeps detail and comment page options independent', async () => {
    expect(Object.keys(z.toJSONSchema(getStation.input).properties!)).toEqual([
      'id',
      'includeComments',
    ]);
    expect(Object.keys(z.toJSONSchema(getStationComments.input).properties!)).toEqual([
      'id',
      'maxresults',
      'offset',
    ]);
    const detail = await runToolContract(getStation, { id: 145452, includeComments: true });
    expect(detail.structuredContent).toMatchObject({
      station: { id: 145452, comments: [expect.anything(), expect.anything()] },
    });
    expect(contentText(detail)).toContain('Connector 1 would not start a session.');
    const page = await runToolContract(getStationComments, {
      id: 145452,
      offset: 1,
      maxresults: 1,
    });
    expect(page.structuredContent).toMatchObject({
      stationId: 145452,
      totalComments: 2,
      comments: [expect.anything()],
    });
    expect(contentText(page)).toContain('Worked fine, two stalls open.');
    expect(contentText(page)).not.toContain('Connector 1 would not start a session.');
  });

  it.each(['stationid', 'ocmid'])(
    'accepts %s on both tools without losing options',
    async (key) => {
      for (const [definition, options] of [
        [getStation, { includeComments: true }],
        [getStationComments, { offset: 1, maxresults: 1 }],
      ] as const) {
        const aliased = await runWireInput(definition, { [key]: 145452, ...options });
        const canonical = await runToolContract(definition, { id: 145452, ...options });
        expect(aliased.isError).not.toBe(true);
        expect(aliased.structuredContent).toEqual(canonical.structuredContent);
        expect(aliased.content).toEqual(canonical.content);
      }
    },
  );

  it('names conflicting keys and the canonical id before fetching, even for equal values', async () => {
    for (const [args, collision] of [
      [{ id: 145452, stationid: 145452 }, 'stationid is an alias of id'],
      [{ ocmid: 145452, id: 1 }, 'ocmid is an alias of id'],
      [{ stationid: 145452, ocmid: 145452 }, 'stationid and ocmid are aliases of id'],
    ] as const) {
      for (const definition of [getStation, getStationComments]) {
        const result = await runWireInput(definition, args);
        expect(result.structuredContent).toMatchObject({
          error: {
            code: -32602,
            data: {
              reason: 'invalid_arguments',
              recovery: { hint: expect.stringContaining(collision) },
            },
          },
        });
        expect(contentText(result)).toContain(collision);
      }
    }
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  it('still requires a positive integer and rejects unrelated keys', async () => {
    for (const args of [
      { stationid: 0 },
      { ocmid: -1 },
      { stationid: 1.5 },
      { ocmid: 145452, extra: 1 },
    ]) {
      for (const definition of [getStation, getStationComments]) {
        const result = await runWireInput(definition, args);
        expect(result.structuredContent).toMatchObject({
          error: { code: -32602, data: { reason: 'invalid_arguments' } },
        });
        expect(contentText(result)).toContain('invalid_arguments');
      }
    }
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});

describe('tool integration at the OCM boundary', () => {
  it('keeps the country filter and bundled provenance after an empty refresh', async () => {
    fetchWithTimeout.mockResolvedValueOnce(
      jsonResponse({
        ConnectionTypes: [],
        Operators: [],
        UsageTypes: [],
        StatusTypes: [],
        CurrentTypes: [],
        ChargerTypes: [],
        Countries: [],
      }),
    );
    await initReferenceDataService({ ...serverConfig, referenceRefresh: true });
    fetchWithTimeout.mockResolvedValueOnce(jsonResponse([]));
    const result = await runToolContract(findStations, {
      latitude: 52.52,
      longitude: 13.405,
      countrycode: 'DE',
    });
    expect(fetchWithTimeout.mock.calls.at(-1)?.[0]).toContain('countrycode=DE');
    expect(result.structuredContent).toMatchObject({
      searchSummary: expect.stringContaining('country=DE'),
    });
    expect(contentText(result)).toContain('country=DE');
    const country = await runToolContract(lookupReference, { category: 'countries', query: 'DE' });
    expect(country.structuredContent).toMatchObject({
      source: 'bundled',
      matches: expect.arrayContaining([expect.objectContaining({ isoCode: 'DE' })]),
    });
    expect(contentText(country)).toContain('Reference data: bundled');
  });

  it('validates the clamp switch at startup without boolean truthiness coercion', () => {
    vi.stubEnv('OPENCHARGEMAP_API_KEY', 'test-key');
    vi.stubEnv('OPENCHARGEMAP_CLAMP_LIMITS', 'not-a-boolean');
    resetServerConfig();
    expect(getServerConfig).toThrow('OPENCHARGEMAP_CLAMP_LIMITS');
    resetServerConfig();
  });
  it('rejects oversize values with the compatibility switch off and invalid sizes in both modes', async () => {
    for (const mode of ['true', 'false']) {
      vi.stubEnv('OPENCHARGEMAP_CLAMP_LIMITS', mode);
      for (const size of [0, -1, 1.5, ...(mode === 'false' ? [2001] : [])]) {
        for (const result of [
          await runToolContract(findStations, { latitude: 47, longitude: -122, maxresults: size }),
          await runToolContract(getStationComments, { id: 145452, maxresults: size }),
          await runToolContract(lookupReference, { category: 'countries', limit: size }),
        ]) {
          expect(result.isError).toBe(true);
          expect(result.structuredContent).toMatchObject({
            error: { data: { reason: 'invalid_arguments' } },
          });
          expect(JSON.stringify(result.content)).toContain('invalid_arguments');
        }
      }
    }
    expect(clampCount).not.toHaveBeenCalled();
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/40
  it('states the page cap in the switch-off rejection without naming the operator setting', async () => {
    vi.stubEnv('OPENCHARGEMAP_CLAMP_LIMITS', 'false');
    for (const [result, cap] of [
      [
        await runToolContract(findStations, { latitude: 47, longitude: -122, maxresults: 801 }),
        800,
      ],
      [await runToolContract(getStationComments, { id: 145452, maxresults: 1001 }), 1000],
      [await runToolContract(lookupReference, { category: 'countries', limit: 2001 }), 2000],
    ] as const) {
      const text = JSON.stringify([result.content, result.structuredContent]);
      expect(text).toContain(`Must be at most ${cap}.`);
      expect(text).not.toContain('OPENCHARGEMAP_CLAMP_LIMITS');
    }
  });

  it('logs and counts each clamp once with bounded labels', async () => {
    const context = createMockContext({ errors: findStations.errors });
    const log = vi.spyOn(context.log, 'notice');
    await findStations.handler(
      findStations.input.parse({ latitude: 47, longitude: -122, maxresults: 801 }),
      context,
    );
    expect(log).toHaveBeenCalledTimes(1);
    expect(clampCount).toHaveBeenCalledExactlyOnceWith(1, {
      tool: 'find_stations',
      parameter: 'maxresults',
    });
  });

  it('counts and logs each comment and reference clamp once, including the applied cap', async () => {
    const comments = createMockContext({ errors: getStationComments.errors });
    const reference = createMockContext({ errors: lookupReference.errors });
    const commentLog = vi.spyOn(comments.log, 'notice');
    const referenceLog = vi.spyOn(reference.log, 'notice');
    await getStationComments.handler(
      getStationComments.input.parse({ id: 145452, maxresults: 1001 }),
      comments,
    );
    lookupReference.handler(
      lookupReference.input.parse({ category: 'countries', limit: 2001 }),
      reference,
    );
    expect(commentLog).toHaveBeenCalledExactlyOnceWith('OCM page size clamped', {
      tool: 'get_station_comments',
      parameter: 'maxresults',
      requested: 1001,
      applied: 1000,
    });
    expect(referenceLog).toHaveBeenCalledExactlyOnceWith('OCM page size clamped', {
      tool: 'lookup_reference',
      parameter: 'limit',
      requested: 2001,
      applied: 2000,
    });
    expect(clampCount.mock.calls).toEqual([
      [1, { tool: 'get_station_comments', parameter: 'maxresults' }],
      [1, { tool: 'lookup_reference', parameter: 'limit' }],
    ]);
  });

  it('advertises open page-size upper bounds and per-filter integer minima', () => {
    const search = z.toJSONSchema(findStations.input);
    expect(search.properties?.maxresults).toHaveProperty('maximum', Number.MAX_SAFE_INTEGER);
    expect(search.properties?.maxresults).toMatchObject({ minimum: 1, type: 'integer' });
    for (const [definition, field] of [
      [lookupReference, 'limit'],
      [getStationComments, 'maxresults'],
    ] as const) {
      const schema = z.toJSONSchema(definition.input);
      expect(schema.properties?.[field]).toHaveProperty('maximum', Number.MAX_SAFE_INTEGER);
      expect(schema.properties?.[field]).toMatchObject({ minimum: 1, type: 'integer' });
    }
    for (const field of [
      'connectiontypeid',
      'usagetypeid',
      'statustypeid',
      'operatorid',
      'dataproviderid',
      'levelid',
    ]) {
      const minimum = ['operatorid', 'dataproviderid', 'levelid'].includes(field) ? 1 : 0;
      expect(search.properties?.[field]).toMatchObject({
        anyOf: [
          { type: 'integer', minimum, maximum: 2147483647 },
          { type: 'array', minItems: 1, items: { type: 'integer', minimum, maximum: 2147483647 } },
        ],
      });
    }
  });

  it('returns the entire bundled operator list in a single page', async () => {
    const result = await runToolContract(lookupReference, { category: 'operators', limit: 2000 });
    const { matches } = lookupReference.output.parse(result.structuredContent);
    expect(matches.length).toBeGreaterThan(100);
    expect(result.structuredContent).toHaveProperty('totalCount', matches.length);
    expect(result.structuredContent).not.toHaveProperty('truncated');
    expect(JSON.stringify(result.content)).toContain(`- ${matches.at(-1)?.id} —`);
  });

  it('counts faults across all check-ins on full, sparse and exhausted pages', async () => {
    const UserComments = Array.from({ length: 1001 }, (_, i) =>
      i === 1000 ? { CommentType: { ID: 1000, Title: 'Fault Report' } } : {},
    );
    fetchWithTimeout.mockImplementation(async () =>
      jsonResponse([{ ...FULL_POI_DETAIL, UserComments }]),
    );
    for (const [offset, count] of [
      [0, 1000],
      [1000, 1],
      [1001, 0],
    ] as const) {
      const result = await runToolContract(getStationComments, {
        id: 145452,
        maxresults: 1000,
        offset,
      });
      expect(getStationComments.output.parse(result.structuredContent).comments).toHaveLength(
        count,
      );
      expect(result.structuredContent).toMatchObject({
        totalComments: 1001,
        totalCount: 1001,
        reliabilityNote: expect.stringContaining('1 of 1001 comment(s) on record report a fault'),
      });
      expect(JSON.stringify(result.content)).toContain(
        '1 of 1001 comment(s) on record report a fault',
      );
      if (offset === 0) expect(result.structuredContent).toHaveProperty('nextOffset', 1000);
      else expect(result.structuredContent).not.toHaveProperty('truncated');
    }
  });

  it.each([500, 5001])(
    'reports sentinel-confirmed remainder honestly after local filtering (%s raw rows)',
    async (size) => {
      fetchWithTimeout.mockImplementation(async (url: string) =>
        jsonResponse(
          Array.from(
            { length: Math.min(size, Number(new URL(url).searchParams.get('maxresults'))) },
            (_, index) => ({
              ...FULL_POI,
              ID: index,
              NumberOfPoints: 1,
            }),
          ),
        ),
      );
      const result = await runToolContract(findStations, {
        latitude: 47,
        longitude: -122,
        minchargepoints: 20,
        countrycode: 'zz',
        maxresults: 801,
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ stations: [], totalCount: 0 });
      const text = JSON.stringify(result.content);
      for (const token of ['ZZ', '801', '800']) expect(text).toContain(token);
      // https://github.com/cyanheads/openchargemap-mcp-server/issues/35
      // Every pool row sits 0.1445 km out, so a pool cut short by the sentinel reached 0.14 km.
      const reach = 'The retrieved stations reach 0.14 of the 25 KM radius.';
      if (size === 5001) {
        expect(result.structuredContent).toMatchObject({
          truncated: true,
          notice: expect.stringContaining('No station this search retrieved met the filters'),
        });
        expect(text).toContain('holds more stations');
        expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(reach));
        expect(text).toContain(reach);
      } else {
        expect(result.structuredContent).not.toHaveProperty('truncated');
        expect(text).toContain('No charging stations matched');
        expect(text).not.toContain('holds more stations');
        expect(text).not.toContain('The retrieved stations');
        expect(JSON.stringify(result.structuredContent)).not.toContain('The retrieved stations');
      }
    },
  );

  it('keeps unknown-country and clamp notices when an offset exhausts the retrieved pool', async () => {
    const result = await runToolContract(findStations, {
      latitude: 47,
      longitude: -122,
      offset: 2,
      countrycode: 'ZZ',
      maxresults: 801,
    });
    expect(result.structuredContent).toMatchObject({ stations: [], totalCount: 1 });
    for (const token of ['ZZ', '801', '800', 'past the end']) {
      expect(JSON.stringify(result.content)).toContain(token);
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(token));
    }
  });

  it('caps available result pages and keeps clamp notices alongside continuation', async () => {
    fetchWithTimeout.mockImplementation(async (url: string) =>
      jsonResponse(
        Array.from({ length: Number(new URL(url).searchParams.get('maxresults')) }, (_, index) => ({
          ...FULL_POI,
          ID: index + 1,
          AddressInfo: { ...FULL_POI.AddressInfo, Distance: index / 1000 },
        })),
      ),
    );
    const result = await runToolContract(findStations, {
      latitude: 47,
      longitude: -122,
      maxresults: 801,
      countrycode: 'zz',
    });
    expect(result.structuredContent).toMatchObject({
      stations: expect.any(Array),
      totalCount: 2000,
      shown: 800,
      cap: 800,
      nextOffset: 800,
    });
    expect(findStations.output.parse(result.structuredContent).stations).toHaveLength(800);
    for (const token of ['801', '800', 'ZZ', 'offset 800']) {
      expect(JSON.stringify(result.content)).toContain(token);
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(token));
    }
  });

  it('rejects negative, fractional and empty ID filters while retaining positive-only operator, provider and level minima', async () => {
    for (const field of [
      'connectiontypeid',
      'usagetypeid',
      'statustypeid',
      'operatorid',
      'dataproviderid',
      'levelid',
    ]) {
      for (const value of [
        -1,
        1.5,
        [],
        [-1],
        [1.5],
        ...(['operatorid', 'dataproviderid', 'levelid'].includes(field) ? [0, [0]] : []),
      ]) {
        const result = await runToolContract(findStations, {
          latitude: 47,
          longitude: -122,
          [field]: value,
        });
        expect(result.isError).toBe(true);
      }
    }
  });

  it('returns empty search success with composed unknown-country and clamp recovery on both surfaces', async () => {
    fetchWithTimeout.mockResolvedValue(jsonResponse([]));
    const result = await runToolContract(findStations, {
      latitude: -40,
      longitude: -140,
      countrycode: 'zz',
      maxresults: 801,
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      stations: [],
      totalCount: 0,
      searchSummary: expect.stringContaining('countrycode=ZZ (unrecognized, not applied)'),
    });
    const text = JSON.stringify(result.content);
    for (const token of ['801', '800', 'ZZ', 'without a country restriction', 'Widen'])
      expect(text).toContain(token);
    expect(
      new URL(String(fetchWithTimeout.mock.calls[0]![0])).searchParams.has('countrycode'),
    ).toBe(false);
  });

  it.each(['connectiontypeid', 'usagetypeid', 'statustypeid'] as const)(
    'forwards zero-valued %s in scalar and array form',
    async (field) => {
      for (const value of [0, [0, 1]]) {
        const result = await runToolContract(findStations, {
          latitude: 47,
          longitude: -122,
          [field]: value,
        });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject({
          searchSummary: expect.stringContaining(`${field}=0`),
        });
        expect(JSON.stringify(result.content)).toContain(`${field}=0`);
        expect(
          new URL(String(fetchWithTimeout.mock.calls.at(-1)![0])).searchParams.get(field),
        ).toBe(String(value));
      }
    },
  );

  it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty'])(
    'handles prototype query %s as an ordinary empty success',
    async (query) => {
      const result = await runToolContract(lookupReference, { category: 'connectiontypes', query });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        matches: [],
        totalCount: 0,
        notice: expect.stringContaining(query),
      });
      expect(JSON.stringify(result.content)).toContain(query);
      expect(JSON.stringify(result.content)).toContain('browse');
    },
  );

  // https://github.com/cyanheads/openchargemap-mcp-server/issues/36
  it('handles prototype queries as ordinary empty successes in every category', async () => {
    for (const category of lookupReference.input.shape.category.options) {
      for (const query of ['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf']) {
        const result = await runToolContract(lookupReference, { category, query });
        expect(result.isError).not.toBe(true);
        expect(result.structuredContent).toMatchObject({
          matches: [],
          totalCount: 0,
          notice: expect.stringContaining(query),
        });
        expect(JSON.stringify(result.content)).toContain(query);
      }
    }
  });

  it('clamps comment and reference pages while preserving their ordinary outputs', async () => {
    const comments = await runToolContract(getStationComments, { id: 145452, maxresults: 1001 });
    const reference = await runToolContract(lookupReference, {
      category: 'countries',
      limit: 2001,
    });
    for (const [result, cap] of [
      [comments, 1000],
      [reference, 2000],
    ] as const) {
      expect(result.isError).not.toBe(true);
      for (const token of [String(cap), String(cap + 1)]) {
        expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(token));
        expect(JSON.stringify(result.content)).toContain(token);
      }
    }
  });

  it('runs all four tools offline with schema-valid structured and text output', async () => {
    const found = await findStations.handler(
      findStations.input.parse({ latitude: 47.6062, longitude: -122.3321, maxresults: 5 }),
      toolContext(findStations.errors),
    );
    const station = await getStation.handler(
      getStation.input.parse({ id: 145452, includeComments: true }),
      toolContext(getStation.errors),
    );
    const comments = await getStationComments.handler(
      getStationComments.input.parse({ id: 145452, maxresults: 5 }),
      toolContext(getStationComments.errors),
    );
    const reference = await lookupReference.handler(
      lookupReference.input.parse({ category: 'connectiontypes', query: 'CCS' }),
      toolContext(lookupReference.errors),
    );

    expect(found).toEqual(expect.schemaMatching(findStations.output));
    expect(station).toEqual(expect.schemaMatching(getStation.output));
    expect(comments).toEqual(expect.schemaMatching(getStationComments.output));
    expect(reference).toEqual(expect.schemaMatching(lookupReference.output));

    expect((findStations.format!(found)[0] as { text: string }).text).toContain('AMLI Mark24');
    expect((getStation.format!(station)[0] as { text: string }).text).toContain('$0.30/kWh');
    expect((getStationComments.format!(comments)[0] as { text: string }).text).toContain(
      'Connector 1 would not start a session.',
    );
    expect((lookupReference.format!(reference)[0] as { text: string }).text).toContain(
      'connectiontypeid',
    );
    expect(fetchWithTimeout).toHaveBeenCalledTimes(3);
  });

  it('keeps the lookup_reference path fully offline', async () => {
    const result = await lookupReference.handler(
      lookupReference.input.parse({ category: 'operators', query: 'ChargePoint' }),
      toolContext(lookupReference.errors),
    );

    expect(result.matches.some((match) => match.id === 5)).toBe(true);
    expect(fetchWithTimeout).not.toHaveBeenCalled();
  });
});
