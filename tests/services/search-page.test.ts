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

const mixedSite = {
  ID: 1,
  AddressInfo: { Latitude: 47.668, Longitude: -122.387 },
  Connections: [
    { ConnectionTypeID: 2, PowerKW: 50, LevelID: 3 },
    { ConnectionTypeID: 32, PowerKW: 150, LevelID: 3 },
  ],
};

it('keeps a station with separate connector and power matches and no distance by default', async () => {
  upstream.mockResolvedValueOnce(jsonResponse([mixedSite]));
  const result = await runToolContract(findStations, {
    ...center,
    connectiontypeid: 2,
    minpowerkw: 150,
  });
  expect(result.structuredContent).toMatchObject({
    stations: [{ id: 1, connections: [{ powerKW: 50 }, { powerKW: 150 }] }],
    totalCount: 1,
  });
  expect(result.structuredContent).not.toHaveProperty('stations.0.distance');
  expect(result.structuredContent).not.toHaveProperty('unknownCapacityCount');
  expect(result.structuredContent).not.toHaveProperty('stations.0.chargePointBasis');
});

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

const box = { boundingbox: { sw_lat: 47, sw_lng: -123, ne_lat: 48, ne_lng: -122 } };
const route = { route: [center, { latitude: 47.7, longitude: -122.3 }] };

function nearby(ID: number, Distance = ID / 1000) {
  return { ID, AddressInfo: { ...mixedSite.AddressInfo, Distance, DistanceUnit: 1 } };
}

it.each(['KM', 'Miles'] as const)(
  'checks the original %s radius before rounding and counting',
  async (distanceUnit) => {
    upstream.mockResolvedValueOnce(jsonResponse([nearby(3, 1.0001), nearby(2, 1), mixedSite]));
    const result = await runToolContract(findStations, { ...center, distance: 1, distanceUnit });
    expect(result.structuredContent).toMatchObject({
      totalCount: 2,
      stations: [{ id: 2 }, { id: 1 }],
    });
    expect(JSON.stringify(result.content)).not.toContain('id 3,');
  },
);

it('does not expand for a lookahead in the padded strip', async () => {
  upstream.mockResolvedValueOnce(
    jsonResponse(Array.from({ length: 501 }, (_, i) => nearby(i + 1))),
  );
  const result = await runToolContract(findStations, { ...center, distance: 0.5, offset: 499 });
  expect(result.structuredContent).toMatchObject({ totalCount: 500, stations: [{ id: 500 }] });
  expect(result.structuredContent).not.toHaveProperty('truncated');
  expect(upstream).toHaveBeenCalledOnce();
});

it.each([0.1, 25])(
  'discloses explicit distance %s alongside box and limit notices',
  async (distance) => {
    upstream.mockResolvedValueOnce(jsonResponse([]));
    const result = await runToolContract(findStations, {
      ...box,
      distance,
      countrycode: 'ZZ',
      maxresults: 801,
    });
    for (const message of [
      `distance=${distance}`,
      'not applied',
      'center',
      'ZZ',
      '801',
      'No charging stations',
    ]) {
      expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(message));
      expect(JSON.stringify(result.content)).toContain(message);
    }
    const ordinary = await runToolContract(findStations, { ...box, distanceUnit: 'Miles' });
    expect(ordinary.structuredContent).not.toHaveProperty('notice');
    expect(ordinary.structuredContent).toHaveProperty(
      'searchSummary',
      expect.stringContaining('Miles'),
    );
  },
);

it('reports the basis per row and counts unknown capacity across the pool', async () => {
  const pool = [
    { ...nearby(1), NumberOfPoints: 0, Connections: [{ Quantity: 20 }] },
    { ...nearby(2), NumberOfPoints: 2 },
    { ...nearby(3), Connections: [{ Quantity: 2 }, { Quantity: null }] },
    nearby(4),
  ];
  upstream.mockImplementation(async () => jsonResponse(pool));
  for (const [offset, basis] of ['reported', 'estimated', 'unknown'].entries()) {
    const result = await runToolContract(findStations, {
      ...center,
      offset,
      maxresults: 1,
      minchargepoints: 2,
    });
    expect(result.structuredContent).toMatchObject({
      totalCount: 3,
      stations: [{ id: offset + 2, chargePointBasis: basis }],
      unknownCapacityCount: 1,
      notice: expect.stringMatching(/1 .*unknown capacity/i),
    });
    expect(JSON.stringify(result.content)).toContain(basis);
  }
  const known = await runToolContract(findStations, {
    ...center,
    minchargepoints: 2,
    distance: 0.003,
  });
  expect(known.structuredContent).toHaveProperty('unknownCapacityCount', 0);
  expect(known.structuredContent).not.toHaveProperty('notice');
  expect(JSON.stringify(known.content)).toContain('unknownCapacityCount:** 0');
});

it.each([
  [center, 'distance', {}, ''],
  [box, 'boundingbox', { operatorid: 5 }, 'operatorid'],
  [route, 'distance', { statustypeid: 0, countrycode: 'us' }, 'statustypeid, countrycode'],
  [center, 'distance', { countrycode: 'zz' }, ''],
] as const)(
  'suggests only applied filters for %j with %s and %j',
  async (area, field, filters, expected) => {
    upstream.mockResolvedValueOnce(jsonResponse([]));
    const result = await runToolContract(findStations, { ...area, ...filters });
    const advice = `Widen the ${field}.${expected ? ` Relax ${expected}.` : ''} Verify the coordinates`;
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(advice));
    expect(JSON.stringify(result.content)).toContain(advice);
  },
);

it.each([center, route])('respects the distance ceiling in empty results (%#)', async (area) => {
  upstream.mockResolvedValueOnce(jsonResponse([]));
  const result = await runToolContract(findStations, { ...area, distance: 500, operatorid: 5 });
  expect(result.structuredContent).toMatchObject({ totalCount: 0, stations: [] });
  expect(upstream).toHaveBeenCalledOnce();
  for (const surface of [result.structuredContent, result.content]) {
    expect(JSON.stringify(surface)).toContain('distance is already at its maximum');
    expect(JSON.stringify(surface)).toContain('Relax operatorid.');
    expect(JSON.stringify(surface)).not.toContain('Widen the distance');
  }
});

it('grows past an exact end of filtered matches and reuses the deepest pool', async () => {
  const data = Array.from({ length: 2002 }, (_, i) => ({
    ...nearby(i + 1),
    NumberOfPoints: [10, 2001, 2002].includes(i + 1) ? 2 : 1,
  }));
  upstream.mockImplementation(async (url) =>
    jsonResponse(data.slice(0, Number(new URL(String(url)).searchParams.get('maxresults')))),
  );
  const ctx = createMockContext({ errors: findStations.errors });
  const page = (offset: number, maxresults: number) =>
    findStations.handler(
      findStations.input.parse({ ...center, minchargepoints: 2, offset, maxresults }),
      ctx,
    );
  expect((await page(0, 1)).stations.map((s) => s.id)).toEqual([10]);
  expect((await page(1, 2)).stations.map((s) => s.id)).toEqual([2001, 2002]);
  expect((await page(0, 2)).stations.map((s) => s.id)).toEqual([10, 2001]);
  expect(
    upstream.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('maxresults')),
  ).toEqual(['501', '2001', '5001']);
});
const ordered = Array.from({ length: 501 }, (_, i) => nearby(i + 1));

it('does not overwrite a deeper cache entry when a shallow request arrives late', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<Response>();
  upstream
    .mockImplementationOnce(() => {
      entered.resolve();
      return release.promise;
    })
    .mockResolvedValueOnce(jsonResponse(ordered))
    .mockResolvedValueOnce(jsonResponse(ordered));
  const ctx = createMockContext({ errors: findStations.errors });
  const page = (offset: number) =>
    findStations.handler(findStations.input.parse({ ...center, offset }), ctx);
  const shallow = page(0);
  await entered.promise;
  const deep = await page(500);
  release.resolve(jsonResponse(ordered));
  await shallow;
  expect(deep.stations.map((s) => s.id)).toEqual([501]);
  expect((await page(500)).stations.map((s) => s.id)).toEqual([501]);
  expect(upstream).toHaveBeenCalledTimes(3);
});

it('grows the unknown capacity count with the spatial pool', async () => {
  upstream.mockImplementation(async () => jsonResponse(ordered));
  const first = await runToolContract(findStations, {
    ...center,
    minchargepoints: 2,
    maxresults: 1,
  });
  const last = await runToolContract(findStations, { ...center, minchargepoints: 2, offset: 500 });
  expect(first.structuredContent).toMatchObject({
    totalCount: 500,
    unknownCapacityCount: 500,
    nextOffset: 1,
  });
  expect(last.structuredContent).toMatchObject({
    totalCount: 501,
    unknownCapacityCount: 501,
    stations: [{ id: 501 }],
  });
  expect(JSON.stringify(last.content)).toContain('501 retrieved');
});

it('never claims an empty area when no single connection matched a capped spatial pool', async () => {
  upstream.mockImplementation(async (url) =>
    jsonResponse(
      Array.from(
        { length: Number(new URL(String(url)).searchParams.get('maxresults')) },
        (_, i) => ({ ...nearby(i + 1), Connections: mixedSite.Connections }),
      ),
    ),
  );
  const result = await runToolContract(findStations, {
    ...enriched,
    connectiontypeid: 2,
    minpowerkw: 150,
    sameConnection: true,
  });
  expect(upstream).toHaveBeenCalledTimes(3);
  expect(result.structuredContent).toMatchObject({ totalCount: 0, stations: [], truncated: true });
  for (const surface of [result.structuredContent, result.content]) {
    expect(JSON.stringify(surface)).toContain('Relax sameConnection');
    expect(JSON.stringify(surface)).toContain('holds more stations');
  }
});

it('does not expose unstable rows when a deeper search fails across a split tie', async () => {
  vi.useFakeTimers();
  const data = [...ordered.slice(0, 498), nearby(499, 1), nearby(500, 1), nearby(501, 1)];
  upstream
    .mockResolvedValueOnce(jsonResponse(data))
    .mockImplementation(async () => new Response(null, { status: 503 }));
  const pending = runToolContract(findStations, { ...center, offset: 497 });
  await vi.runAllTimersAsync();
  const result = await pending;
  expect(result.structuredContent).toMatchObject({ stations: [{ id: 498 }], truncated: true });
  expect(result.structuredContent).not.toHaveProperty('nextOffset');
  expect(JSON.stringify(result.content)).toContain('Retry the same offset');
});

it('shares the deadline through promotion and summary hydration', async () => {
  vi.useFakeTimers();
  upstream
    .mockResolvedValueOnce(jsonResponse(ordered))
    .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '30' } }))
    .mockResolvedValueOnce(jsonResponse(ordered))
    .mockImplementation(
      (_url, options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
            once: true,
          });
        }),
    );
  const start = Date.now();
  const pending = runToolContract(findStations, { ...enriched, offset: 500 }).then((result) => ({
    result,
    elapsedMs: Date.now() - start,
  }));
  await vi.runAllTimersAsync();
  const { result, elapsedMs } = await pending;
  expect(elapsedMs).toBe(50000);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'upstream_unavailable' } },
  });
  expect(JSON.stringify(result.content)).toContain('deadline');
  expect(upstream).toHaveBeenCalledTimes(5);
});

it.each([-1, 1.5, 2147483648])('rejects afterId %d outside the cursor domain', async (afterId) => {
  const result = await runToolContract(findStations, { countrycode: 'DE', afterId });
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_arguments' } },
  });
  expect(JSON.stringify(result.content)).toContain('afterId');
  expect(upstream).not.toHaveBeenCalled();
});

it('pages before a split tie without expanding and expands before returning a tied station', async () => {
  const data = [...ordered.slice(0, 499), nearby(503, 0.5), nearby(501, 0.5), nearby(502, 0.5)];
  upstream
    .mockResolvedValueOnce(jsonResponse(data.slice(0, 501)))
    .mockResolvedValueOnce(jsonResponse(data));
  const ctx = createMockContext({ errors: findStations.errors });
  const page = (offset: number) =>
    findStations.handler(findStations.input.parse({ ...center, offset, maxresults: 1 }), ctx);
  expect((await page(498)).stations[0]?.id).toBe(499);
  expect(upstream).toHaveBeenCalledOnce();
  for (const [offset, id] of [
    [499, 501],
    [500, 502],
    [501, 503],
  ] as const) {
    expect((await page(offset)).stations[0]?.id).toBe(id);
  }
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('sorts apparent ties using raw distances and real ties by ID', async () => {
  upstream.mockResolvedValueOnce(
    jsonResponse([nearby(9, 0.501), nearby(7, 0.501), nearby(1, 0.502)]),
  );
  const result = await runToolContract(findStations, box);
  expect(result.structuredContent).toMatchObject({
    stations: [
      { id: 7, distance: 0.5 },
      { id: 9, distance: 0.5 },
      { id: 1, distance: 0.5 },
    ],
  });
});

it('does not trust a missing lookahead distance or page a missing distance prematurely', async () => {
  const data = [...ordered.slice(0, 500), { ...mixedSite, ID: 502 }];
  upstream
    .mockResolvedValueOnce(jsonResponse(data))
    .mockResolvedValueOnce(jsonResponse([...data, nearby(501)]));
  const result = await runToolContract(findStations, { ...center, offset: 500 });
  expect(result.structuredContent).toMatchObject({
    totalCount: 502,
    stations: [{ id: 501 }, { id: 502 }],
  });
  expect(upstream).toHaveBeenCalledTimes(2);
});

it('reports an outstanding remainder at maximum depth without claiming completeness', async () => {
  upstream.mockImplementation(async (url) =>
    jsonResponse(
      Array.from({ length: Number(new URL(String(url)).searchParams.get('maxresults')) }, (_, i) =>
        nearby(i + 1),
      ),
    ),
  );
  const result = await runToolContract(findStations, { ...box, distance: 25, offset: 4999 });
  expect(result.structuredContent).toMatchObject({
    totalCount: 5000,
    stations: [{ id: 5000 }],
    truncated: true,
  });
  expect(result.structuredContent).not.toHaveProperty('nextOffset');
  for (const surface of [result.structuredContent, result.content]) {
    expect(JSON.stringify(surface)).toContain('not applied');
    expect(JSON.stringify(surface)).toContain('split the box');
    expect(JSON.stringify(surface)).not.toContain('every station');
  }
  const edge = await runToolContract(findStations, { ...center, offset: 4999 });
  expect(edge.structuredContent).toMatchObject({ stations: [{ id: 5000 }], truncated: true });
  expect(edge.structuredContent).not.toHaveProperty('nextOffset');
  for (const surface of [edge.structuredContent, edge.content]) {
    expect(JSON.stringify(surface)).toContain('new centers');
  }
});

it.each([
  [400, 'upstream_unavailable'],
  [401, 'auth_failed'],
] as const)('preserves a permanent HTTP %i failure while expanding', async (status, reason) => {
  upstream
    .mockResolvedValueOnce(jsonResponse(ordered))
    .mockResolvedValueOnce(new Response(null, { status }));
  const result = await runToolContract(findStations, { ...center, offset: 499 });
  expect(result.structuredContent).toMatchObject({ error: { data: { reason, retryable: false } } });
  expect(JSON.stringify(result.content)).toContain(reason);
  expect(upstream).toHaveBeenCalledTimes(2);
});

it.each([false, true])(
  'only returns a partial page after retries with a stable prefix (all tied: %s)',
  async (allTied) => {
    vi.useFakeTimers();
    const data = allTied ? ordered.map(({ ID }) => nearby(ID, 1)) : ordered;
    upstream
      .mockResolvedValueOnce(jsonResponse(data))
      .mockImplementation(async () => new Response(null, { status: 503 }));
    const pending = runToolContract(findStations, { ...center, offset: 499 });
    await vi.runAllTimersAsync();
    const result = await pending;
    expect(upstream).toHaveBeenCalledTimes(5);
    if (allTied) {
      expect(result.structuredContent).toMatchObject({
        error: { data: { reason: 'upstream_unavailable' } },
      });
      expect(JSON.stringify(result.content)).toContain('upstream_unavailable');
    } else {
      expect(result.structuredContent).toMatchObject({
        stations: [{ id: 500 }],
        totalCount: 500,
        truncated: true,
      });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
      for (const surface of [result.structuredContent, result.content]) {
        expect(JSON.stringify(surface)).toContain('partial');
        expect(JSON.stringify(surface)).toContain('Retry the same offset');
        expect(JSON.stringify(surface)).not.toContain('every station');
      }
    }
  },
);

it('honors caller cancellation even with an available fallback', async () => {
  const controller = new AbortController();
  upstream.mockResolvedValueOnce(jsonResponse(ordered)).mockImplementationOnce(async () => {
    controller.abort();
    throw controller.signal.reason;
  });
  const result = await runToolContract(
    findStations,
    { ...center, offset: 499 },
    { context: { signal: controller.signal } },
  );
  expect(result.structuredContent).toMatchObject({
    error: { code: JsonRpcErrorCode.RequestCancelled },
  });
  expect(JSON.stringify(result.content)).toContain('was aborted');
});

it('keeps station-wide and single-connection searches in separate cache entries', async () => {
  upstream.mockImplementation(async () => jsonResponse([mixedSite]));
  const ctx = createMockContext({ errors: findStations.errors });
  for (const sameConnection of [undefined, true, false, true]) {
    const result = await findStations.handler(
      findStations.input.parse({ ...center, sameConnection, connectiontypeid: 2, minpowerkw: 150 }),
      ctx,
    );
    expect(result.stations).toHaveLength(sameConnection ? 0 : 1);
  }
  expect(upstream).toHaveBeenCalledTimes(2);
});

it.each([
  [{ connectiontypeid: 2, minpowerkw: 150 }, []],
  [{ connectiontypeid: 2, minpowerkw: 50 }, [1]],
  [{ connectiontypeid: [2, 32], levelid: [2, 3], minpowerkw: 150 }, [1, 2]],
  [{ connectiontypeid: 32, levelid: 3 }, [1, 3]],
  [{ levelid: 2 }, [2]],
  [{}, [1, 2, 3, 4, 5]],
] satisfies [Record<string, number | number[]>, number[]][])(
  'matches only supplied criteria on one connection: %j',
  async (criteria, expected) => {
    upstream.mockResolvedValueOnce(
      jsonResponse([
        mixedSite,
        {
          ...nearby(2),
          Connections: [{ ConnectionType: { ID: 32 }, Level: { ID: 2 }, PowerKW: 150 }],
        },
        { ...nearby(3), Connections: [{ ConnectionTypeID: 32, LevelID: 3, PowerKW: null }] },
        { ...nearby(4), Connections: [{ ConnectionTypeID: 32, PowerKW: 150 }] },
        nearby(5),
      ]),
    );
    const result = await runToolContract(findStations, {
      ...center,
      ...criteria,
      sameConnection: true,
    });
    const { stations } = findStations.output.parse(result.structuredContent);
    expect(stations.map((s) => s.id).sort()).toEqual(expected);
    expect(result.structuredContent).toHaveProperty('totalCount', expected.length);
    if (expected.includes(1)) expect(stations.find((s) => s.id === 1)?.connections).toHaveLength(2);
    for (const surface of [result.structuredContent, result.content])
      expect(JSON.stringify(surface)).toContain('sameConnection=true');
  },
);

const country = { countrycode: 'de', maxresults: 2 };
it('uses only scanned IDs for cursor progress, then exhausts on an exact page', async () => {
  const data = [nearby(1), { ...nearby(2), NumberOfPoints: 1 }, nearby(3), nearby(4)];
  upstream
    .mockResolvedValueOnce(jsonResponse(data.slice(0, 3)))
    .mockResolvedValueOnce(jsonResponse([{ ID: 1, UserComments: [] }]))
    .mockResolvedValueOnce(jsonResponse(data.slice(2)))
    .mockResolvedValueOnce(jsonResponse([]));
  const first = await runToolContract(findStations, {
    ...country,
    minchargepoints: 2,
    includeCommentSummary: true,
  });
  expect(first.structuredContent).toMatchObject({
    stations: [{ id: 1, commentCount: 0, chargePointBasis: 'unknown' }],
    totalCount: 1,
    unknownCapacityCount: 1,
    nextAfterId: 2,
    truncated: true,
  });
  expect(first.structuredContent).not.toHaveProperty('nextOffset');
  expect(first.structuredContent).not.toHaveProperty('stations.0.distance');
  expect(first.structuredContent).not.toHaveProperty('stations.0.distanceUnit');
  for (const surface of [first.structuredContent, first.content]) {
    for (const token of ['country=DE', 'afterId=0', 'afterId=2'])
      expect(JSON.stringify(surface)).toContain(token);
    expect(JSON.stringify(surface)).not.toContain('Widen');
  }
  const last = await runToolContract(findStations, { ...country, minchargepoints: 2, afterId: 2 });
  expect(last.structuredContent).toMatchObject({ stations: [{ id: 3 }, { id: 4 }], totalCount: 2 });
  expect(last.structuredContent).not.toHaveProperty('nextAfterId');
  expect(last.structuredContent).not.toHaveProperty('truncated');
  const past = await runToolContract(findStations, {
    ...country,
    minchargepoints: 2,
    afterId: 2147483647,
  });
  expect(past.structuredContent).toMatchObject({ stations: [], totalCount: 0 });
  expect(past.structuredContent).not.toHaveProperty('nextAfterId');
  const urls = upstream.mock.calls.map(([url]) =>
    Object.fromEntries(new URL(String(url)).searchParams),
  );
  expect(urls).toMatchObject([
    { countrycode: 'DE', sortby: 'id_asc', maxresults: '3', greaterthanid: '0' },
    { chargepointid: '1' },
    { greaterthanid: '2' },
    { greaterthanid: '2147483647' },
  ]);
  expect(urls[0]).not.toHaveProperty('latitude');
});

it('continues a filtered country page past placeholder coordinates without joining summaries', async () => {
  upstream.mockResolvedValueOnce(
    jsonResponse([
      { ...nearby(1), NumberOfPoints: 1 },
      { ID: 2, AddressInfo: { Latitude: 0, Longitude: 0 } },
      nearby(3),
    ]),
  );
  const result = await runToolContract(findStations, {
    ...country,
    minchargepoints: 2,
    distance: 25,
    includeCommentSummary: true,
  });
  expect(result.structuredContent).toMatchObject({
    stations: [],
    totalCount: 0,
    nextAfterId: 2,
    truncated: true,
    unknownCapacityCount: 0,
  });
  for (const surface of [result.structuredContent, result.content]) {
    const text = JSON.stringify(surface);
    for (const token of ['Skipped 1', 'afterId=2', 'not applied']) expect(text).toContain(token);
    expect(text).not.toMatch(/No charging stations|Widen/);
  }
  expect(upstream).toHaveBeenCalledOnce();
});

it.each([
  { ...center, afterId: 0 },
  { ...box, afterId: 1 },
  { ...route, afterId: 1 },
  { ...country, offset: 1 },
  { countrycode: 'ZZ' },
  {},
])('rejects invalid location %j before fetch', async (input) => {
  const result = await runToolContract(findStations, input);
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'invalid_location' } },
  });
  expect(JSON.stringify(result.content)).toContain('invalid_location');
  expect(upstream).not.toHaveBeenCalled();
});

it.each(
  [
    [{}],
    [nearby(9)],
    [nearby(10), nearby(10)],
    [nearby(10), nearby(11), nearby(10)],
    [nearby(2147483648)],
    ...['AT', 42, ''].map((ISOCode) => [
      { ID: 10, AddressInfo: { ...mixedSite.AddressInfo, Country: { ISOCode } } },
    ]),
  ].map((data) => ({ data })),
)('rejects a malformed country response $data', async ({ data }) => {
  upstream.mockResolvedValueOnce(jsonResponse(data));
  const result = await runToolContract(findStations, { ...country, afterId: 9 });
  expect(result.structuredContent).toMatchObject({
    error: { data: { reason: 'upstream_unavailable', retryable: true } },
  });
  expect(JSON.stringify(result.content)).toContain('upstream_unavailable');
  expect(upstream).toHaveBeenCalledOnce();
});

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
  const pool = Array.from({ length: 2001 }, (_, i) => nearby(i + 1));
  upstream
    .mockResolvedValueOnce(jsonResponse(pool.slice(0, 501)))
    .mockResolvedValueOnce(jsonResponse(pool))
    .mockResolvedValueOnce(
      jsonResponse(
        pool.slice(1, 800).map(({ ID }) => ({ ID, UserComments: FULL_POI_DETAIL.UserComments })),
      ),
    );
  const result = await runToolContract(findStations, {
    ...enriched,
    countrycode: 'zz',
    maxresults: 801,
  });
  expect(upstream).toHaveBeenCalledTimes(3);
  const params = new URL(String(upstream.mock.calls[2]?.[0])).searchParams;
  expect(params.get('maxresults')).toBe('800');
  expect(params.get('chargepointid')).toBe(
    pool
      .slice(0, 800)
      .map((row) => row.ID)
      .join(','),
  );
  expect(result.structuredContent).toMatchObject({ totalCount: 2000, nextOffset: 800, shown: 800 });
  const stations = findStations.output.parse(result.structuredContent).stations;
  expect(stations[0]).toMatchObject(unknown);
  expect(stations[799]).toMatchObject({ id: 800, commentCount: 2 });
  for (const token of ['801', 'ZZ', 'offset 800', 'floor', 'unknown']) {
    expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining(token));
    expect(JSON.stringify(result.content)).toContain(token);
  }
});

it('keeps every row with unknown summaries when the encoded request is too long', async () => {
  const data = Array.from({ length: 800 }, (_, i) => nearby(10_000_000 + i, i / 1000));
  upstream
    .mockResolvedValueOnce(jsonResponse(data.slice(0, 501)))
    .mockResolvedValueOnce(jsonResponse(data));
  const result = await runToolContract(findStations, { ...enriched, maxresults: 800 });
  const { stations } = findStations.output.parse(result.structuredContent);
  expect(stations).toHaveLength(800);
  expect(stations.every((s) => s.commentCount === null)).toBe(true);
  for (const surface of [result.structuredContent, result.content])
    expect(JSON.stringify(surface)).toContain('smaller page');
  expect(upstream).toHaveBeenCalledTimes(2);
  expect(result.structuredContent).toHaveProperty('notice', expect.stringContaining('unknown'));
  expect(JSON.stringify(result.content)).toContain('Comments: unknown');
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
