/**
 * @fileoverview openchargemap_get_station_comments — community check-ins for one Open Charge Map
 * station (the honest reliability signal beyond the registry flag). Backed by the POI fetch with
 * includecomments=true (there is no standalone /comments endpoint); returns comments alongside the
 * registry status and last-verified date so claim-vs-reports mismatch is visible.
 * @module mcp-server/tools/definitions/get-station-comments.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { escapeMarkdownInline } from '@cyanheads/mcp-ts-core/utils';
import { ATTRIBUTION, buildReliabilityNote } from '@/services/openchargemap/attribution.js';
import { getOpenChargeMapService } from '@/services/openchargemap/openchargemap-service.js';
import { applyPageLimit, pageLimitSchema } from './_page-limit.js';
import { CommentSchema, renderComment, renderOperationalText } from './_station-schema.js';

export const getStationComments = tool('openchargemap_get_station_comments', {
  title: 'openchargemap-mcp-server: get station comments',
  description:
    'Read community check-ins and comments for one Open Charge Map station — the real-world reliability signal beyond the operator-reported registry status. Returns user comments and fault reports with ratings, dates, and the outcome the driver recorded ("Charged Successfully", "Failed to Charge (Equipment Not Operational)", …), alongside the station\'s current registry status and last-verified date, surfacing mismatches like "listed operational, but the last few check-ins report a fault." A busy station\'s check-ins come back one page at a time: when a page reports truncated, repeat the call with the reported nextOffset to read the next one.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  inputAliases: { stationid: 'id', ocmid: 'id' },

  input: z.object({
    id: z.number().int().positive().describe('Numeric OCM station ID.'),
    maxresults: pageLimitSchema(100)
      .default(25)
      .describe(
        'Maximum comments to return, newest first. Max 100; larger values are clamped to 100.',
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .default(0)
      .describe(
        'Comments to skip before the returned page, for reading past a truncated result. Repeat the same call with the nextOffset value the previous one reported. Ordering is newest-first and stable, but a check-in posted between pages shifts what a later offset lands on.',
      ),
  }),

  output: z.object({
    stationId: z.number().describe('OCM station ID the comments belong to.'),
    stationTitle: z.string().describe('Station name, for context.'),
    registryStatus: z
      .string()
      .optional()
      .describe('Current registry operational status (operator-reported).'),
    registryStatusId: z
      .number()
      .optional()
      .describe(
        'Registry status ID — the value the openchargemap_find_stations statustypeid filter takes. Absent when OCM has no status on record.',
      ),
    isOperational: z
      .boolean()
      .optional()
      .describe(
        'Whether the registry marks the station operational. Absent when the operational state is unknown. Compare against the comments below — they are the real-world check.',
      ),
    dateLastVerified: z
      .string()
      .nullable()
      .optional()
      .describe('ISO 8601 date the listing was last verified. null when never verified.'),
    comments: z
      .array(CommentSchema)
      .describe(
        'The requested page of community comments, newest first — offset/maxresults applied. Empty with totalComments 0 means OCM has no check-ins for this station (absence of reports is not evidence the charger works); empty with a non-zero totalComments means the offset is past the last comment.',
      ),
    totalComments: z
      .number()
      .describe(
        'Comments this station has on record — the whole set, before offset/maxresults selected the page in comments. reliabilityNote counts its fault ratio over this population, not over the page.',
      ),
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

  enrichment: {
    totalCount: z
      .number()
      .describe(
        'Comments this station has on record, before the offset/maxresults page was taken — the complete count, not the page size.',
      ),
    truncated: z
      .boolean()
      .optional()
      .describe('True when comments were left out of the returned page.'),
    shown: z.number().optional().describe('Comments in the returned page.'),
    cap: z.number().optional().describe('The maxresults cap that was applied.'),
    nextOffset: z
      .number()
      .optional()
      .describe(
        'The offset to pass on an otherwise identical call to read the next page. Absent on the last page.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'How to reach the comments this page left out, or why the station has none on record.',
      ),
  },

  errors: [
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
  ],

  async handler(input, ctx) {
    const limit = applyPageLimit(input.maxresults, 100, 'get_station_comments', 'maxresults', ctx);
    input = { ...input, maxresults: limit.value };
    const notices: string[] = limit.notice ? [limit.notice] : [];
    const station = await getOpenChargeMapService().getPoi(
      input.id,
      { includeComments: true },
      ctx,
    );
    if (!station) {
      throw ctx.fail('not_found', `No Open Charge Map station with ID ${input.id}.`);
    }

    const allComments = station.comments ?? [];
    const comments = allComments.slice(input.offset, input.offset + input.maxresults);
    ctx.log.info('OCM comments fetched', {
      id: input.id,
      total: allComments.length,
      shown: comments.length,
    });

    ctx.enrich.total(allComments.length);
    const remaining = allComments.length - (input.offset + comments.length);
    if (remaining > 0) {
      ctx.enrich.truncated({
        shown: comments.length,
        cap: input.maxresults,
        guidance: [
          ...notices,
          `Showing ${comments.length} of ${allComments.length} comments (newest first) from offset ${input.offset}. Pass offset ${input.offset + comments.length} on the same call for the next ${input.maxresults}.`,
        ].join(' '),
      });
      ctx.enrich({ nextOffset: input.offset + comments.length });
    } else {
      if (allComments.length === 0)
        notices.push(
          'No community check-ins on record for this station. Absence of reports is not evidence the charger works.',
        );
      else if (comments.length === 0)
        notices.push(
          `This station has ${allComments.length} comment(s), so offset ${input.offset} is past the end. Lower offset to read them.`,
        );
      if (notices.length) ctx.enrich.notice(notices.join(' '));
    }

    const reliabilityNote = buildReliabilityNote({
      status: station.status,
      statusTypeId: station.statusTypeId,
      isOperational: station.isOperational,
      dateLastVerified: station.dateLastVerified,
      comments: allComments,
      coordinates: { latitude: station.address.latitude, longitude: station.address.longitude },
    });

    return {
      stationId: station.id,
      stationTitle: station.title,
      ...(station.status ? { registryStatus: station.status } : {}),
      ...(station.statusTypeId !== undefined ? { registryStatusId: station.statusTypeId } : {}),
      ...(station.isOperational !== undefined ? { isOperational: station.isOperational } : {}),
      ...(station.dateLastVerified !== undefined
        ? { dateLastVerified: station.dateLastVerified }
        : {}),
      comments,
      totalComments: allComments.length,
      ...(reliabilityNote ? { reliabilityNote } : {}),
      attribution: ATTRIBUTION,
    };
  },

  format: (result) => {
    const statusId =
      result.registryStatusId != null ? ` (status id ${result.registryStatusId})` : '';
    const opText = renderOperationalText(result.registryStatusId, result.isOperational);
    const verified = result.dateLastVerified
      ? `last verified ${escapeMarkdownInline(result.dateLastVerified)}`
      : 'never verified';
    const lines = [
      `**${escapeMarkdownInline(result.stationTitle)}** (id ${result.stationId})`,
      `Registry status: ${escapeMarkdownInline(result.registryStatus ?? 'Unknown')}${statusId} — ${opText} · ${verified}`,
      '',
    ];

    // Every count below states its own population. The page and the station's full set are
    // different numbers, and reliabilityNote's fault ratio is counted over the full set — so a
    // header naming only the page would leave the two lines silently comparing different things.
    const paged = result.comments.length;
    const onRecord = result.totalComments;
    if (onRecord === 0) {
      lines.push(
        'No community check-ins on record — absence of reports is not evidence the charger works.',
      );
    } else if (paged === 0) {
      lines.push(
        `${onRecord} comment(s) on record, none on this page — the requested offset is past the last one.`,
      );
    } else {
      // Name the population only when a page and the full set are two different numbers; on a
      // station whose every comment fits one page there is nothing to disambiguate.
      const wholeSet = paged === onRecord;
      const header = wholeSet ? `${paged} comment(s)` : `${paged} of ${onRecord} comment(s)`;
      lines.push(`${header}, newest first:`);
      for (const c of result.comments) lines.push(`- ${renderComment(c)}`);
    }

    if (result.reliabilityNote)
      lines.push('', `⚠️ Reliability: ${escapeMarkdownInline(result.reliabilityNote)}`);
    lines.push('', result.attribution);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});
