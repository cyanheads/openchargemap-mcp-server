/**
 * @fileoverview openchargemap://station/{id} — the resource twin of openchargemap_get_station.
 * Returns the full station record (with community comments) by numeric OCM ID; convenience for
 * clients that support injectable context by stable URI. Fully covered by the tool surface.
 * @module mcp-server/resources/definitions/station.resource
 */

import { resource, z } from '@cyanheads/mcp-ts-core';
import { stationErrors } from '@/mcp-server/station-errors.js';
import { DetailStationSchema } from '@/mcp-server/tools/definitions/_station-schema.js';
import { ATTRIBUTION, buildReliabilityNote } from '@/services/openchargemap/attribution.js';
import { getOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';

export const stationResource = resource('openchargemap://station/{id}', {
  name: 'openchargemap-station',
  title: 'openchargemap-mcp-server: station record',
  description:
    'Full Open Charge Map station record by numeric OCM ID, including community comments.',
  mimeType: 'application/json',
  // The service caches a station record for 600s, so a client holding one for the same window
  // never sees anything staler than a second read would return.
  cacheHint: { ttlMs: 600_000 },
  params: z.object({
    id: z
      .string()
      .regex(/^\d+$/, { abort: true })
      .refine((id) => Number(id) <= 2147483647, 'Station ID must be at most 2147483647.')
      .describe('Numeric OCM station ID.'),
  }),

  output: z.object({
    station: DetailStationSchema.describe('The full station record, with community comments.'),
    reliabilityNote: z
      .string()
      .optional()
      .describe(
        'A caveat when the registry status, verification age, coordinates, or comments suggest the listing may not reflect reality. Omitted when there is nothing to flag.',
      ),
    attribution: z
      .string()
      .describe(
        'Attribution to Open Charge Map contributors and station data providers; license terms vary by provider.',
      ),
  }),

  errors: stationErrors,

  async handler(params, ctx) {
    const id = Number(params.id);
    const station = await getOpenChargeMapService().getPoi(id, { includeComments: true }, ctx);
    if (!station) {
      throw ctx.fail('not_found', `No Open Charge Map station with ID ${id}.`);
    }
    const reliabilityNote = buildReliabilityNote({
      status: station.status,
      statusTypeId: station.statusTypeId,
      isOperational: station.isOperational,
      dateLastVerified: station.dateLastVerified,
      comments: station.comments,
      coordinates: { latitude: station.address.latitude, longitude: station.address.longitude },
    });
    return {
      station,
      ...(reliabilityNote ? { reliabilityNote } : {}),
      attribution: ATTRIBUTION,
    };
  },
});
