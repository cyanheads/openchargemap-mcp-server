/**
 * @fileoverview Open Charge Map service — HTTP client over the OCM `/v3/poi` endpoint with retry,
 * session-level result caching, and response normalization. Search uses `verbose=false` and
 * single-station detail `verbose=true`; the flag only decides whether null-valued keys are sent, so
 * both carry every populated field. Failed requests are translated to contract reasons
 * (`auth_failed` for 401/403, `upstream_unavailable` otherwise, retryable only for transient
 * failures — see `translateFetchError`) so calling tools surface a stable `data.reason`; one
 * deadline bounds a search and its optional comment batch, including retries.
 * @module services/openchargemap/openchargemap-service
 */

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { Context } from '@cyanheads/mcp-ts-core';
import {
  invalidParams,
  JsonRpcErrorCode,
  McpError,
  serviceUnavailable,
  unauthorized,
} from '@cyanheads/mcp-ts-core/errors';
import {
  defaultIsTransient,
  fetchWithTimeout,
  type RequestContext,
  requestContextService,
  withRetry,
} from '@cyanheads/mcp-ts-core/utils';
import type { ServerConfig } from '@/config/server-config.js';
import { getReferenceDataService } from '@/services/reference-data/reference-data-service.js';
import { isPlaceholderCoordinate } from './attribution.js';
import { type CommentSummary, commentSummary } from './comment-summary.js';
import { maskPrivateContacts } from './mask-private-contacts.js';
import { corridorBuffer, encodePolyline, routeGeometry } from './route-geometry.js';
import { matchesEquipment } from './search-filters.js';
import { boxCircle, boxContains } from './search-geometry.js';
import type {
  DistanceUnit,
  NormalizedComment,
  NormalizedConnection,
  NormalizedStation,
  NormalizedStationDetail,
  RawConnection,
  RawPoi,
  RawUserComment,
  RoutePoint,
  SearchArea,
  SearchLocation,
  SearchPoiParams,
  SearchPoiResult,
} from './types.js';

/** Result-cache TTL in seconds — station status drifts over minutes, not seconds. */
const CACHE_TTL_SECONDS = 600;

/** Spatial searches grow only when the next page or a stable ordering needs a wider pool. */
export const MAX_SEARCH_WINDOW = 5000;
const POOL_SIZES = [500, 2000, MAX_SEARCH_WINDOW];

/** Map the OCM integer distance-unit enum to a string. */
function distanceUnitLabel(raw: number | null | undefined): 'KM' | 'Miles' | undefined {
  if (raw === 1) return 'KM';
  if (raw === 2) return 'Miles';
  return;
}

/** OCM accepts a single integer or a comma-separated list for each ID filter. */
const ID_FILTERS = [
  'connectiontypeid',
  'operatorid',
  'dataproviderid',
  'usagetypeid',
  'levelid',
  'statustypeid',
] as const;

/** Sparse records can omit every field, but array members must still be JSON objects. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isRecordList(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.every(isRecord));
}

function isPoiRecord(value: unknown): value is RawPoi {
  return (
    isRecord(value) &&
    isRecordList(value.Connections) &&
    isRecordList(value.UserComments) &&
    isRecordList(value.MediaItems)
  );
}

/**
 * True when a raw POI carries usable coordinates. OCM stores some records at or a few metres off 0,0
 * ({@link isPlaceholderCoordinate}: false near-zero-distance matches otherwise) and omits lat/lng on
 * others (which `normalizeStation` then defaults to 0,0). Both are unusable for a proximity search, so
 * it drops them — checked on the raw address, ahead of the `?? 0` default that erases the distinction.
 */
function hasUsableCoordinates(poi: RawPoi): boolean {
  const lat = poi.AddressInfo?.Latitude;
  const lng = poi.AddressInfo?.Longitude;
  return typeof lat === 'number' && typeof lng === 'number' && !isPlaceholderCoordinate(lat, lng);
}

/**
 * Earth radii Open Charge Map measures a record's `Distance` with (`GeoManager.CalcDistance`). A box's
 * farthest-point distance uses the same ones, so it compares directly against the rows' distances.
 */
const REPORTED_EARTH_RADIUS: Record<DistanceUnit, number> = { KM: 6371, Miles: 3959 };

/**
 * The `distance` to send so Open Charge Map's search circle reaches a great-circle angle. OCM converts
 * miles to km at 0.621371192 miles per km and hands the km to MongoDB's `$nearSphere` in metres, which
 * MongoDB turns back into an angle over a 6378.1 km radius — larger than the 6371 km OCM reports
 * distances with, so a radius sent as-is reaches 0.11% short of itself (a 7.93 km search leaves out
 * stations OCM reports at 7.924–7.930 km). Rounded up to the metre, plus one, so a point on the
 * boundary stays inside.
 */
function queryDistance(angle: number, unit: DistanceUnit): number {
  const km = angle * 6378.1;
  return (Math.ceil((unit === 'Miles' ? km * 0.621371192 : km) * 1000) + 1) / 1000;
}

/** A station the requested area keeps, with the key the pool is ordered by. */
interface Placed {
  /** Compared in order, then station `id`. */
  rank: readonly [number, number];
  station: NormalizedStation;
}

/** A location resolved for one search. */
interface ResolvedLocation {
  /** What the caller is told about the search. */
  area: SearchArea;
  /**
   * The station as the requested area keeps it, carrying its route position in a route search, or
   * undefined when it lies outside the area: the distance search around a box also reaches the
   * segments of the circle beyond the box's edges, and the corridor Open Charge Map buffers around
   * a route is wider than the requested one.
   */
  place: (station: NormalizedStation, distance: number | undefined) => Placed | undefined;
  /** The location parameters Open Charge Map receives. */
  query: Record<string, string>;
}

/** Ranked by distance from the search point; a station without one sorts after every station with one. */
function byDistance(station: NormalizedStation, distance: number | undefined): Placed {
  return { rank: [distance ?? Number.POSITIVE_INFINITY, 0], station };
}

/**
 * Pool order: rank, then station `id` — co-located stations share a distance, and the tie-break keeps
 * a refetched pool in the order earlier pages were cut from. Two stations ranked at infinity compare
 * as `NaN`, which falls through to the next key like a tie.
 */
function byRankThenId(a: Placed, b: Placed): number {
  return a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1] || a.station.id - b.station.id;
}

/** A distance search: records come back nearest first, each with its `Distance` from the point. */
function distanceQuery(
  latitude: number,
  longitude: number,
  angle: number,
  unit: DistanceUnit,
): Record<string, string> {
  return {
    latitude: String(latitude),
    longitude: String(longitude),
    distance: String(queryDistance(angle, unit)),
    distanceunit: unit,
  };
}

/**
 * Resolve a location into the upstream search that covers it. A bounding box is searched from its
 * center out to its farthest point and narrowed back to the box afterwards: OCM's own `boundingbox`
 * parameter evaluates a geodesic polygon whose east–west edges bow poleward, which returns stations
 * outside a wide box, never returns some inside it, and reads a box crossing ±180° as its complement.
 * A route runs as OCM's polyline search, widened to cover the requested corridor and narrowed back to
 * it ({@link resolveRoute}).
 */
function resolveLocation(location: Exclude<SearchLocation, { mode: 'country' }>): ResolvedLocation {
  switch (location.mode) {
    case 'radius':
      return {
        area: location,
        place: byDistance,
        query: distanceQuery(
          location.latitude,
          location.longitude,
          location.distance / REPORTED_EARTH_RADIUS[location.distanceUnit],
          location.distanceUnit,
        ),
      };
    case 'box': {
      const { box, distanceUnit } = location;
      const circle = boxCircle(box);
      return {
        area: {
          mode: 'box',
          box,
          crossesAntimeridian: circle.crossesAntimeridian,
          distance: circle.farthestAngle * REPORTED_EARTH_RADIUS[distanceUnit],
          distanceUnit,
          latitude: circle.latitude,
          longitude: circle.longitude,
        },
        place: (station, distance) =>
          boxContains(box, station.address.latitude, station.address.longitude)
            ? byDistance(station, distance)
            : undefined,
        query: distanceQuery(circle.latitude, circle.longitude, circle.farthestAngle, distanceUnit),
      };
    }
    case 'route':
      return resolveRoute(location.route, location.distance, location.distanceUnit);
    default: {
      const unhandled: never = location;
      throw new Error(`Unhandled search location: ${JSON.stringify(unhandled)}`);
    }
  }
}

/**
 * Round distances for both output surfaces. Radius and box ranking retains raw precision.
 */
function hundredths(value: number): number {
  return Math.round(value * 100) / 100;
}

/** A route search the corridor geometry refuses, with the next move as its recovery hint. */
function unsearchableRoute(message: string, hint: string): McpError {
  return invalidParams(message, { reason: 'invalid_location', recovery: { hint } });
}

/**
 * A route search that ran out the request timeout. Unlike any other timeout it is not retried: the
 * same request takes as long again, so a retry would only spend the deadline and fail the same way.
 */
function routeTimedOut(cause: McpError): McpError {
  return serviceUnavailable(
    `Open Charge Map did not answer this route search within the ${REQUEST_TIMEOUT_MS / 1000} s request timeout.`,
    {
      reason: 'upstream_unavailable',
      retryable: false,
      recovery: {
        hint: 'Send the route with fewer points, or search a stretch of it with a center or a boundingbox.',
      },
    },
    { cause },
  );
}

/**
 * Resolve a route into Open Charge Map's polyline search. OCM buffers the polyline by `distance`/200
 * degrees, which is not a corridor of `distance` km — at 47° N its 5 km buffer reaches 2.8 km north
 * and 1.9 km east — so the request carries the buffer that covers the requested corridor everywhere
 * ({@link corridorBuffer}), always in km, and the stations it returns are narrowed back to those
 * within `distance` of the route. OCM returns them newest first with no `Distance`, so each station
 * gets its own position along and off the route, and the pool runs in the order a driver meets them.
 *
 * Refused before any request: a leg spanning 180° of longitude or more (OCM's planar buffer wraps it
 * around the globe), and a corridor whose buffer would cross a pole or ±180° longitude.
 */
function resolveRoute(route: RoutePoint[], distance: number, unit: DistanceUnit): ResolvedLocation {
  route.forEach((point, i) => {
    const previous = route[i - 1];
    const span = previous ? Math.abs(point.longitude - previous.longitude) : 0;
    if (span >= 180) {
      throw unsearchableRoute(
        `route[${i - 1}] and route[${i}] are ${Number(span.toFixed(6))}° of longitude apart; each leg of a route must span less than 180°.`,
        'Add points to split a leg that long. A route that crosses ±180° longitude has to be searched as two routes, one on each side ending short of the meridian, or covered with a boundingbox, which can span it.',
      );
    }
  });

  const radius = REPORTED_EARTH_RADIUS[unit];
  const buffer = corridorBuffer(route, distance / radius);
  if ('widest' in buffer) {
    const widest = Math.floor(buffer.widest * radius * 100) / 100;
    throw unsearchableRoute(
      `A ${distance} ${unit} corridor around this route reaches past a pole or ±180° longitude, which Open Charge Map's corridor search cannot cross.`,
      widest > 0
        ? `Narrow distance to ${widest} ${unit} or less, or search the stretch nearest the pole or ±180° longitude with a center or a boundingbox.`
        : 'A point of this route lies too close to a pole or to ±180° longitude for any corridor; search that stretch with a center or a boundingbox instead.',
    );
  }

  const geometry = routeGeometry(route);
  return {
    area: { mode: 'route', route, distance, distanceUnit: unit, length: geometry.length * radius },
    // Ranked by the rounded values the caller reads, so the order never contradicts them.
    place: (station) => {
      const { along, off } = geometry.locate(station.address.latitude, station.address.longitude);
      if (off * radius > distance) return;
      const routeDistance = hundredths(along * radius);
      const offRouteDistance = hundredths(off * radius);
      return {
        rank: [routeDistance, offRouteDistance],
        station: { ...station, distanceUnit: unit, routeDistance, offRouteDistance },
      };
    },
    query: {
      // Rounded up to the metre, so the buffer never falls short of the one computed.
      distance: String(Math.ceil(buffer.degrees * 200 * 1000) / 1000),
      distanceunit: 'KM',
      polyline: encodePolyline(route),
    },
  };
}

/**
 * The longest request target (path and query) Open Charge Map accepts: its server takes a request
 * line of at most 8,192 bytes, so `GET `, ` HTTP/1.1`, and the line break leave 8,177 for the target
 * (measured: 8,177 → 200, 8,178 → 414). Check both polylines and batches of station IDs.
 */
const MAX_REQUEST_TARGET_BYTES = 8177;

function requestTargetBytes(url: string): number {
  const target = new URL(url);
  return target.pathname.length + target.search.length;
}

/** The largest `Distance` among raw records, or undefined when none carries one. */
function farthestDistance(pool: RawPoi[]): number | undefined {
  const distances = pool
    .map((poi) => poi.AddressInfo?.Distance)
    .filter((distance): distance is number => typeof distance === 'number');
  return distances.length > 0 ? Math.max(...distances) : undefined;
}

/** Bounds one request to Open Charge Map, headers and body together. */
const REQUEST_TIMEOUT_MS = 15_000;

/** Budget across all OCM requests for one tool call, including retries. */
export const OCM_DEADLINE_MS = 50_000;

/**
 * Hash a composed cache key to a storage-safe token. The framework's key validator allows only
 * `[a-zA-Z0-9_.\-/]` — no colons — so segments join with hyphens (the hash is hex, also safe).
 */
function cacheKey(prefix: string, payload: unknown): string {
  const hash = createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 32);
  return `ocm-${prefix}-${hash}`;
}

export class OpenChargeMapService {
  constructor(private readonly serverConfig: ServerConfig) {}

  /**
   * Cache the deepest spatial pool independently of the requested window. A page that
   * consumes every filtered match needs a larger pool to prove whether it has a successor.
   * Country cursors instead advance through raw IDs, even on an empty filtered page.
   */
  async searchPois(
    params: SearchPoiParams,
    ctx: Context,
    deadlineAtMs = Date.now() + OCM_DEADLINE_MS,
    window = { offset: 0, maxresults: 25 },
  ): Promise<SearchPoiResult> {
    const { location } = params;
    if (location.mode === 'country') {
      return this.countryPage(location, params, ctx, deadlineAtMs);
    }

    const key = cacheKey('search-v5', params);
    const end = window.offset + window.maxresults;
    const coversPage = (result: SearchPoiResult) =>
      !result.moreUpstream ||
      result.candidateCap === MAX_SEARCH_WINDOW ||
      (result.matches.length > end &&
        (result.stableCount === undefined || end <= result.stableCount));
    let pool = await ctx.state.get<SearchPoiResult>(key);
    if (pool && coversPage(pool)) {
      ctx.log.debug('OCM search cache hit', { key });
      return pool;
    }

    const located = resolveLocation(location);
    for (const candidateCap of POOL_SIZES) {
      if (pool && candidateCap <= pool.candidateCap) continue;
      if (location.mode === 'route' && candidateCap === 2000) continue;
      const url = this.buildSearchUrl(params, located.query, candidateCap + 1);
      if (location.mode === 'route') {
        const bytes = requestTargetBytes(url);
        if (bytes > MAX_REQUEST_TARGET_BYTES) {
          throw unsearchableRoute(
            `This route makes a ${bytes}-byte request to Open Charge Map, past the ${MAX_REQUEST_TARGET_BYTES} bytes it accepts.`,
            'Send fewer route points: thin out densely sampled geometry, keeping the points where the route turns.',
          );
        }
      }

      let raw: RawPoi[];
      try {
        raw = await this.fetchPois(
          url,
          'searchPois',
          ctx,
          deadlineAtMs,
          location.mode === 'route' ? routeTimedOut : undefined,
        );
      } catch (error) {
        if (
          ctx.signal.aborted ||
          !(error instanceof McpError) ||
          error.data?.reason !== 'upstream_unavailable' ||
          error.data?.retryable !== true ||
          !pool ||
          (pool.stableCount ?? pool.matches.length) <= window.offset ||
          Date.now() >= deadlineAtMs
        ) {
          throw error;
        }
        return { ...pool, matches: pool.matches.slice(0, pool.stableCount), expansionFailed: true };
      }

      const radius = location.mode === 'radius' ? location.distance : undefined;
      const inRange = (poi: RawPoi) => {
        const d = poi.AddressInfo?.Distance;
        return radius === undefined || d == null || d <= radius;
      };
      const lookahead = raw[candidateCap];
      const moreUpstream = lookahead !== undefined && inRange(lookahead);
      const candidates = raw.slice(0, candidateCap).filter(inRange);
      const reach = farthestDistance(candidates);

      /**
       * Routes reorder the entire newest-first set. Without a known distance boundary
       * we also cannot prove that a larger pool leaves even the first page unchanged.
       */
      const boundary = lookahead?.AddressInfo?.Distance;
      const canExpand = moreUpstream && candidateCap < MAX_SEARCH_WINDOW;
      if (
        canExpand &&
        (location.mode === 'route' ||
          boundary == null ||
          candidates.some((poi) => poi.AddressInfo?.Distance == null))
      )
        continue;

      const ranked = candidates
        .filter(hasUsableCoordinates)
        .map((poi) =>
          located.place(this.normalizeStation(poi), poi.AddressInfo?.Distance ?? undefined),
        )
        .filter((placed): placed is Placed => placed !== undefined)
        .filter(({ station }) => matchesEquipment(station, params))
        .sort(byRankThenId);
      // A smaller ID in the rest of a tie can displace a row, but only from the tie onward.
      const split =
        canExpand && boundary != null && reach !== undefined && boundary <= reach
          ? ranked.findIndex(({ rank }) => rank[0] >= boundary)
          : -1;
      pool = {
        area: located.area,
        candidateCap,
        fetched: Math.min(raw.length, candidateCap),
        matches: ranked.map(({ station }) => station),
        ...(split < 0 ? {} : { stableCount: split }),
        moreUpstream,
        ...(reach === undefined ? {} : { reach }),
      };
      // A concurrent page may have finished a promotion during this fetch. Keep the
      // deeper result. Exhausted searches and the final depth need no extra read.
      const concurrent = canExpand ? await ctx.state.get<SearchPoiResult>(key) : null;
      if (concurrent && concurrent.candidateCap > candidateCap) {
        pool = concurrent;
      } else {
        await ctx.state.set(key, pool, { ttl: CACHE_TTL_SECONDS });
      }
      if (coversPage(pool)) return pool;
    }
    throw new Error('Search pool sizes must include the maximum search window.');
  }

  /** Only the scanned rows advance the cursor. The lookahead belongs to the next page. */
  private async countryPage(
    location: Extract<SearchLocation, { mode: 'country' }>,
    params: SearchPoiParams,
    ctx: Context,
    deadlineAtMs: number,
  ): Promise<SearchPoiResult> {
    const { countrycode, afterId, limit } = location;
    const url = this.buildSearchUrl(
      params,
      { countrycode, sortby: 'id_asc', greaterthanid: String(afterId) },
      limit + 1,
    );
    const raw = await this.fetchPois(url, 'searchPois', ctx, deadlineAtMs);
    const matches: NormalizedStation[] = [];
    let droppedCoordinates = 0;
    let lastId = afterId;
    for (const [index, poi] of raw.entries()) {
      const id = poi.ID;
      const country = poi.AddressInfo?.Country?.ISOCode;
      if (
        id === undefined ||
        !Number.isInteger(id) ||
        id <= lastId ||
        id > 2_147_483_647 ||
        (country != null && (typeof country !== 'string' || country.toUpperCase() !== countrycode))
      ) {
        throw this.malformedResponse(
          'Open Charge Map returned an invalid country page. Expected ascending station IDs in the requested country.',
        );
      }
      if (index === limit) break;
      lastId = id;
      if (!hasUsableCoordinates(poi)) {
        droppedCoordinates++;
        continue;
      }
      const station = this.normalizeStation(poi);
      delete station.distance;
      delete station.distanceUnit;
      if (matchesEquipment(station, params)) matches.push(station);
    }
    const moreUpstream = raw.length > limit;
    return {
      area: {
        mode: 'country',
        afterId,
        droppedCoordinates,
        ...(moreUpstream ? { nextAfterId: lastId } : {}),
      },
      candidateCap: limit,
      fetched: Math.min(raw.length, limit),
      matches,
      moreUpstream,
    };
  }

  /** Join only the sliced page. OCM may reorder or omit requested IDs and defaults to 100 results. */
  async withCommentSummaries(
    page: NormalizedStation[],
    ctx: Context,
    deadlineAtMs: number,
  ): Promise<(NormalizedStation & CommentSummary)[]> {
    const ids = new Set(
      page.map(({ id }) => id).filter((id) => Number.isSafeInteger(id) && id > 0),
    );
    const summaries = new Map<number, CommentSummary>();
    if (ids.size) {
      const url = this.buildDetailUrl([...ids], true);
      const batch =
        requestTargetBytes(url) > MAX_REQUEST_TARGET_BYTES
          ? []
          : await this.fetchPois(url, 'commentSummaries', ctx, deadlineAtMs);
      for (const { ID, UserComments } of batch) {
        if (ID === undefined || !ids.has(ID)) continue;
        // A duplicate record makes the station's list ambiguous.
        summaries.set(ID, commentSummary(summaries.has(ID) ? undefined : UserComments));
      }
    }
    return page.map((station) => ({
      ...station,
      ...(summaries.get(station.id) ?? commentSummary(undefined)),
    }));
  }

  /**
   * Fetch a single station's full record by numeric OCM ID (`verbose=true`).
   * Returns `null` when OCM responds HTTP 200 with `[]` (no such station) — the caller throws
   * `not_found`. `includeComments` embeds `UserComments[]`.
   */
  async getPoi(
    id: number,
    options: { includeComments: boolean },
    ctx: Context,
  ): Promise<NormalizedStationDetail | null> {
    const key = cacheKey('poi-v3', { id, includeComments: options.includeComments });
    const cached = await ctx.state.get<NormalizedStationDetail | 'EMPTY'>(key);
    if (cached === 'EMPTY') return null;
    if (cached) {
      ctx.log.debug('OCM detail cache hit', { key, id });
      return cached;
    }

    const url = this.buildDetailUrl(id, options.includeComments);
    const raw = await this.fetchPois(url, 'getPoi', ctx);
    if (raw.length === 0) {
      await ctx.state.set(key, 'EMPTY', { ttl: CACHE_TTL_SECONDS });
      return null;
    }
    // OCM can ignore chargepointid and return the default page. Only [] proves absence.
    let station: NormalizedStationDetail | undefined;
    for (const poi of raw) {
      if (poi.ID !== id) continue;
      const detail = this.normalizeStationDetail(poi, options.includeComments);
      if (station && !isDeepStrictEqual(station, detail)) {
        throw this.malformedResponse(
          'Open Charge Map returned multiple records with conflicting details for the requested ID.',
        );
      }
      station = detail;
    }
    if (!station) {
      throw this.malformedResponse(
        'Open Charge Map returned no matching station in a nonempty response. The requested station’s existence is unknown.',
      );
    }
    await ctx.state.set(key, station, { ttl: CACHE_TTL_SECONDS });
    return station;
  }

  // --- URL construction ---

  private buildSearchUrl(
    params: SearchPoiParams,
    location: ResolvedLocation['query'],
    candidateCap: number,
  ): string {
    const qs = new URLSearchParams({
      output: 'json',
      compact: 'false',
      verbose: 'false',
      maxresults: String(candidateCap),
      ...location,
    });

    if (params.countrycode) qs.set('countrycode', params.countrycode.toUpperCase());
    if (params.minpowerkw !== undefined) qs.set('minpowerkw', String(params.minpowerkw));
    // No minimum-charge-point param is sent: OCM's `minnumberofpoints` is inert (confirmed live —
    // present or absent, the same records come back in the same order). `matchesEquipment`
    // carries that contract instead.

    for (const key of ID_FILTERS) {
      const value = params[key]?.toString();
      if (value) qs.set(key, value);
    }

    return `${this.serverConfig.baseUrl}/poi?${qs.toString()}`;
  }

  private buildDetailUrl(id: number | number[], includeComments: boolean): string {
    const qs = new URLSearchParams({
      output: 'json',
      compact: 'false',
      verbose: 'true',
      chargepointid: String(id),
    });
    if (Array.isArray(id)) qs.set('maxresults', String(id.length));
    if (includeComments) qs.set('includecomments', 'true');
    return `${this.serverConfig.baseUrl}/poi?${qs.toString()}`;
  }

  // --- fetch + retry + error translation ---

  /**
   * Fetch and parse a POI array, with retry over the full pipeline and status→reason mapping. One
   * deadline bounds every attempt and backoff together; a ladder that runs out of it is the same
   * retryable `upstream_unavailable` an exhausted ladder is, since a later call can still succeed.
   * `timedOut`, when given, is what an attempt that runs out the request timeout fails with instead
   * of a retry.
   */
  private async fetchPois(
    url: string,
    operation: 'searchPois' | 'getPoi' | 'commentSummaries',
    ctx: Context,
    deadlineAtMs = Date.now() + OCM_DEADLINE_MS,
    timedOut?: (cause: McpError) => McpError,
  ): Promise<RawPoi[]> {
    const reqCtx: RequestContext = requestContextService.createRequestContext({
      operation,
      parentContext: { requestId: ctx.requestId, traceId: ctx.traceId, tenantId: ctx.tenantId },
    });
    const deadlineMs = deadlineAtMs - Date.now();
    ctx.signal.throwIfAborted();
    if (deadlineMs <= 0) throw this.deadlineExceeded();
    try {
      return await withRetry(
        async ({ signal }) => {
          let response: Response;
          try {
            // The attempt's signal carries the caller's cancellation and the ladder's deadline, so the
            // deadline also ends an attempt already in flight, not just the waits between attempts.
            response = await fetchWithTimeout(url, REQUEST_TIMEOUT_MS, reqCtx, {
              headers: { 'X-API-Key': this.serverConfig.apiKey },
              signal,
            });
          } catch (error) {
            if (!(error instanceof McpError)) throw error;
            throw this.translateFetchError(error, timedOut);
          }
          let data: unknown;
          try {
            data = await response.json();
          } catch (error) {
            // The request deadline follows the body, so a stall, a dropped connection, or the
            // caller cancelling mid-read rejects the read with a classified fetch failure, not a
            // parse failure — translated like one from the header phase, cancellation untouched.
            if (error instanceof McpError) throw this.translateFetchError(error, timedOut);
            if (!(error instanceof SyntaxError)) throw error;
            throw this.malformedResponse(
              'Open Charge Map returned a body that is not valid JSON.',
              error,
            );
          }
          if (!Array.isArray(data)) {
            throw this.malformedResponse(
              'Open Charge Map returned an unexpected (non-array) response.',
            );
          }
          // Optional summaries validate each comment list independently to preserve sibling results.
          if (!data.every(operation === 'commentSummaries' ? isRecord : isPoiRecord)) {
            throw this.malformedResponse(
              'Open Charge Map returned a station list containing an unreadable entry.',
            );
          }
          return data;
        },
        {
          operation,
          context: reqCtx,
          baseDelayMs: 1500,
          deadlineMs,
          isTransient: (error) => error instanceof McpError && defaultIsTransient(error),
          signal: ctx.signal,
        },
      );
    } catch (error) {
      if (ctx.signal.aborted || !(error instanceof McpError)) throw error;
      const reason = error.data?.reason;
      if (reason === 'retry_deadline_exceeded') throw this.deadlineExceeded(error);
      // A failed optional batch leaves every ID unmatched, never a confirmed zero.
      if (
        operation === 'commentSummaries' &&
        (reason === 'upstream_unavailable' || reason === 'auth_failed')
      ) {
        return [];
      }
      throw error;
    }
  }

  private deadlineExceeded(cause?: McpError): McpError {
    return serviceUnavailable(
      'Open Charge Map did not answer before the request deadline.',
      { reason: 'upstream_unavailable', retryable: true },
      { cause },
    );
  }

  /**
   * One envelope for unreadable bodies and inconsistent station IDs. These are the same failure as a non-2xx
   * (OCM did not return usable data), so they carry the declared `upstream_unavailable` reason and
   * stay retryable rather than surfacing as a raw parser exception. The calling tool's `errors[]`
   * entry supplies the recovery hint at the handler boundary.
   */
  private malformedResponse(message: string, cause?: unknown): Error {
    return serviceUnavailable(
      message,
      { reason: 'upstream_unavailable', retryable: true },
      { cause },
    );
  }

  /**
   * Re-tag a failed fetch with the reason the calling tools declare. `fetchWithTimeout` throws an
   * `McpError` classified from the HTTP status, and `data.retryable` decides whether `withRetry`
   * tries again:
   * - 401/403 — OCM's answer to a missing or invalid key — becomes `auth_failed`, not retryable.
   * - A transient failure (408, 425, 429, 5xx other than 501, a network error, a timeout) becomes
   *   `upstream_unavailable`, retryable; the tool's declared recovery (retry later) applies. A
   *   `Retry-After` the upstream sent stays on `data.retryAfter`, so `withRetry` waits it out (or
   *   fails at once when it outlasts the ladder) and the caller is told the wait.
   * - A request that ran out the request timeout becomes `timedOut`'s failure instead, when the
   *   caller passes one.
   * - Any other HTTP rejection (400, 404, 414, 422, 501, …) becomes `upstream_unavailable`, not
   *   retryable, with a recovery hint of its own: the same request gets the same answer.
   * - A caller cancellation passes through untouched.
   */
  private translateFetchError(error: McpError, timedOut?: (cause: McpError) => McpError): Error {
    if (timedOut && error.data?.errorSource === 'FetchTimeout') {
      return timedOut(error);
    }
    const code = error.code;
    if (code === JsonRpcErrorCode.Unauthorized || code === JsonRpcErrorCode.Forbidden) {
      return unauthorized('Open Charge Map rejected the API key (HTTP 401/403).', {
        reason: 'auth_failed',
        retryable: false,
      });
    }
    if (defaultIsTransient(error)) {
      const retryAfter = error.data?.retryAfter;
      return serviceUnavailable(
        error.message,
        {
          reason: 'upstream_unavailable',
          retryable: true,
          ...(retryAfter === undefined ? {} : { retryAfter }),
        },
        { cause: error },
      );
    }
    const status = error.data?.status;
    if (typeof status !== 'number') return error;
    return serviceUnavailable(
      error.message,
      {
        reason: 'upstream_unavailable',
        retryable: false,
        recovery: {
          hint: `Open Charge Map refused this request (HTTP ${status}), and sending it again unchanged gets the same refusal. Change the request's inputs, or report the failure to the server operator if they look valid.`,
        },
      },
      { cause: error },
    );
  }

  // --- normalization ---

  private normalizeStation(poi: RawPoi): NormalizedStation {
    const addr = poi.AddressInfo ?? {};
    const usage = poi.UsageType ?? undefined;
    const status = poi.StatusType ?? undefined;
    const ref = getReferenceDataService();
    const distUnit = distanceUnitLabel(addr.DistanceUnit);
    const usageCost = poi.UsageCost?.trim();

    const station: NormalizedStation = {
      id: poi.ID ?? 0,
      uuid: poi.UUID ?? '',
      title: addr.Title?.trim() || `Station ${poi.ID ?? ''}`.trim(),
      address: {
        latitude: addr.Latitude ?? 0,
        longitude: addr.Longitude ?? 0,
        ...(addr.AddressLine1 ? { line1: addr.AddressLine1 } : {}),
        ...(addr.AddressLine2 ? { line2: addr.AddressLine2 } : {}),
        ...(addr.Town ? { town: addr.Town } : {}),
        ...(addr.StateOrProvince ? { stateOrProvince: addr.StateOrProvince } : {}),
        ...(addr.Postcode ? { postcode: addr.Postcode } : {}),
        ...(addr.Country?.Title ? { country: addr.Country.Title } : {}),
        ...(addr.Country?.ISOCode ? { countryCode: addr.Country.ISOCode } : {}),
        ...(addr.AccessComments
          ? { accessComments: maskPrivateContacts(poi, addr.AccessComments) }
          : {}),
      },
      connections: (poi.Connections ?? []).map((c) => this.normalizeConnection(c)),
      ...(typeof addr.Distance === 'number' ? { distance: hundredths(addr.Distance) } : {}),
      ...(distUnit ? { distanceUnit: distUnit } : {}),
      ...(poi.OperatorInfo?.Title ? { operator: poi.OperatorInfo.Title } : {}),
      ...(typeof poi.OperatorID === 'number' ? { operatorId: poi.OperatorID } : {}),
      ...(poi.OperatorsReference ? { operatorReference: poi.OperatorsReference } : {}),
      ...(usage?.Title ? { usageType: usage.Title } : {}),
      // 0 is OCM's "(Unknown)" usage type — a real ID the usagetypeid filter takes, so it is kept.
      ...(typeof usage?.ID === 'number'
        ? { usageTypeId: usage.ID }
        : typeof poi.UsageTypeID === 'number'
          ? { usageTypeId: poi.UsageTypeID }
          : {}),
      ...(usageCost ? { usageCost: maskPrivateContacts(poi, usageCost) } : {}),
      ...(typeof usage?.IsPayAtLocation === 'boolean'
        ? { isPayAtLocation: usage.IsPayAtLocation }
        : {}),
      ...(typeof usage?.IsMembershipRequired === 'boolean'
        ? { isMembershipRequired: usage.IsMembershipRequired }
        : {}),
      ...(typeof usage?.IsAccessKeyRequired === 'boolean'
        ? { isAccessKeyRequired: usage.IsAccessKeyRequired }
        : {}),
      ...(typeof poi.NumberOfPoints === 'number' ? { numberOfPoints: poi.NumberOfPoints } : {}),
      ...(status?.Title ? { status: status.Title } : {}),
      ...(typeof status?.ID === 'number'
        ? { statusTypeId: status.ID }
        : typeof poi.StatusTypeID === 'number'
          ? { statusTypeId: poi.StatusTypeID }
          : {}),
      // IsOperational is ABSENT for Unknown (ID 0) — only set when the key is actually present.
      ...(typeof status?.IsOperational === 'boolean'
        ? { isOperational: status.IsOperational }
        : {}),
      ...(poi.DateLastVerified !== undefined ? { dateLastVerified: poi.DateLastVerified } : {}),
      ...(poi.DatePlanned ? { datePlanned: poi.DatePlanned } : {}),
      ...(typeof poi.IsRecentlyVerified === 'boolean'
        ? { isRecentlyVerified: poi.IsRecentlyVerified }
        : {}),
      ...(poi.DataProvider?.Title ? { dataProvider: poi.DataProvider.Title } : {}),
      ...(poi.DataProvidersReference ? { dataProviderReference: poi.DataProvidersReference } : {}),
      ...(typeof poi.DataProvider?.ID === 'number'
        ? { dataProviderId: poi.DataProvider.ID }
        : typeof poi.DataProviderID === 'number'
          ? { dataProviderId: poi.DataProviderID }
          : {}),
      ...(poi.DataProvider?.License?.trim()
        ? { dataProviderLicense: poi.DataProvider.License.trim() }
        : {}),
      ...(typeof poi.DataProvider?.IsOpenDataLicensed === 'boolean'
        ? { isOpenDataLicensed: poi.DataProvider.IsOpenDataLicensed }
        : {}),
    };

    // Backfill operator/usage/status titles from reference data when OCM left them off but gave an ID.
    if (!station.operator && typeof poi.OperatorID === 'number') {
      const label = ref.labelFor('operators', poi.OperatorID);
      if (label) station.operator = label;
    }
    return station;
  }

  private normalizeStationDetail(poi: RawPoi, includeComments: boolean): NormalizedStationDetail {
    const base = this.normalizeStation(poi);
    const generalComments = poi.GeneralComments?.trim();
    const detail: NormalizedStationDetail = {
      ...base,
      ...(generalComments ? { generalComments: maskPrivateContacts(poi, generalComments) } : {}),
      ...this.normalizeContacts(poi),
      ...(poi.DateCreated?.trim() ? { dateCreated: poi.DateCreated.trim() } : {}),
      ...(poi.DataProvider?.WebsiteURL ? { dataProviderUrl: poi.DataProvider.WebsiteURL } : {}),
      ...(poi.DateLastStatusUpdate !== undefined
        ? { dateLastStatusUpdate: poi.DateLastStatusUpdate }
        : {}),
      ...(poi.SubmissionStatus?.Title ? { submissionStatus: poi.SubmissionStatus.Title } : {}),
    };

    const media = (poi.MediaItems ?? [])
      .filter((m): m is { ItemURL: string; Comment?: string | null } => Boolean(m.ItemURL))
      .map((m) => ({ url: m.ItemURL, ...(m.Comment ? { comment: m.Comment } : {}) }));
    if (media.length > 0) detail.media = media;

    if (includeComments) {
      detail.comments = this.normalizeComments(poi.UserComments ?? []);
    }
    return detail;
  }

  /**
   * Every way to reach a person the record carries: the site's phones and link, and the operator's
   * website, phone, and fault-report address. All six are withheld when OCM flags the operator as a
   * private individual — a home owner sharing a charger, whose site phone is a household's.
   */
  private normalizeContacts(
    poi: RawPoi,
  ): Pick<
    NormalizedStationDetail,
    | 'contactPhone'
    | 'contactPhoneSecondary'
    | 'relatedUrl'
    | 'operatorWebsite'
    | 'operatorPhone'
    | 'operatorFaultReportEmail'
  > {
    if (poi.OperatorInfo?.IsPrivateIndividual === true) return {};
    const addr = poi.AddressInfo ?? {};
    const operator = poi.OperatorInfo ?? {};
    return {
      ...(addr.ContactTelephone1?.trim() ? { contactPhone: addr.ContactTelephone1.trim() } : {}),
      ...(addr.ContactTelephone2?.trim()
        ? { contactPhoneSecondary: addr.ContactTelephone2.trim() }
        : {}),
      ...(addr.RelatedURL?.trim() ? { relatedUrl: addr.RelatedURL.trim() } : {}),
      ...(operator.WebsiteURL?.trim() ? { operatorWebsite: operator.WebsiteURL.trim() } : {}),
      ...(operator.PhonePrimaryContact?.trim()
        ? { operatorPhone: operator.PhonePrimaryContact.trim() }
        : {}),
      ...(operator.FaultReportEmail?.trim()
        ? { operatorFaultReportEmail: operator.FaultReportEmail.trim() }
        : {}),
    };
  }

  private normalizeConnection(c: RawConnection): NormalizedConnection {
    const connectionTypeId = c.ConnectionTypeID ?? c.ConnectionType?.ID;
    const levelId = c.LevelID ?? c.Level?.ID;
    return {
      ...(typeof c.StatusType?.ID === 'number'
        ? { statusTypeId: c.StatusType.ID }
        : typeof c.StatusTypeID === 'number'
          ? { statusTypeId: c.StatusTypeID }
          : {}),
      ...(c.StatusType?.Title ? { status: c.StatusType.Title } : {}),
      ...(typeof c.StatusType?.IsOperational === 'boolean'
        ? { isOperational: c.StatusType.IsOperational }
        : {}),
      ...(c.Comments?.trim() ? { notes: c.Comments.trim() } : {}),
      ...(typeof connectionTypeId === 'number' ? { connectionTypeId } : {}),
      ...(c.ConnectionType?.Title ? { connectionType: c.ConnectionType.Title } : {}),
      ...(c.Level?.Title ? { level: c.Level.Title } : {}),
      ...(typeof levelId === 'number' ? { levelId } : {}),
      ...(c.PowerKW !== undefined ? { powerKW: c.PowerKW } : {}),
      ...(c.CurrentType?.Title ? { currentType: c.CurrentType.Title } : {}),
      ...(c.Amps !== undefined ? { amps: c.Amps } : {}),
      ...(c.Voltage !== undefined ? { voltage: c.Voltage } : {}),
      ...(c.Quantity !== undefined ? { quantity: c.Quantity } : {}),
    };
  }

  /**
   * Normalize and sort comments newest-first. The check-in outcome is the charge-attempt result —
   * it carries the meaning on records where OCM leaves `Comment` null — so its title, ID, and
   * OCM's own positive/negative classification all come across.
   */
  private normalizeComments(raw: RawUserComment[]): NormalizedComment[] {
    return raw
      .map((c) => ({
        ...(c.UserName ? { user: c.UserName } : {}),
        ...(c.CommentType?.Title ? { commentType: c.CommentType.Title } : {}),
        ...(c.CheckinStatusType?.Title ? { checkinStatus: c.CheckinStatusType.Title } : {}),
        ...(typeof c.CheckinStatusType?.ID === 'number'
          ? { checkinStatusId: c.CheckinStatusType.ID }
          : typeof c.CheckinStatusTypeID === 'number'
            ? { checkinStatusId: c.CheckinStatusTypeID }
            : {}),
        ...(typeof c.CheckinStatusType?.IsPositive === 'boolean'
          ? { checkinStatusIsPositive: c.CheckinStatusType.IsPositive }
          : {}),
        ...(c.Comment ? { comment: c.Comment } : {}),
        ...(c.Rating !== undefined ? { rating: c.Rating } : {}),
        ...(c.RelatedURL ? { relatedUrl: c.RelatedURL } : {}),
        ...(c.DateCreated ? { dateCreated: c.DateCreated } : {}),
      }))
      .sort((a, b) => {
        const ta = a.dateCreated ? Date.parse(a.dateCreated) : 0;
        const tb = b.dateCreated ? Date.parse(b.dateCreated) : 0;
        return tb - ta;
      });
  }
}

// --- Init/accessor pattern ---

let _service: OpenChargeMapService | undefined;

/** Construct the OCM service. Registered in `createApp()`'s `setup()`. */
export function initOpenChargeMapService(serverConfig: ServerConfig): void {
  _service = new OpenChargeMapService(serverConfig);
}

/** Accessor for the initialized OCM service. */
export function getOpenChargeMapService(): OpenChargeMapService {
  if (!_service) {
    throw new Error(
      'OpenChargeMapService not initialized — call initOpenChargeMapService() in setup()',
    );
  }
  return _service;
}

/** Reset the singleton (test isolation only). */
export function resetOpenChargeMapService(): void {
  _service = undefined;
}
