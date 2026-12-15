/**
 * @fileoverview Search paging through the real HTTP client, retry policy and tenant cache.
 * @module tests/services/search-page.test
 */
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { findStations } from '@/mcp-server/tools/definitions/find-stations.tool.js';
import { initOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';
import { initReferenceDataService } from '@/services/reference-data/reference-data-service.js';
import { FULL_POI_DETAIL, jsonResponse } from '../fixtures/ocm.js';

const center = { latitude: 47.668, longitude: -122.387 };
const rows = [1, 2, 3].map((ID) => ({ ...FULL_POI_DETAIL, ID }));
const upstream = vi.fn<typeof fetch>();

beforeEach(async () => {
  const config = {
    apiKey: 'test-key',
    baseUrl: 'https://api.openchargemap.io/v3',
    referenceRefresh: false,
  };
  await initReferenceDataService(config);
  initOpenChargeMapService(config);
  vi.stubGlobal(
    'fetch',
    upstream.mockReset().mockImplementation(async () => jsonResponse(rows)),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('ignores embedded comments in ordinary searches and leaves provider scope open', async () => {
  const result = await runToolContract(findStations, { ...center, maxresults: 1 });
  expect(result.structuredContent).toMatchObject({
    stations: [{ id: 1, dataProviderId: 2 }],
    totalCount: 3,
    nextOffset: 1,
    searchSummary: 'Within 25 KM of 47.668,-122.387; maxresults=1.',
  });
  expect(JSON.stringify(result)).not.toMatch(
    /commentCount|latestCheckinStatus|latestCommentDate|evdriver1/,
  );
  expect(upstream).toHaveBeenCalledOnce();
  expect(String(upstream.mock.calls[0]?.[0])).not.toContain('dataproviderid');
});

it.each([
  center,
  { boundingbox: { sw_lat: 47, ne_lat: 48, sw_lng: -123, ne_lng: -122 } },
  { route: [center, { latitude: 47.7, longitude: -122.3 }] },
])('caches provider-specific pools across pages for %j', async (area) => {
  const ctx = createMockContext({ errors: findStations.errors });
  for (const dataproviderid of [1, 2, [1, 2]]) {
    for (const offset of [0, 1, 2]) {
      const input = findStations.input.parse({
        ...area,
        operatorid: 5,
        dataproviderid,
        maxresults: 1,
        offset,
      });
      const page = await findStations.handler(input, ctx);
      expect(page.searchSummary).toContain(`operatorid=5; dataproviderid=${dataproviderid};`);
      expect(page.stations[0]?.id).toBe(offset + 1);
    }
  }
  expect(
    upstream.mock.calls.map(([url]) => {
      const params = new URL(String(url)).searchParams;
      expect(params.get('operatorid')).toBe('5');
      expect(params.get('maxresults')).toBe('501');
      return params.get('dataproviderid');
    }),
  ).toEqual(['1', '2', '1,2']);
});

it('summarizes the sliced page by ID on both surfaces', async () => {
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockResolvedValueOnce(
    jsonResponse([
      { ID: 3, UserComments: null },
      {
        ID: 2,
        UserComments: [
          {
            DateCreated: '2025-05-02T10:00:00Z',
            CheckinStatusType: { Title: 'Charged Successfully' },
            Comment: 'hidden body',
            UserName: 'hidden author',
          },
          {},
        ],
      },
    ]),
  );
  const result = await runToolContract(findStations, {
    ...center,
    offset: 1,
    includeCommentSummary: true,
  });
  expect(result.structuredContent).toMatchObject({
    totalCount: 3,
    stations: [
      {
        id: 2,
        commentCount: 2,
        latestCommentDate: '2025-05-02T10:00:00Z',
        latestCheckinStatus: 'Charged Successfully',
      },
      { id: 3, commentCount: 0, latestCommentDate: null, latestCheckinStatus: null },
    ],
  });
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(
    Object.fromEntries(new URL(String(upstream.mock.calls[1]?.[0])).searchParams),
  ).toMatchObject({
    chargepointid: '2,3',
    maxresults: '2',
    includecomments: 'true',
    compact: 'false',
    verbose: 'true',
  });
  const text = JSON.stringify(result.content);
  for (const value of [
    'Comments: 2',
    '2025-05-02T10:00:00Z',
    'Charged Successfully',
    'Comments: 0',
  ])
    expect(text).toContain(value);
  expect(JSON.stringify(result)).not.toContain('hidden');
});

const enriched = { ...center, includeCommentSummary: true };
const unknown = { commentCount: null, latestCommentDate: null, latestCheckinStatus: null };

it('counts every record and selects a valid instant, never an older status', async () => {
  const titled = { CheckinStatusType: { Title: 'Older' } };
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockResolvedValueOnce(
    jsonResponse([
      {
        ID: 1,
        UserComments: [
          { ...titled, DateCreated: '2026-02-30T00:00:00Z' },
          { ...titled, DateCreated: '2025-05-02T12:00:00+03:00' },
          { DateCreated: '2025-05-02T10:00:00.12Z' },
          { ...titled, DateCreated: '2025-05-02T11:00:00.120+01:00' },
          { ...titled, DateCreated: '2025-05-02T10:00:00.119Z' },
        ],
      },
      { ID: 2, UserComments: [titled, {}, { DateCreated: 'bogus' }] },
      { ID: 3, UserComments: [] },
    ]),
  );
  const result = await runToolContract(findStations, enriched);
  expect(result.structuredContent).toMatchObject({
    stations: [
      {
        id: 1,
        commentCount: 5,
        latestCommentDate: '2025-05-02T10:00:00.12Z',
        latestCheckinStatus: null,
      },
      { id: 2, ...unknown, commentCount: 3 },
      { id: 3, ...unknown, commentCount: 0 },
    ],
  });
  expect(result.structuredContent).not.toHaveProperty('notice');
  expect(JSON.stringify(result.content)).not.toContain('Older');
});

it('distinguishes missing and unreadable lists from an explicit zero', async () => {
  upstream
    .mockResolvedValueOnce(jsonResponse(rows))
    .mockResolvedValueOnce(
      jsonResponse([{ ID: 1 }, { ID: 2, UserComments: [{}, null] }, { ID: 77, UserComments: [] }]),
    );
  const result = await runToolContract(findStations, enriched);
  expect(result.structuredContent).toMatchObject({
    stations: [unknown, unknown, unknown],
    notice: expect.stringContaining('unknown'),
  });
  expect(JSON.stringify(result.content)).toContain('Comments: unknown');
});

it('marks duplicate matches unknown and keeps the available dates of sparse check-ins', async () => {
  const DateCreated = '2025-06-01T00:00:00Z';
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockResolvedValueOnce(
    jsonResponse([
      { ID: 1, UserComments: null },
      { ID: 2, UserComments: [{ DateCreated, CheckinStatusType: { Title: ' ' } }] },
      { ID: 1, UserComments: [{ DateCreated }] },
      { ID: 3, UserComments: [{ DateCreated, CheckinStatusType: { Title: 123 } }] },
    ]),
  );
  const result = await runToolContract(findStations, enriched);
  const sparse = { commentCount: 1, latestCommentDate: DateCreated, latestCheckinStatus: null };
  expect(result.structuredContent).toMatchObject({ stations: [unknown, sparse, sparse] });
  expect(JSON.stringify(result.content)).toContain('Check-in: unknown');
});

it('enriches distinct valid IDs per slice without changing the cached pool', async () => {
  const ctx = createMockContext({ errors: findStations.errors });
  upstream
    .mockResolvedValueOnce(jsonResponse([0, 1, 1, 2].map((ID) => ({ ...FULL_POI_DETAIL, ID }))))
    .mockResolvedValueOnce(jsonResponse([{ ID: 1, UserComments: null }]))
    .mockResolvedValueOnce(jsonResponse([{ ID: 2, UserComments: 'broken' }]));
  const page = (offset: number, maxresults: number, includeCommentSummary = true) =>
    findStations.handler(
      findStations.input.parse({ ...center, offset, maxresults, includeCommentSummary }),
      ctx,
    );
  expect((await page(0, 1)).stations).toMatchObject([unknown]);
  expect((await page(0, 3)).stations).toMatchObject([
    unknown,
    { commentCount: 0 },
    { commentCount: 0 },
  ]);
  expect((await page(3, 1)).stations).toMatchObject([unknown]);
  expect((await page(4, 1)).stations).toEqual([]);
  expect((await page(1, 1, false)).stations[0]).not.toHaveProperty('commentCount');
  expect(
    upstream.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('chargepointid')),
  ).toEqual([null, '1', '2']);
});

it('batches a capped page once and composes partial results with existing notices', async () => {
  const pool = Array.from({ length: 501 }, (_, i) => ({ ...FULL_POI_DETAIL, ID: i + 1 }));
  upstream
    .mockResolvedValueOnce(jsonResponse(pool))
    .mockResolvedValueOnce(jsonResponse(pool.slice(1, 200)));
  const result = await runToolContract(findStations, {
    ...enriched,
    countrycode: 'zz',
    maxresults: 201,
  });
  expect(upstream).toHaveBeenCalledTimes(2);
  const params = new URL(String(upstream.mock.calls[1]?.[0])).searchParams;
  expect(params.get('maxresults')).toBe('200');
  expect(params.get('chargepointid')).toBe(
    pool
      .slice(0, 200)
      .map((row) => row.ID)
      .join(','),
  );
  expect(result.structuredContent).toMatchObject({ totalCount: 500, nextOffset: 200, shown: 200 });
  const stations = findStations.output.parse(result.structuredContent).stations;
  expect(stations[0]).toMatchObject(unknown);
  expect(stations[199]).toMatchObject({ id: 200, commentCount: 2 });
  for (const token of ['201', 'ZZ', 'offset 200', 'floor', 'unknown']) {
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(token));
    expect(JSON.stringify(result.content)).toContain(token);
  }
});

it('skips an empty page and rejects a non-boolean switch before any request', async () => {
  upstream.mockResolvedValueOnce(jsonResponse([]));
  const empty = await runToolContract(findStations, enriched);
  expect(empty.structuredContent).toMatchObject({ stations: [], totalCount: 0 });
  const field: string = 'includeCommentSummary';
  const invalid = await runToolContract(findStations, { ...center, [field]: 'maybe' });
  expect(invalid.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.InvalidParams },
  });
  expect(JSON.stringify(invalid.content)).toContain('includeCommentSummary');
  expect(upstream).toHaveBeenCalledOnce();
});

it.each([
  [403, 1],
  [503, 4],
])('preserves the page after a secondary HTTP %i', async (status, attempts) => {
  vi.useFakeTimers();
  upstream
    .mockResolvedValueOnce(jsonResponse(rows))
    .mockImplementation(async () => new Response(null, { status }));
  const pending = runToolContract(findStations, enriched);
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(upstream).toHaveBeenCalledTimes(attempts + 1);
  expect(result.structuredContent).toMatchObject({
    stations: [unknown, unknown, unknown],
    totalCount: 3,
    notice: expect.stringContaining('unknown'),
  });
  expect(JSON.stringify(result.content)).toContain('Comments: unknown');
});

it('compares fractional instants beyond milliseconds, keeping upstream order on ties', async () => {
  const latest = '2025-05-02T10:00:00.1232Z';
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockResolvedValueOnce(
    jsonResponse([
      {
        ID: 1,
        UserComments: [
          { DateCreated: '2025-05-02T10:00:00.1231Z', CheckinStatusType: { Title: 'Earlier' } },
          { DateCreated: latest, CheckinStatusType: { Title: 'Latest' } },
          { DateCreated: '2025-05-02T11:00:00.12320+01:00', CheckinStatusType: { Title: 'Tie' } },
        ],
      },
    ]),
  );
  const result = await runToolContract(findStations, { ...enriched, maxresults: 1 });
  expect(result.structuredContent).toMatchObject({
    stations: [{ commentCount: 3, latestCommentDate: latest, latestCheckinStatus: 'Latest' }],
  });
  expect(JSON.stringify(result.content)).toContain('Check-in: Latest');
});

it('aborts the in-flight summary request and rejects the handler on cancellation', async () => {
  const controller = new AbortController();
  const ctx = createMockContext({ errors: findStations.errors, signal: controller.signal });
  let reason: unknown;
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockImplementationOnce(async (_, options) => {
    controller.abort();
    reason = options?.signal?.reason;
    throw controller.signal.reason;
  });
  // fetchWithTimeout translates AbortError to the framework's cancellation error.
  await expect(findStations.handler(findStations.input.parse(enriched), ctx)).rejects.toMatchObject(
    {
      code: JsonRpcErrorCode.RequestCancelled,
      message: expect.stringContaining('was aborted'),
    },
  );
  expect(reason).toBe(controller.signal.reason);
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('propagates caller cancellation during enrichment', async () => {
  const controller = new AbortController();
  upstream.mockResolvedValueOnce(jsonResponse(rows)).mockImplementationOnce(async () => {
    controller.abort();
    throw controller.signal.reason;
  });
  const result = await runToolContract(findStations, enriched, {
    context: { signal: controller.signal },
  });
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result.content)).toContain('was aborted');
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('shares a single 50 s deadline across both retry ladders', async () => {
  vi.useFakeTimers();
  upstream
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))
    .mockResolvedValueOnce(jsonResponse(rows))
    .mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
            once: true,
          });
        }),
    );
  const started = Date.now();
  const pending = runToolContract(findStations, enriched).then((result) => ({
    result,
    elapsedMs: Date.now() - started,
  }));
  await vi.runAllTimersAsync();
  const { result, elapsedMs } = await pending;
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'upstream_unavailable' } },
  });
  expect(JSON.stringify(result.content)).toContain('deadline');
  expect(elapsedMs).toBe(50_000);
  expect(upstream).toHaveBeenCalledTimes(4);
});
