/**
 * @fileoverview openchargemap_find_stations — find EV charging stations from the global Open
 * Charge Map registry by country, near a point, in a box or along a route, with connector/power/
 * network/usage/status filters. Coordinate-native; place names geocode via
 * openstreetmap_search_places first.
 * @module mcp-server/tools/definitions/find-stations.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { ATTRIBUTION } from '@/services/openchargemap/attribution.js';
import {
  getOpenChargeMapService,
  MAX_SEARCH_WINDOW,
  OCM_DEADLINE_MS,
} from '@/services/openchargemap/openchargemap-service.js';
import type { SearchArea, SearchLocation } from '@/services/openchargemap/types.js';
import { getReferenceDataService } from '@/services/reference-data/reference-data-service.js';
import { applyPageLimit, pageLimitSchema } from './_page-limit.js';
import { renderStationPage, SearchStationSchema } from './_station-schema.js';

/**
 * ID filter: an integer or an array (OR-matched), with the category's minimum.
 * The array must be non-empty — an empty one carries no filter and would widen the search instead
 * of narrowing it, so omitting the field is the only way to express "no filter".
 */
const idFilter = (max: number, min = 1) =>
  z.union([
    z.int32().min(min).describe('A single reference ID.'),
    z
      .array(z.int32().min(min).describe('A reference ID.'))
      .min(1)
      .max(max)
      .describe('Several reference IDs, OR-matched. At least one.'),
  ]);

const MAX_STATIONS = 800;
const MAX_DISTANCE = 500;

/** Input schema, extracted so the search-summary helper can reference its inferred type. */
const FindStationsInput = z.object({
  latitude: z
    .number()
    .min(-90)
    .max(90)
    .optional()
    .describe(
      'Center latitude (WGS84 decimal degrees). Use with longitude + distance for a radius search. Resolve place names via openstreetmap_search_places first.',
    ),
  longitude: z
    .number()
    .min(-180)
    .max(180)
    .optional()
    .describe(
      'Center longitude (WGS84 decimal degrees). Use with latitude + distance for a radius search.',
    ),
  distance: z
    .number()
    .positive()
    .max(MAX_DISTANCE)
    .optional()
    .describe(
      `Radius around a center or half-width along a route in distanceUnit (default 25, maximum ${MAX_DISTANCE}). Try 5–25 in dense urban areas and widen for rural coverage. For a driving corridor, 2–10 km is typical. A boundingbox or country-only search ignores an explicit distance and returns a notice.`,
    ),
  distanceUnit: z
    .enum(['KM', 'Miles'])
    .default('KM')
    .describe('Unit for the distance parameter and the returned distance values.'),
  boundingbox: z
    .object({
      sw_lat: z.number().min(-90).max(90).describe('South-west corner latitude.'),
      sw_lng: z.number().min(-180).max(180).describe('South-west corner longitude.'),
      ne_lat: z.number().min(-90).max(90).describe('North-east corner latitude.'),
      ne_lng: z.number().min(-180).max(180).describe('North-east corner longitude.'),
    })
    .optional()
    .describe(
      'Bounding-box search as an alternative to a center+radius. The box is searched outward from its center, so its stations come back nearest the center first, each with its distance from the center in distanceUnit. The latitude corners may come in either order; a sw_lng greater than ne_lng spans the ±180° meridian (e.g. sw_lng 170, ne_lng -170 is the 20° around it, not the 340° between). Mutually exclusive with latitude/longitude and route — sending a boundingbox alongside a latitude or a longitude is rejected, not resolved in favour of one of them. A separate distance is ignored with a notice.',
    ),
  route: z
    .array(
      z
        .object({
          latitude: z.number().min(-90).max(90).describe('Point latitude (WGS84 decimal degrees).'),
          longitude: z
            .number()
            .min(-180)
            .max(180)
            .describe('Point longitude (WGS84 decimal degrees).'),
        })
        .describe('One route point.'),
    )
    .min(2)
    .max(500)
    .optional()
    .describe(
      "Search along a route instead of around a point or in a box: its points in travel order, 2 to 500 of them — waypoints, or a routing service's geometry. Each leg runs the shortest way between its two points, and distance becomes the corridor half-width. Stations within it come back in the order a driver meets them, each with routeDistance (along the route from its first point) and offRouteDistance (off the route), in distanceUnit. Mutually exclusive with latitude/longitude and boundingbox. Each leg must span less than 180° of longitude, so a route cannot cross ±180°.",
    ),

  countrycode: z
    .string()
    .length(2)
    .regex(/^[A-Za-z]{2}$/)
    .optional()
    .describe(
      'ISO 3166-1 alpha-2 code. Alone, search this country in ascending station ID order. With geometry, restrict the search to this country. Unknown codes fail alone and are ignored with a notice beside geometry. Resolve codes with openchargemap_lookup_reference (countries).',
    ),
  afterId: z
    .int32()
    .nonnegative()
    .optional()
    .describe(
      'Country-only cursor. Pass nextAfterId from the preceding page with the same country and filters, even when that page returned no stations. Omit to start at the beginning.',
    ),
  connectiontypeid: idFilter(10, 0)
    .optional()
    .describe(
      'Connector type ID, or an array of IDs (OR-matched). Resolve names with openchargemap_lookup_reference — e.g. CCS is two IDs, 32 (Type 1, North America) and 33 (Type 2, Europe and most other regions), so pass [32, 33] only if either standard suits the vehicle. CHAdeMO=2, NACS/Tesla Supercharger=27, Type 2 socket=25, Type 1/J1772=1.',
    ),
  minpowerkw: z
    .number()
    .positive()
    .max(1000)
    .optional()
    .describe(
      'Minimum charging power in kW on any connection at the station, or on the required connection with sameConnection enabled. Try 50 for DC fast charging or 150 for high-power DC.',
    ),
  sameConnection: z
    .boolean()
    .default(false)
    .describe(
      'Require one connection to satisfy the supplied connectiontypeid, minpowerkw and levelid together. Unknown values cannot satisfy a requested criterion. By default different connections may satisfy different criteria.',
    ),
  operatorid: idFilter(10)
    .optional()
    .describe(
      'Operator/network ID, or array of IDs (OR-matched). Resolve a network name with openchargemap_lookup_reference (category "operators") — e.g. "Tesla", "ChargePoint".',
    ),
  dataproviderid: idFilter(10)
    .optional()
    .describe(
      'Data source ID or 1–10 IDs (OR-matched). Use dataProviderId from station rows. Independent of the charging network (operatorid).',
    ),
  usagetypeid: idFilter(10, 0)
    .optional()
    .describe(
      'Usage/access type ID, or array (OR-matched). Resolve via openchargemap_lookup_reference (category "usagetypes") — e.g. Public=1, Public-Pay At Location=5, Public-Membership Required=4.',
    ),
  levelid: idFilter(3)
    .optional()
    .describe(
      'Charge level ID (1=Low <2kW, 2=Medium >2kW, 3=High >40kW/fast). Array OR-matched. Use 3 as a coarse "fast charging only" filter when a specific connector is not required.',
    ),
  statustypeid: idFilter(10, 0)
    .optional()
    .describe(
      'Registry operational-status ID, or array (OR-matched). Resolve via openchargemap_lookup_reference (category "statustypes"). NOTE: registry status is operator-reported and can be stale — combine with dateLastVerified and openchargemap_get_station_comments to judge real-world reliability, do not treat it as ground truth.',
    ),
  minchargepoints: z
    .number()
    .int()
    .positive()
    .optional()
    .describe(
      'Minimum charge points (stalls). A reported count takes priority over an estimate from known connector quantities. Stations with neither remain in the results with unknown capacity. Connector counts can overstate how many vehicles can charge at once.',
    ),

  includeCommentSummary: z
    .boolean()
    .default(false)
    .describe(
      'Request comment counts and the latest dated comment’s timestamp and check-in status for this page in one batch. Counts include comments without charge attempts. Unknown counts are null. Use a smaller page if the station IDs exceed the request length limit.',
    ),
  maxresults: pageLimitSchema(MAX_STATIONS)
    .default(25)
    .describe(
      `Maximum stations per page, nearest the search point first (a box’s center for a bounding box), in travel order along a route or by ascending ID for a country alone. Maximum ${MAX_STATIONS}. Larger values clamp by default. Country pages scan this many records before local filtering.`,
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .max(MAX_SEARCH_WINDOW - 1)
    .default(0)
    .describe(
      `Spatial searches only. Skip this many matches, using nextOffset when supplied. The pool grows to ${MAX_SEARCH_WINDOW} candidates. The maximum offset is ${MAX_SEARCH_WINDOW - 1}. Narrow the area or add filters to reach stations beyond that pool. Results follow unrounded distance from the search point (a bounding box's center), or routeDistance then offRouteDistance, with station ID breaking ties. Registry edits can shift offsets between requests. Use afterId for a country alone.`,
    ),
});

export const findStations = tool('openchargemap_find_stations', {
  title: 'openchargemap-mcp-server: find stations',
  description:
    'Find EV charging stations from the global Open Charge Map registry near a point, within a bounding box, along a route, or across one country. Provide one location: a center (latitude + longitude with optional distance), a boundingbox, or a route (its points in travel order, with distance as the corridor half-width); optionally restrict these with countrycode. Alternatively, use countrycode alone for a national inventory. Set sameConnection to match connector, level and power on one connection. This tool is coordinate-native and does not geocode place names — resolve a place like "Ballard, Seattle" to coordinates with openstreetmap_search_places first, then pass them here. Filter by connector type, minimum power (kW), operator/network, data provider (dataproviderid), usage type (public, membership required, pay at location, private; price is not a usage type), charge level, operational status, and minimum charge points. Resolve connector, operator, usage, level and status names with openchargemap_lookup_reference. Select only the IDs that meet your requirements. For CCS, use 32 for Type 1 (common in North America), 33 for Type 2 (common in Europe) or [32, 33] if either works. Each result includes title, address, distance from the search point when available (routeDistance and offRouteDistance along a route, no distance for country-only searches), connections (type, power, count), operator, access rules, usage type ID, usage cost when on record, registry operational status, the last-verified date, and the data provider with its ID; the text output lists the license terms of each provider once per page, after the stations. Set includeCommentSummary to see comment counts and the latest dated comment’s check-in status. Repeat the same search using nextOffset as offset or nextAfterId as afterId, even after an empty country page. If truncated without a continuation, follow the notice for coverage and recovery advice.',
  annotations: { readOnlyHint: true, openWorldHint: true },

  input: FindStationsInput,

  output: z.object({
    stations: z
      .array(SearchStationSchema)
      .describe(
        'Matching stations, nearest the search point first — the center of a radius search or of a bounding box — in route order along a route, or by ascending ID for a country alone.',
      ),
    searchSummary: z
      .string()
      .describe(
        'Human-readable echo of the resolved search: location mode, scope, and active filters as the server applied them.',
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
        `Matches in the retrieved spatial pool (up to ${MAX_SEARCH_WINDOW} candidates) before paging. Stable within one pool and a lower bound while it can grow or an upstream remainder exists. For a country alone, counts only matches returned on this page.`,
      ),
    truncated: z
      .boolean()
      .optional()
      .describe('True when more matches were retrieved or more upstream candidates remain.'),
    shown: z.number().optional().describe('Stations in the returned page.'),
    cap: z.number().optional().describe('The maxresults cap that was applied.'),
    nextOffset: z
      .number()
      .optional()
      .describe(
        'The offset to pass on an otherwise identical call to read the next page. Absent when nothing further was retrieved.',
      ),
    nextAfterId: z
      .int32()
      .positive()
      .optional()
      .describe('Last country record examined before the lookahead. Pass as afterId to continue.'),
    unknownCapacityCount: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        'With minchargepoints, matches of unknown capacity among the stations counted by totalCount.',
      ),
    notice: z
      .string()
      .optional()
      .describe(
        'Paging guidance, adjusted inputs, empty results or unavailable comment summaries.',
      ),
  },

  // `totalCount` counts what this search retrieved, which is the whole match set only when the
  // search reached the end of it. The default `**N total**` rendering reads as a match total in
  // either case, so the trailer names what the number actually counts and leaves whether more
  // exist to the notice beside it.
  enrichmentTrailer: {
    totalCount: {
      render(value) {
        return `**${value} matching stations retrieved**`;
      },
    },
  },

  errors: [
    {
      reason: 'invalid_location',
      code: JsonRpcErrorCode.InvalidParams,
      when: 'No search area or recognized country was provided, afterId was used outside a country-only search, or a country-only search used a positive offset; or only one half of a center arrived; or a boundingbox or a route arrived alongside another location or a stray latitude or longitude; or Open Charge Map cannot search the route — a leg spans 180° of longitude or more, the corridor reaches past a pole or ±180° longitude, or the request runs past the 8,177 bytes Open Charge Map accepts.',
      recovery:
        'Provide exactly one location — latitude + longitude (+ optional distance), a boundingbox, a route, or a recognized countrycode alone — with no leftover coordinate beside a box or a route. Use afterId only for country-only searches and positive offsets only for spatial ones. Geocode a place name with openstreetmap_search_places to obtain coordinates. A route the server cannot search names its own fix: add points to a long leg, narrow distance, or send fewer points.',
    },
    {
      reason: 'upstream_unavailable',
      code: JsonRpcErrorCode.ServiceUnavailable,
      retryable: true,
      when: 'OCM rejected the request, timed out, or returned unusable data such as a country page with non-advancing IDs.',
      recovery:
        'Retry after a short delay. If it persists, OCM may be rate-limiting or down — reduce call frequency.',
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
    const deadlineAtMs = Date.now() + OCM_DEADLINE_MS;
    const limit = applyPageLimit(
      input.maxresults,
      MAX_STATIONS,
      'find_stations',
      'maxresults',
      ctx,
    );
    input = { ...input, maxresults: limit.value };
    const notices: string[] = limit.notice ? [limit.notice] : [];
    const unknownCountry =
      input.countrycode !== undefined &&
      !getReferenceDataService().hasCountryCode(input.countrycode);
    if (unknownCountry)
      notices.push(
        `Country code ${input.countrycode?.toUpperCase()} is not an Open Charge Map country code; the search ran without a country restriction. Resolve valid codes with openchargemap_lookup_reference (category countries).`,
      );
    const { latitude, longitude, boundingbox, route } = input;
    // A boundingbox or a route rules out either coordinate, not just a complete center, so a stray
    // latitude is rejected rather than silently dropped.
    const noCoordinate = latitude === undefined && longitude === undefined;
    const countryOnly = noCoordinate && !route && !boundingbox && input.countrycode !== undefined;
    if (input.afterId !== undefined && !countryOnly) {
      throw ctx.fail(
        'invalid_location',
        'Use afterId only with a countrycode alone, without coordinates, a boundingbox or a route.',
      );
    }
    const distance = input.distance ?? 25;
    let location: SearchLocation;
    if (countryOnly && input.countrycode) {
      if (unknownCountry) {
        throw ctx.fail(
          'invalid_location',
          'Unrecognized countrycode. Resolve the country with openchargemap_lookup_reference (countries).',
        );
      }
      if (input.offset > 0) {
        throw ctx.fail(
          'invalid_location',
          'A country-only search uses afterId instead of a positive offset.',
        );
      }
      location = {
        mode: 'country',
        countrycode: input.countrycode.toUpperCase(),
        afterId: input.afterId ?? 0,
        limit: input.maxresults,
      };
    } else if (route && !boundingbox && noCoordinate) {
      location = {
        mode: 'route',
        route,
        distance,
        distanceUnit: input.distanceUnit,
      };
    } else if (boundingbox && !route && noCoordinate) {
      location = { mode: 'box', box: boundingbox, distanceUnit: input.distanceUnit };
    } else if (!boundingbox && !route && latitude !== undefined && longitude !== undefined) {
      location = {
        mode: 'radius',
        latitude,
        longitude,
        distance,
        distanceUnit: input.distanceUnit,
      };
    } else {
      throw ctx.fail(
        'invalid_location',
        locationFailure({
          hasLatitude: latitude !== undefined,
          hasLongitude: longitude !== undefined,
          hasBbox: boundingbox !== undefined,
          hasRoute: route !== undefined,
        }),
      );
    }

    if ((location.mode === 'box' || location.mode === 'country') && input.distance !== undefined) {
      const scope = location.mode === 'box' ? 'boundingbox' : 'country-only search';
      notices.push(
        `distance=${input.distance} was not applied to the ${scope}. Supply a latitude and longitude center for a radius search.`,
      );
    }
    const service = getOpenChargeMapService();
    const { area, fetched, matches, moreUpstream, reach, expansionFailed } =
      await service.searchPois(
        {
          location,
          sameConnection: input.sameConnection,
          ...(input.countrycode && !unknownCountry ? { countrycode: input.countrycode } : {}),
          ...(input.connectiontypeid !== undefined
            ? { connectiontypeid: input.connectiontypeid }
            : {}),
          ...(input.minpowerkw !== undefined ? { minpowerkw: input.minpowerkw } : {}),
          ...(input.operatorid !== undefined ? { operatorid: input.operatorid } : {}),
          ...(input.dataproviderid !== undefined ? { dataproviderid: input.dataproviderid } : {}),
          ...(input.usagetypeid !== undefined ? { usagetypeid: input.usagetypeid } : {}),
          ...(input.levelid !== undefined ? { levelid: input.levelid } : {}),
          ...(input.statustypeid !== undefined ? { statustypeid: input.statustypeid } : {}),
          ...(input.minchargepoints !== undefined
            ? { minchargepoints: input.minchargepoints }
            : {}),
        },
        ctx,
        deadlineAtMs,
        { offset: input.offset, maxresults: input.maxresults },
      );
    ctx.log.info('OCM search complete', {
      fetched,
      matches: matches.length,
      mode: location.mode,
    });

    const page = matches.slice(input.offset, input.offset + input.maxresults);
    const stations = input.includeCommentSummary
      ? await service.withCommentSummaries(page, ctx, deadlineAtMs)
      : page;
    if (stations.some((s) => 'commentCount' in s && s.commentCount === null)) {
      notices.push(
        'Some comment counts are unknown. A null count means the summary was unavailable. Try a smaller page, retry later or check individual stations with openchargemap_get_station_comments.',
      );
    }
    /** One past the last station on this page — both the next offset and the more-left test. */
    const pageEnd = input.offset + stations.length;
    const moreRetrieved = matches.length > pageEnd;
    const searchSummary = buildSearchSummary(input, area, unknownCountry);

    ctx.enrich.total(matches.length);
    if (input.minchargepoints !== undefined) {
      const unknownCapacityCount = matches.filter((s) => s.chargePointBasis === 'unknown').length;
      ctx.enrich({ unknownCapacityCount });
      if (unknownCapacityCount > 0) {
        notices.push(
          `${unknownCapacityCount} retrieved station(s) have unknown capacity and were retained without verifying minchargepoints.`,
        );
      }
    }
    if (expansionFailed) {
      notices.push(
        'Open Charge Map could not return a deeper pool. This page is partial. Retry the same offset later to continue the original search.',
      );
    }
    if (area.mode === 'country') {
      if (area.droppedCoordinates) {
        notices.push(
          `Skipped ${area.droppedCoordinates} record(s) with missing or placeholder coordinates.`,
        );
      }
      notices.push(
        `This page returned ${stations.length} matching stations from ${fetched} records examined.`,
      );
      if (area.nextAfterId !== undefined) {
        notices.push(`Continue with afterId=${area.nextAfterId} and the same country and filters.`);
        ctx.enrich.truncated({
          shown: stations.length,
          cap: input.maxresults,
          guidance: notices.join(' '),
        });
        ctx.enrich({ nextAfterId: area.nextAfterId });
      } else {
        notices.push('No further records remain for these filters.');
        ctx.enrich.notice(notices.join(' '));
      }
    } else if (moreRetrieved || moreUpstream) {
      ctx.enrich.truncated({
        shown: stations.length,
        cap: input.maxresults,
        guidance: [
          ...notices,
          truncationGuidance({
            area,
            matched: matches.length,
            moreRetrieved,
            moreUpstream,
            offset: input.offset,
            pageSize: stations.length,
            maxresults: input.maxresults,
            minchargepoints: input.minchargepoints !== undefined,
            sameConnection: hasEquipmentFilter(input),
            ...(reach === undefined ? {} : { reach }),
          }),
        ].join(' '),
      });
      if (moreRetrieved) ctx.enrich({ nextOffset: pageEnd });
    } else {
      if (matches.length === 0)
        notices.push(emptySearchNotice(input, searchSummary, unknownCountry));
      else if (stations.length === 0)
        notices.push(
          `This search matched ${matches.length} station(s), so offset ${input.offset} is past the end. Lower offset to read them.`,
        );
      if (notices.length) ctx.enrich.notice(notices.join(' '));
    }

    return {
      stations,
      searchSummary,
      attribution: ATTRIBUTION,
    };
  },

  format: (result) => {
    // "Showing", not "Found" — this is one page, and the match count rides the enrichment trailer.
    const lines = [`Showing ${result.stations.length} station(s). ${result.searchSummary}`, ''];
    for (const block of renderStationPage(result.stations)) lines.push(block, '');
    lines.push(result.attribution);
    return [{ type: 'text', text: lines.join('\n') }];
  },
});

/**
 * Name the specific location problem the caller hit. Every message states what actually arrived: a
 * route present here means something else came with it, a bounding box (without a route) means at
 * least one coordinate came with it, and the absence of both means at most one of latitude/longitude
 * arrived. A confidently-worded wrong diagnosis costs the caller more than a vague one, so the
 * lone-coordinate cases name the coordinate they got rather than borrowing the full-center wording.
 */
function locationFailure(supplied: {
  hasLatitude: boolean;
  hasLongitude: boolean;
  hasBbox: boolean;
  hasRoute: boolean;
}): string {
  if (supplied.hasRoute) {
    const coordinate =
      supplied.hasLatitude && supplied.hasLongitude
        ? 'a center (latitude + longitude)'
        : supplied.hasLatitude
          ? 'a latitude'
          : supplied.hasLongitude
            ? 'a longitude'
            : undefined;
    const others = [coordinate, supplied.hasBbox ? 'a boundingbox' : undefined].filter(Boolean);
    return `A route and ${others.join(' and ')} were supplied — provide exactly one location: a center (latitude + longitude), a boundingbox, or a route.`;
  }
  if (supplied.hasBbox) {
    if (supplied.hasLatitude && supplied.hasLongitude) {
      return 'Both a center (latitude + longitude) and a boundingbox were supplied — provide exactly one, not both.';
    }
    const coordinate = supplied.hasLatitude ? 'latitude' : 'longitude';
    return `A ${coordinate} and a boundingbox were supplied, and a ${coordinate} on its own is not a center — provide either a center (latitude + longitude) or a boundingbox, not both.`;
  }
  if (supplied.hasLatitude) {
    return 'Longitude is missing — a center search needs latitude and longitude together.';
  }
  if (supplied.hasLongitude) {
    return 'Latitude is missing — a center search needs latitude and longitude together.';
  }
  return 'No search area was provided — supply a center (latitude + longitude), a boundingbox, a route, or a recognized countrycode.';
}

type SpatialArea = Exclude<SearchArea, { mode: 'country' }>;

/**
 * Say what the page left out and how to reach it. Two things can be missing at once — matches this
 * page skipped, and stations the search never retrieved — so the offset advice and the narrow-the-
 * search advice compose into one notice rather than one overwriting the other.
 *
 * `moreUpstream` decides what the notice is allowed to claim, and it is the whole reason this takes
 * two flags rather than one. A candidate page that came back short retrieved everything Open Charge
 * Map holds for the area, so `matched` IS the match count and there is nothing deeper to widen
 * toward — telling that caller to narrow the area would be both false and the opposite of what
 * recovers their data (paging does). A confirmed upstream remainder leaves `matched` a floor, so no sentence may state
 * it as the number of matching stations.
 */
function truncationGuidance(page: {
  area: SpatialArea;
  matched: number;
  maxresults: number;
  minchargepoints: boolean;
  sameConnection: boolean;
  moreRetrieved: boolean;
  moreUpstream: boolean;
  offset: number;
  pageSize: number;
  reach?: number;
}): string {
  const total = page.moreUpstream
    ? `${page.matched} stations retrieved`
    : `${page.matched} matching stations`;
  const holdsMore = remainderGuidance(page.area, page.reach);
  const deeper = page.moreUpstream ? ` ${holdsMore}` : '';
  /** Only a sentence that names the count may call it a floor; the zero-match branch names none. */
  const counted = page.moreUpstream ? ` That count is a floor: ${holdsMore}` : '';
  if (page.moreRetrieved) {
    return `Showing ${page.pageSize} of ${total}, from offset ${page.offset}. Pass offset ${page.offset + page.pageSize} on the same search for the next ${page.maxresults}.${counted}`;
  }
  if (page.matched === 0) {
    // Every other filter ran upstream and chose which stations were retrieved, so relaxing one cannot
    // surface a station this pool held; the remainder's own advice covers the area.
    const relax = `${page.minchargepoints ? ' Relax minchargepoints.' : ''}${page.sameConnection ? ' Relax sameConnection.' : ''}`;
    return `No station this search retrieved ${withinArea(page.area)}met the filters.${relax}${deeper}`;
  }
  if (page.pageSize === 0) {
    return `This search retrieved ${page.matched} station(s), so offset ${page.offset} is past the last one. Lower offset to read them.${counted}`;
  }
  return `Showing ${page.pageSize} of ${total}, from offset ${page.offset}. No further matches were retrieved.${counted}`;
}

/**
 * The area test a retrieved station has to pass before the filters, as the zero-match notice names
 * it: a box and a route corridor narrow the upstream search down, a radius is the search itself.
 */
function withinArea(area: SpatialArea): string {
  switch (area.mode) {
    case 'radius':
      return '';
    case 'box':
      return 'fell inside the box and ';
    case 'route':
      return `lay within ${area.distance} ${area.distanceUnit} of the route and `;
    default: {
      const unhandled: never = area;
      throw new Error(`Unhandled search area: ${JSON.stringify(unhandled)}`);
    }
  }
}

/** A distance or coordinate as the notices print it: at most `places` decimals, trailing zeros dropped. */
function rounded(value: number, places: number): number {
  return Number(value.toFixed(places));
}

/**
 * What to say when a lookahead proves Open Charge Map holds more than the pool: how far the pool
 * reached in this location mode, when the pool carries distances, and how to reach the rest. The
 * reach is floored so it never claims coverage past the farthest retrieved record.
 */
function remainderGuidance(area: SpatialArea, reach: number | undefined): string {
  const r = reach === undefined ? undefined : Math.floor(reach * 100) / 100;
  switch (area.mode) {
    case 'radius':
      return `Open Charge Map holds more stations than this search retrieved.${r === undefined ? '' : ` The retrieved stations reach ${r} of the ${area.distance} ${area.distanceUnit} radius.`} To reach farther stations, choose new centers in the remaining area and narrow the radius or add filters such as operatorid.`;
    case 'box':
      return `Open Charge Map holds more stations than this search retrieved.${r === undefined ? '' : ` The retrieved stations cover the box out to ${r} ${area.distanceUnit} from its center (${rounded(area.latitude, 6)}, ${rounded(area.longitude, 6)}); its farthest point is ${rounded(area.distance, 2)} ${area.distanceUnit} away.`} To reach the rest, split the box into smaller boxes or add filters.`;
    // Route matches carry no distance and arrive by descending station ID, so the pool spans the
    // whole route and says nothing about how far along it the search reached.
    case 'route':
      return 'Open Charge Map holds more stations than this search retrieved. Route matches arrive newest first (by descending station ID), so stations added earlier may be missing anywhere along the route. To reach the rest, search shorter stretches of the route, narrow distance, or add filters.';
    default: {
      const unhandled: never = area;
      throw new Error(`Unhandled search area: ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Numeric filters in the order shown in the search summary. */
const SUMMARY_FILTERS = [
  'connectiontypeid',
  'minpowerkw',
  'operatorid',
  'dataproviderid',
  'usagetypeid',
  'levelid',
  'statustypeid',
  'minchargepoints',
] as const;

function hasEquipmentFilter(input: z.infer<typeof FindStationsInput>): boolean {
  return (
    input.sameConnection &&
    (input.minpowerkw !== undefined ||
      input.connectiontypeid !== undefined ||
      input.levelid !== undefined)
  );
}

function emptySearchNotice(
  input: z.infer<typeof FindStationsInput>,
  summary: string,
  unknownCountry: boolean,
): string {
  const filters: string[] = SUMMARY_FILTERS.filter((key) => input[key] !== undefined);
  if (input.countrycode && !unknownCountry) filters.push('countrycode');
  if (hasEquipmentFilter(input)) filters.push('sameConnection');
  const relax = filters.length ? ` Relax ${filters.join(', ')}.` : '';
  const areaAdvice = input.boundingbox
    ? 'Widen the boundingbox.'
    : input.distance === MAX_DISTANCE
      ? 'Try a boundingbox covering the area because distance is already at its maximum.'
      : 'Widen the distance.';
  return `No charging stations matched ${summary} ${areaAdvice}${relax} Verify the coordinates are on land in a covered region.`;
}

/** Compose a human-readable echo of the resolved search and active filters. */
function buildSearchSummary(
  input: z.infer<typeof FindStationsInput>,
  area: SearchArea,
  unknownCountry: boolean,
): string {
  const bits: string[] = [];
  switch (area.mode) {
    case 'country':
      bits.push(`Country inventory in ascending station ID order, afterId=${area.afterId}`);
      break;
    case 'radius':
      bits.push(
        `Within ${area.distance} ${area.distanceUnit} of ${area.latitude},${area.longitude}`,
      );
      break;
    case 'box': {
      const b = area.box;
      bits.push(
        `Bounding box (${b.sw_lat},${b.sw_lng})-(${b.ne_lat},${b.ne_lng})${area.crossesAntimeridian ? ' crossing the antimeridian (±180° longitude)' : ''}, distances in ${area.distanceUnit} from its center ${rounded(area.latitude, 6)},${rounded(area.longitude, 6)}`,
      );
      break;
    }
    case 'route':
      bits.push(
        `Within ${area.distance} ${area.distanceUnit} of a ${area.route.length}-point route (${rounded(area.length, 2)} ${area.distanceUnit} long)`,
      );
      break;
    default: {
      const unhandled: never = area;
      throw new Error(`Unhandled search area: ${JSON.stringify(unhandled)}`);
    }
  }
  if (input.countrycode)
    bits.push(
      unknownCountry
        ? `countrycode=${input.countrycode.toUpperCase()} (unrecognized, not applied)`
        : `country=${input.countrycode.toUpperCase()}`,
    );
  for (const key of SUMMARY_FILTERS) {
    const value = input[key];
    if (value !== undefined) bits.push(`${key}=${value}`);
  }
  if (input.sameConnection) bits.push('sameConnection=true');
  if (input.offset > 0) bits.push(`offset=${input.offset}`);
  bits.push(`maxresults=${input.maxresults}`);
  return `${bits.join('; ')}.`;
}
