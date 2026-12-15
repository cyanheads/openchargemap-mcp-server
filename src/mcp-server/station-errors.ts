/**
 * @fileoverview Error contracts shared by station detail, comments and resource reads.
 * @module mcp-server/station-errors
 */

import { type ErrorContract, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';

/** Service failures supply their own retryability and can override the default recovery. */
export const stationErrors = [
  {
    reason: 'not_found',
    code: JsonRpcErrorCode.NotFound,
    when: 'OCM returned an empty result for the given numeric ID (HTTP 200 with []) — no such station.',
    recovery:
      'Verify the numeric OCM ID. Find a valid station first with openchargemap_find_stations.',
  },
  {
    reason: 'upstream_unavailable',
    code: JsonRpcErrorCode.ServiceUnavailable,
    retryable: true,
    when: 'OCM returned a non-2xx response, timed out, or returned unusable data such as a different station.',
    recovery: 'Retry after a short delay. If it persists, OCM may be rate-limiting or down.',
    thrownBy: 'service',
  },
  {
    reason: 'auth_failed',
    code: JsonRpcErrorCode.Unauthorized,
    when: 'OCM returned HTTP 401 or 403 — the API key is missing or invalid.',
    recovery:
      'Set a valid OPENCHARGEMAP_API_KEY (free signup at openchargemap.org). This is a server configuration issue, not an input error.',
    thrownBy: 'service',
  },
] as const satisfies readonly ErrorContract[];
