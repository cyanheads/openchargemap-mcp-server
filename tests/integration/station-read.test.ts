/**
 * @fileoverview Exercise resources/read where the framework applies declared recovery hints.
 * @module tests/integration/station-read.test
 */

import { runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { createWorkerHandler } from '@cyanheads/mcp-ts-core/worker';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { stationResource } from '@/mcp-server/resources/definitions/station.resource.js';
import { getStation } from '@/mcp-server/tools/definitions/get-station.tool.js';
import { initOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';

const upstream = vi.fn<() => Promise<Response>>();
const worker = createWorkerHandler({ sessionMode: 'stateless', resources: [stationResource] });

beforeEach(() => {
  vi.stubEnv('IS_SERVERLESS', 'true');
  vi.stubEnv('MCP_TRANSPORT_TYPE', 'http');
  vi.stubEnv('MCP_LOG_LEVEL', 'emerg');
  vi.stubGlobal('fetch', upstream.mockReset());
  initOpenChargeMapService({
    apiKey: 'test-key',
    baseUrl: 'https://example.org/v3',
    referenceRefresh: false,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function read(id: number) {
  const request = new Request('http://127.0.0.1/mcp', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'MCP-Protocol-Version': '2025-11-25',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'resources/read',
      params: { uri: `openchargemap://station/${id}` },
    }),
  });
  const response = await worker.fetch(request, { LOG_LEVEL: 'emerg' }, {});
  const data = (await response.text()).split('\n').find((line) => line.startsWith('data: '));
  if (!data) throw new Error('Expected an MCP server event');
  return JSON.parse(data.slice(6));
}

it('rejects an oversized ID before the resource fetch', async () => {
  expect(await read(2147483648)).toMatchObject({ error: { code: -32007 } });
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  [401, -32006, 'auth_failed', false, 'OPENCHARGEMAP_API_KEY'],
  [403, -32006, 'auth_failed', false, 'OPENCHARGEMAP_API_KEY'],
  [400, -32000, 'upstream_unavailable', false, 'HTTP 400'],
  [503, -32000, 'upstream_unavailable', true, 'Retry after'],
  [201, -32000, 'upstream_unavailable', true, 'Retry after'],
  [200, -32001, 'not_found', undefined, 'openchargemap_find_stations'],
] as const)('matches detail recovery for %i', async (id, code, reason, retryable, hint) => {
  upstream.mockImplementation(async () =>
    id === 201 ? Response.json([{ ID: 202 }]) : Response.json([], { status: id }),
  );
  if (id === 503) vi.useFakeTimers();
  const results = Promise.all([read(id), runToolContract(getStation, { id })]);
  if (id === 503) await vi.runAllTimersAsync();
  const [resource, detail] = await results;
  const error = {
    code,
    data: {
      reason,
      ...(retryable === undefined ? {} : { retryable }),
      recovery: { hint: expect.stringContaining(hint) },
    },
  };
  expect(detail.structuredContent).toMatchObject({ error });
  expect(resource).toMatchObject({ error });
  expect(detail.structuredContent).toMatchObject({
    error: { data: { recovery: resource.error.data.recovery } },
  });
  if (id === 503) expect(upstream).toHaveBeenCalledTimes(8);
});
