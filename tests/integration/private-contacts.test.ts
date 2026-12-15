/**
 * @fileoverview Private station text and detail identity across tool and resource caches.
 * @module tests/integration/private-contacts.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stationResource } from '@/mcp-server/resources/definitions/station.resource.js';
import { findStations } from '@/mcp-server/tools/definitions/find-stations.tool.js';
import { getStation } from '@/mcp-server/tools/definitions/get-station.tool.js';
import { getStationComments } from '@/mcp-server/tools/definitions/get-station-comments.tool.js';
import {
  getOpenChargeMapService,
  initOpenChargeMapService,
} from '@/services/openchargemap/openchargemap-service.js';
import { initReferenceDataService } from '@/services/reference-data/reference-data-service.js';
import { contentText } from '../fixtures/ocm.js';

const config = {
  baseUrl: 'https://api.openchargemap.io/v3',
  apiKey: 'test-key',
  referenceRefresh: false,
};
const upstream = vi.fn<() => Promise<Response>>();
const phrase =
  'Gate 2. Call +1 (202) 555-0142 or host@example.org. Try wa.me/host or 06221 / 123456. https://example.org,wa.me/handle;//t.me/host';
const masked =
  'Gate 2. Call [contact withheld] or [contact withheld]. Try [contact withheld] or [contact withheld]. https://example.org,[contact withheld];[contact withheld]';
const poi = {
  ID: 123,
  AddressInfo: { Latitude: 47, Longitude: -122, AccessComments: phrase },
  GeneralComments: phrase,
  UsageCost: phrase,
  UserComments: [{ Comment: 'Thank you!' }],
  OperatorInfo: { IsPrivateIndividual: true },
};

beforeEach(async () => {
  await initReferenceDataService(config);
  initOpenChargeMapService(config);
  vi.stubGlobal('fetch', upstream.mockReset());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([false, undefined])('retains free text when the private flag is %s', async (flag) => {
  upstream.mockResolvedValueOnce(
    Response.json([{ ...poi, OperatorInfo: { IsPrivateIndividual: flag } }]),
  );
  const result = await runToolContract(getStation, { id: 123 });
  expect(result.structuredContent).toMatchObject({
    station: { address: { accessComments: phrase }, usageCost: phrase, generalComments: phrase },
  });
  expect(contentText(result).match(/host@example/g)).toHaveLength(3);
});

it('masks private contacts before caching the search pool, both details and resource JSON', async () => {
  upstream.mockImplementation(async () => Response.json([poi]));
  const ctx = createMockContext({ errors: [...findStations.errors!, ...getStation.errors!] });
  const reads = vi.spyOn(ctx.state, 'get');
  const writes = vi.spyOn(ctx.state, 'set');
  const fields = { address: { accessComments: masked }, usageCost: masked };
  const detail = { ...fields, generalComments: masked };
  for (const _pass of ['cold', 'warm']) {
    const input = findStations.input.parse({ latitude: 47, longitude: -122 });
    const page = findStations.output.parse(await findStations.handler(input, ctx));
    expect(page.stations).toMatchObject([fields]);
    const pageText = contentText({ content: findStations.format!(page) });
    expect(pageText.match(/contact withheld/g)).toHaveLength(12);
    expect(pageText).not.toMatch(/host@example|555-0142|wa\.me|06221/);
    for (const includeComments of [false, true]) {
      const args = getStation.input.parse({ id: 123, includeComments });
      const record = getStation.output.parse(await getStation.handler(args, ctx));
      expect(record.station).toMatchObject(detail);
      expect(record.station.comments).toEqual(
        includeComments ? [{ comment: 'Thank you!' }] : undefined,
      );
      const text = contentText({ content: getStation.format!(record) });
      expect(text.match(/contact withheld/g)).toHaveLength(18);
      expect(text).not.toMatch(/host@example|555-0142|wa\.me|06221/);
    }
    expect(upstream).toHaveBeenCalledTimes(3);
  }
  expect(JSON.stringify(writes.mock.calls)).not.toMatch(/host@example|555-0142|wa\.me|06221/);
  for (const [key] of reads.mock.calls) {
    expect(key).not.toMatch(/^ocm-(search-v3-|poi-[a-f0-9]{32}$)/);
    expect(key).not.toMatch(/^ocm-(search-v4-|poi-v2-)/);
  }
  const resourceCtx = createMockContext({
    uri: new URL('openchargemap://station/123'),
    errors: stationResource.errors,
  });
  for (const _pass of ['cold', 'warm']) {
    const result = await stationResource.handler({ id: '123' }, resourceCtx);
    expect(stationResource.output?.parse(result)).toMatchObject({ station: detail });
    expect(JSON.stringify(result)).not.toMatch(/host@example|555-0142/);
  }
  expect(upstream).toHaveBeenCalledTimes(4);
});

it.each([
  { rows: [poi, { ID: 456 }] },
  { rows: [{ ID: 456 }, poi] },
  { rows: [poi, poi] },
  { rows: [poi, { ...poi, UserComments: [] }] },
])('selects unambiguous detail even with extra rows (%#)', async ({ rows }) => {
  upstream.mockImplementation(async () => Response.json(rows));
  const result = await runToolContract(getStation, { id: 123 });
  expect(result.structuredContent).toMatchObject({
    station: { id: 123, generalComments: masked },
  });
  expect(contentText(result)).toContain('Station 123');
  expect(contentText(result)).not.toContain('Station 456');
});

it.each([
  { rows: [{}] },
  { rows: [{ ID: '123' }] },
  { rows: [{ ID: 456 }] },
  { rows: [{ ID: 456 }, { ID: 789 }] },
  { rows: [poi, { ID: 456 }, { ...poi, UsageCost: 'Different' }] },
  { rows: [poi, { ...poi, UserComments: [] }] },
])('rejects inconsistent detail IDs (%#) without caching', async ({ rows }) => {
  const service = getOpenChargeMapService();
  const ctx = createMockContext();
  upstream.mockResolvedValueOnce(Response.json(rows)).mockResolvedValueOnce(Response.json([poi]));
  const read = () => service.getPoi(123, { includeComments: true }, ctx);
  await expect(read()).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
    data: { reason: 'upstream_unavailable', retryable: true },
  });
  await expect(read()).resolves.toMatchObject({ id: 123 });
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('reports ambiguous detail when the requested station has conflicting records', async () => {
  upstream.mockResolvedValueOnce(Response.json([poi, { ...poi, UsageCost: 'Different' }]));
  const result = await runToolContract(getStation, { id: 123 });
  expect(result.structuredContent).toMatchObject({
    error: { message: expect.stringContaining('multiple records') },
  });
  expect(contentText(result)).toContain('multiple records');
});

it('reports an unavailable station and comments on both surfaces when OCM ignores the ID', async () => {
  upstream.mockImplementation(async () => Response.json([{ ID: 456 }]));
  const results = [
    await runToolContract(getStation, { id: 123 }),
    await runToolContract(getStationComments, { id: 123 }),
  ];
  for (const result of results) {
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'upstream_unavailable',
          recovery: { hint: expect.stringContaining('Retry after a short delay') },
        },
      },
    });
    expect(contentText(result)).toContain('upstream_unavailable');
    expect(contentText(result)).toContain('Retry after a short delay');
  }
  const ctx = createMockContext({ errors: stationResource.errors });
  await expect(stationResource.handler({ id: '123' }, ctx)).rejects.toMatchObject({
    data: { reason: 'upstream_unavailable' },
  });
});

it('keeps masking per station across cached search pages', async () => {
  upstream.mockResolvedValueOnce(Response.json([{ ...poi, ID: 122, OperatorInfo: null }, poi]));
  const ctx = createMockContext({ errors: findStations.errors });
  const page = async (offset: number) => {
    const args = findStations.input.parse({ latitude: 47, longitude: -122, maxresults: 1, offset });
    return findStations.output.parse(await findStations.handler(args, ctx));
  };
  expect((await page(0)).stations).toMatchObject([{ id: 122, usageCost: phrase }]);
  expect((await page(1)).stations).toMatchObject([{ id: 123, usageCost: masked }]);
  expect((await page(2)).stations).toEqual([]);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it.each([
  { bad: null },
  { bad: [] },
  { bad: { Connections: [null] } },
  { bad: { UserComments: [{}, 1] } },
  { bad: { MediaItems: [null] } },
  { bad: { Connections: [[], {}] } },
  { bad: { MediaItems: {} } },
  { bad: { UserComments: 'invalid' } },
])('retries the entire malformed search without caching a partial result (%#)', async ({ bad }) => {
  vi.useFakeTimers();
  upstream.mockImplementation(async () => Response.json([poi, bad]));
  const ctx = createMockContext({ errors: findStations.errors });
  const writes = vi.spyOn(ctx.state, 'set');
  const search = () =>
    findStations.handler(findStations.input.parse({ latitude: 47, longitude: -122 }), ctx);
  const rejection = expect(search()).rejects.toMatchObject({
    code: JsonRpcErrorCode.ServiceUnavailable,
    data: { reason: 'upstream_unavailable', retryable: true },
  });
  await Promise.all([rejection, vi.runAllTimersAsync()]);
  expect(writes).not.toHaveBeenCalled();
  expect(upstream).toHaveBeenCalledTimes(4);
  upstream.mockResolvedValueOnce(Response.json([poi]));
  await expect(search()).resolves.toMatchObject({ stations: [{ id: 123 }] });
});

it('caches only the successful retry after an unreadable station', async () => {
  vi.useFakeTimers();
  upstream
    .mockResolvedValueOnce(Response.json([{ ...poi, Connections: [null] }]))
    .mockResolvedValueOnce(Response.json([poi]));
  const ctx = createMockContext();
  const read = () => getOpenChargeMapService().getPoi(123, { includeComments: true }, ctx);
  const [record] = await Promise.all([read(), vi.runAllTimersAsync()]);
  expect(record).toMatchObject({ id: 123, comments: [{ comment: 'Thank you!' }] });
  await expect(read()).resolves.toMatchObject({ id: 123 });
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('reports malformed station lists consistently in tools and the resource', async () => {
  vi.useFakeTimers();
  upstream.mockImplementation(async () => Response.json([{ ...poi, UserComments: [null] }]));
  const results = Promise.all([
    runToolContract(getStation, { id: 123, includeComments: true }),
    runToolContract(getStationComments, { id: 123 }),
    runToolContract(findStations, { latitude: 47, longitude: -122 }),
  ]);
  const ctx = createMockContext({ errors: stationResource.errors });
  const rejection = expect(stationResource.handler({ id: '123' }, ctx)).rejects.toMatchObject({
    data: { reason: 'upstream_unavailable', retryable: true },
  });
  await Promise.all([rejection, vi.runAllTimersAsync()]);
  for (const result of await results) {
    expect(result.structuredContent).toMatchObject({
      error: {
        data: {
          reason: 'upstream_unavailable',
          retryable: true,
          recovery: { hint: expect.any(String) },
        },
      },
    });
    expect(contentText(result)).toContain('upstream_unavailable');
  }
});

it('keeps absent private notes absent', async () => {
  upstream.mockResolvedValueOnce(Response.json([{ ID: 123, OperatorInfo: poi.OperatorInfo }]));
  const result = await runToolContract(getStation, { id: 123 });
  expect(result.structuredContent).toMatchObject({ station: { id: 123 } });
  expect(JSON.stringify(result)).not.toMatch(/accessComments|usageCost|generalComments|withheld/);
});
