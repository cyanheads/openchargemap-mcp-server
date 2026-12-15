/**
 * @fileoverview Regression coverage for faithful connector, provider, and comment output.
 * @module tests/tools/station-fidelity
 */
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { beforeEach, expect, it, vi } from 'vitest';
import { stationResource } from '@/mcp-server/resources/definitions/station.resource.js';
import { findStations } from '@/mcp-server/tools/definitions/find-stations.tool.js';
import { getStation } from '@/mcp-server/tools/definitions/get-station.tool.js';
import { getStationComments } from '@/mcp-server/tools/definitions/get-station-comments.tool.js';
import { buildReliabilityNote } from '@/services/openchargemap/attribution.js';
import { initOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';
import { initReferenceDataService } from '@/services/reference-data/reference-data-service.js';
import { contentText, FULL_POI_DETAIL, jsonResponse } from '../fixtures/ocm.js';

const fetchWithTimeout = vi.hoisted(() => vi.fn());
vi.mock('@cyanheads/mcp-ts-core/utils', async (actual) => ({
  ...(await actual<typeof import('@cyanheads/mcp-ts-core/utils')>()),
  fetchWithTimeout,
}));
const config = {
  apiKey: 'test',
  baseUrl: 'https://api.openchargemap.io/v3',
  referenceRefresh: false,
};
beforeEach(async () => {
  fetchWithTimeout.mockReset();
  await initReferenceDataService(config);
  initOpenChargeMapService(config);
});

it('keeps sparse media objects out of detail and retains zero-valued check-in IDs', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ID: 123,
        Connections: null,
        MediaItems: [{}, { ItemURL: null }, { ItemURL: 'https://example.org/a.png' }],
        UserComments: [{ CheckinStatusTypeID: 0 }],
      },
    ]),
  );
  const result = await runToolContract(getStation, { id: 123, includeComments: true });
  expect(result.structuredContent).toMatchObject({
    station: {
      connections: [],
      media: [{ url: 'https://example.org/a.png' }],
      comments: [{ checkinStatusId: 0 }],
    },
  });
  expect(contentText(result)).toContain('https://example.org/a.png');
});

it('preserves planned commissioning and source keys without requiring expanded records', async () => {
  const fields = {
    datePlanned: '2025-10-29T00:00:00Z',
    dataProviderReference: '000123',
    operatorReference: '*A*',
  };
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ID: 468928,
        AddressInfo: { Latitude: 47, Longitude: -122 },
        DatePlanned: '2025-10-29T00:00:00Z',
        DataProvidersReference: '000123',
        OperatorsReference: '*A*',
      },
    ]),
  );
  const search = await runToolContract(findStations, { latitude: 47, longitude: -122 });
  const detail = await runToolContract(getStation, { id: 468928 });
  expect(search.structuredContent).toMatchObject({ stations: [fields] });
  expect(detail.structuredContent).toMatchObject({ station: fields });
  expect(detail.structuredContent).toMatchObject({
    reliabilityNote: 'Listing has never been verified.',
  });
  for (const result of [search, detail]) {
    const text = contentText(result);
    expect(text).toContain('planned commissioning 2025-10-29T00:00:00Z');
    expect(text).toContain('Data provider reference: 000123');
    expect(text).toContain('Operator reference: \\*A\\*');
    expect(text).toContain('operational state unknown');
  }
  const record = await stationResource.handler(
    { id: '468928' },
    createMockContext({ errors: stationResource.errors }),
  );
  expect(stationResource.output?.parse(record)).toMatchObject({ station: fields });
});

it('keeps station keys distinct when provider terms are shared and omits null fields', async () => {
  const site = {
    AddressInfo: { Latitude: 47, Longitude: -122 },
    DataProvider: { ID: 2, License: 'Shared license' },
    StatusType: { ID: 50, Title: 'Operational', IsOperational: true },
  };
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      { ...site, ID: 1, DataProvidersReference: '0', DatePlanned: '2024-04-01T00:00:00Z' },
      { ...site, ID: 2, DataProvidersReference: '002', DatePlanned: null },
      { ...site, ID: 3, DataProvidersReference: null, OperatorsReference: null },
    ]),
  );
  const result = await runToolContract(findStations, { latitude: 47, longitude: -122 });
  expect(result.structuredContent).toMatchObject({
    stations: [
      {
        id: 1,
        isOperational: true,
        datePlanned: '2024-04-01T00:00:00Z',
        dataProviderReference: '0',
      },
      { id: 2, dataProviderReference: '002' },
      { id: 3 },
    ],
  });
  expect(result.structuredContent).not.toHaveProperty('stations.1.datePlanned');
  expect(result.structuredContent).not.toHaveProperty('stations.2.dataProviderReference');
  expect(result.structuredContent).not.toHaveProperty('stations.2.operatorReference');
  const text = contentText(result);
  expect(text.match(/Data provider reference: \d+/g)).toEqual([
    'Data provider reference: 0',
    'Data provider reference: 002',
  ]);
  expect(text.match(/Shared license/g)).toHaveLength(1);
  expect(text.match(/planned commissioning/g)).toHaveLength(1);
  expect(text).not.toContain('Operator reference:');
});

it('renders sparse check-in IDs independently of titles and verdicts', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ID: 102,
        UserComments: [
          { CheckinStatusTypeID: 10, Comment: 'A < B & C' },
          { CheckinStatusType: { ID: 0, IsPositive: false } },
        ],
      },
    ]),
  );
  const comments = await runToolContract(getStationComments, { id: 102 });
  const detail = await runToolContract(getStation, { id: 102, includeComments: true });
  const rows = [{ checkinStatusId: 10 }, { checkinStatusId: 0, checkinStatusIsPositive: false }];
  expect(comments.structuredContent).toMatchObject({ comments: rows });
  expect(detail.structuredContent).toMatchObject({ station: { comments: rows } });
  for (const result of [comments, detail]) {
    expect(contentText(result)).toContain('anonymous (check-in #10): A < B & C');
    expect(contentText(result)).toContain('anonymous (check-in #0, good visit: no)');
  }
});

it('keeps failed visits on fresh stations with no registry status even past the last page', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    vi.setSystemTime(new Date('2026-12-02T00:00:00Z'));
    fetchWithTimeout.mockResolvedValue(
      jsonResponse([
        {
          ID: 107,
          AddressInfo: { Latitude: 47, Longitude: -122 },
          StatusType: null,
          DateLastVerified: '2026-12-01T00:00:00Z',
          UserComments: [{ CheckinStatusType: { ID: 20, IsPositive: false } }],
        },
      ]),
    );
    const detail = await runToolContract(getStation, { id: 107, includeComments: true });
    const comments = await runToolContract(getStationComments, { id: 107, offset: 1 });
    expect(comments.structuredContent).toMatchObject({ comments: [], totalComments: 1 });
    const warning = '1 of 1 comment(s) on record report a fault or a failed visit.';
    for (const result of [detail, comments]) {
      expect(result.structuredContent).toMatchObject({ reliabilityNote: warning });
      expect(contentText(result)).toContain(warning);
    }
    const resource = await stationResource.handler(
      { id: '107' },
      createMockContext({ errors: stationResource.errors }),
    );
    expect(resource.reliabilityNote).toBe(warning);
    const without = await runToolContract(getStation, { id: 107 });
    expect(without.structuredContent).not.toHaveProperty('reliabilityNote');
    expect(contentText(without)).not.toContain('failed visit');
  } finally {
    vi.useRealTimers();
  }
});

it('characterizes full-set comment counts independent of the requested page', async () => {
  fetchWithTimeout.mockResolvedValue(jsonResponse([FULL_POI_DETAIL]));
  const result = await getStationComments.handler(
    getStationComments.input.parse({ id: 145452, maxresults: 1 }),
    createMockContext({ errors: getStationComments.errors }),
  );
  expect(result.totalComments).toBe(2);
  expect(result.comments).toHaveLength(1);
  expect(result.reliabilityNote).toContain('1 of 2');
  expect(result.comments[0]?.checkinStatusIsPositive).toBe(false);
});

it('preserves connector status, notes, and provider license on both contract surfaces', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ...FULL_POI_DETAIL,
        DataProvider: {
          Title: 'Provider',
          License: 'Open Government Licence v2.0',
          IsOpenDataLicensed: false,
        },
        Connections: [
          {
            StatusTypeID: 100,
            StatusType: { ID: 100, Title: 'Not Operational', IsOperational: false },
            Comments: 'Cable damaged',
          },
          {
            StatusTypeID: 30,
            StatusType: { ID: 30, Title: 'Temporarily Unavailable', IsOperational: true },
          },
          {
            StatusTypeID: 75,
            StatusType: { ID: 75, Title: 'Partly Operational (Mixed)', IsOperational: true },
          },
          { StatusType: null, StatusTypeID: null },
        ],
      },
    ]),
  );
  const result = await runToolContract(getStation, { id: 145452 });
  expect(result.structuredContent).toMatchObject({
    station: {
      dataProviderLicense: 'Open Government Licence v2.0',
      isOpenDataLicensed: false,
      connections: [
        {
          statusTypeId: 100,
          status: 'Not Operational',
          isOperational: false,
          notes: 'Cable damaged',
        },
        { statusTypeId: 30, isOperational: true },
        { statusTypeId: 75, isOperational: true },
        {},
      ],
    },
  });
  const text = result.content
    .filter((c) => c.type === 'text')
    .map((c) => c.text)
    .join('\n');
  for (const value of [
    'Cable damaged',
    'not usable right now',
    'only partly usable',
    'Open Government Licence v2.0',
    'open data licensed: no',
  ])
    expect(text).toContain(value);
  expect(text).not.toContain('CC BY 4.0');
});

it('renders every metadata-only comment row and keeps reliability dates independent of paging', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ...FULL_POI_DETAIL,
        UserComments: [
          {
            UserName: 'newest',
            CommentType: { Title: 'General Comment' },
            DateCreated: '2015-04-02T11:01:40Z',
          },
          {
            UserName: 'oldest',
            CommentType: { Title: 'Fault Report' },
            DateCreated: '2013-01-01T00:00:00Z',
          },
        ],
      },
    ]),
  );
  for (const maxresults of [1, 100]) {
    const result = await runToolContract(getStationComments, { id: 145452, maxresults });
    expect(result.structuredContent).toMatchObject({
      reliabilityNote: expect.stringContaining(
        '1 of 2 comment(s) on record report a fault or a failed visit (latest comment 2015-04-02)',
      ),
    });
    const text = result.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
    expect(text).toContain('[2015-04-02T11:01:40Z] newest (General Comment)');
    expect(text).not.toContain('not listed');
  }
  const detail = await runToolContract(getStation, { id: 145452, includeComments: true });
  expect(detail.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('newest (General Comment)') }),
    ]),
  );
});

it('renders metadata-only comments through both tools', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ...FULL_POI_DETAIL,
        UserComments: [
          {
            UserName: 'metadata',
            CommentType: { Title: 'General Comment' },
            DateCreated: '2022-12-01',
          },
        ],
      },
    ]),
  );
  const comments = await runToolContract(getStationComments, { id: 145452 });
  const detail = await runToolContract(getStation, { id: 145452, includeComments: true });
  for (const result of [comments, detail])
    expect(result.content).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: expect.stringContaining('[2022-12-01] metadata (General Comment)'),
        }),
      ]),
    );
});

it.each([true, false, null, undefined])(
  'preserves provider flag %s without fabricating connector state or licensing',
  async (flag) => {
    fetchWithTimeout.mockResolvedValue(
      jsonResponse([
        {
          ...FULL_POI_DETAIL,
          DataProvider: { Title: 'Provider', License: '   ', IsOpenDataLicensed: flag },
          Connections: [{ StatusType: { IsOperational: null }, StatusTypeID: null }],
        },
      ]),
    );
    const result = await getStation.handler(
      getStation.input.parse({ id: 145452 }),
      createMockContext({ errors: getStation.errors }),
    );
    expect(result.station.connections).toEqual([{}]);
    expect(result.station.dataProviderLicense).toBeUndefined();
    expect(result.station.isOpenDataLicensed).toBe(typeof flag === 'boolean' ? flag : undefined);
    expect(getStation.format!(result)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ text: expect.stringContaining('Provider license: unspecified') }),
      ]),
    );
  },
);

it('shares connector and license normalization across search and resource', async () => {
  fetchWithTimeout.mockResolvedValue(
    jsonResponse([
      {
        ...FULL_POI_DETAIL,
        DataProvider: { Title: 'Provider', License: 'Provider terms', IsOpenDataLicensed: true },
        Connections: [{ StatusTypeID: 0, Comments: 'Connector note' }],
      },
    ]),
  );
  const search = await runToolContract(findStations, { latitude: 47.668, longitude: -122.387 });
  expect(search.structuredContent).toMatchObject({
    stations: [
      {
        dataProviderLicense: 'Provider terms',
        isOpenDataLicensed: true,
        connections: [{ statusTypeId: 0, notes: 'Connector note' }],
      },
    ],
  });
  expect(search.content).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: expect.stringContaining('Connector note') }),
      // This provider carries no ID to key a page-level entry on, so its terms stay inline.
      expect.objectContaining({
        text: expect.stringContaining('Provider license: Provider terms\nopen data licensed: yes'),
      }),
    ]),
  );
  const resource = await stationResource.handler(
    { id: '145452' },
    createMockContext({ errors: stationResource.errors }),
  );
  expect(resource.station).toMatchObject({
    dataProviderLicense: 'Provider terms',
    isOpenDataLicensed: true,
    connections: [{ statusTypeId: 0, notes: 'Connector note' }],
  });
});

it.each([{ extra: [] }, { extra: [{ dateCreated: 'invalid' }] }, { extra: [{}] }])(
  'omits latest-date prose when dates are unparseable: %j',
  ({ extra }) => {
    const note = buildReliabilityNote({
      status: undefined,
      isOperational: undefined,
      dateLastVerified: null,
      comments: [{ commentType: 'Fault Report' }, ...extra],
    });
    expect(note).toContain('on record');
    expect(note).not.toContain('latest comment');
    expect(note).not.toContain('recent comment');
  },
);
