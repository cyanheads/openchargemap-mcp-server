/**
 * @fileoverview openchargemap_get_station — full record for one Open Charge Map station by numeric
 * OCM ID (verbose=true), with optional inline community comments and a computed reliability note.
 * @module mcp-server/tools/definitions/get-station.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { escapeMarkdownInline, markdownImage, markdownLink } from '@cyanheads/mcp-ts-core/utils';
import { stationErrors } from '@/mcp-server/station-errors.js';
import { ATTRIBUTION, buildReliabilityNote } from '@/services/openchargemap/attribution.js';
import { getOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';
import { DetailStationSchema, renderComment, renderStationBlock } from './_station-schema.js';

export const getStation = tool('openchargemap_get_station', {
  title: 'openchargemap-mcp-server: get station',
  description:
    'Get the full record for one Open Charge Map station by its numeric OCM ID. Returns every connection (type, level, power, current, quantity, per-connection status), the operator and network, usage and access restrictions (pay-at-location, membership, access key), the number of charge points, general comments, usage cost, the site and operator contact details on record (site phone and web page, operator website, phone, and fault-report email; never returned for a private residence), the data provider with its license terms, media, the date the listing was created, and verification recency. Set includeComments to also return community check-ins inline.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  inputAliases: { stationid: 'id', ocmid: 'id' },

  input: z.object({
    id: z
      .int32()
      .positive()
      .describe('Numeric OCM station ID from openchargemap_find_stations stations[].id.'),
    includeComments: z
      .boolean()
      .default(false)
      .describe(
        'Include community check-ins and comments inline in the response. Adds payload but gives the real-world reliability signal alongside the registry status. Every comment on record comes back at once, unpaged — on a station with hundreds of check-ins that is a large response, so prefer openchargemap_get_station_comments, which returns them a page at a time.',
      ),
  }),

  output: z.object({
    station: DetailStationSchema.describe('The full station record.'),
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

  async handler(input, ctx) {
    const station = await getOpenChargeMapService().getPoi(
      input.id,
      { includeComments: input.includeComments },
      ctx,
    );
    if (!station) {
      throw ctx.fail('not_found', `No Open Charge Map station with ID ${input.id}.`);
    }
    ctx.log.info('OCM detail fetched', { id: input.id, connections: station.connections.length });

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

  format: (result) => {
    const s = result.station;
    const lines = [renderStationBlock(s)];

    if (s.generalComments)
      lines.push(`General comments: ${escapeMarkdownInline(s.generalComments)}`);
    if (s.contactPhone) lines.push(`Contact phone: ${escapeMarkdownInline(s.contactPhone)}`);
    if (s.contactPhoneSecondary)
      lines.push(`Secondary contact phone: ${escapeMarkdownInline(s.contactPhoneSecondary)}`);
    if (s.relatedUrl) lines.push(`Related URL: ${markdownLink(s.relatedUrl, s.relatedUrl)}`);
    if (s.operatorWebsite)
      lines.push(`Operator website: ${markdownLink(s.operatorWebsite, s.operatorWebsite)}`);
    if (s.operatorPhone) lines.push(`Operator phone: ${escapeMarkdownInline(s.operatorPhone)}`);
    if (s.operatorFaultReportEmail)
      lines.push(
        `Operator fault-report email: ${escapeMarkdownInline(s.operatorFaultReportEmail)}`,
      );
    if (s.dateCreated) lines.push(`Listing created: ${escapeMarkdownInline(s.dateCreated)}`);
    if (s.dataProviderUrl)
      lines.push(`Data provider URL: ${markdownLink(s.dataProviderUrl, s.dataProviderUrl)}`);
    if (s.dateLastStatusUpdate)
      lines.push(`Last status update: ${escapeMarkdownInline(s.dateLastStatusUpdate)}`);
    if (s.submissionStatus)
      lines.push(`Submission status: ${escapeMarkdownInline(s.submissionStatus)}`);

    if (s.media && s.media.length > 0) {
      lines.push('Media:');
      for (const m of s.media) lines.push(`  - ${markdownImage(m.comment ?? m.url, m.url)}`);
    }

    if (s.comments) {
      if (s.comments.length === 0) {
        lines.push('Comments: none on record');
      } else {
        lines.push('Comments:');
        for (const c of s.comments) lines.push(`  - ${renderComment(c)}`);
      }
    }

    if (result.reliabilityNote)
      lines.push('', `⚠️ Reliability: ${escapeMarkdownInline(result.reliabilityNote)}`);
    lines.push('', result.attribution);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
