/**
 * @fileoverview Local equipment and capacity predicates shared by spatial and country searches.
 * @module services/openchargemap/search-filters
 */

import type { NormalizedStation, SearchPoiParams } from './types.js';

function accepts(filter: number | number[] | undefined, id: number | undefined): boolean {
  if (filter === undefined) return true;
  return id !== undefined && (Array.isArray(filter) ? filter.includes(id) : filter === id);
}

/**
 * Apply the predicates OCM cannot express and attach the evidence used for minchargepoints.
 * The station is freshly normalized and has not yet entered the result cache.
 */
export function matchesEquipment(station: NormalizedStation, filters: SearchPoiParams): boolean {
  const { connectiontypeid, levelid, minpowerkw, minchargepoints, sameConnection } = filters;
  if (
    sameConnection &&
    (connectiontypeid !== undefined || levelid !== undefined || minpowerkw !== undefined) &&
    !station.connections.some(
      (c) =>
        accepts(connectiontypeid, c.connectionTypeId) &&
        accepts(levelid, c.levelId) &&
        (minpowerkw === undefined || (c.powerKW != null && c.powerKW >= minpowerkw)),
    )
  ) {
    return false;
  }
  if (minchargepoints === undefined) return true;
  if (station.numberOfPoints !== undefined) {
    station.chargePointBasis = 'reported';
    return station.numberOfPoints >= minchargepoints;
  }
  let estimate: number | undefined;
  for (const { quantity } of station.connections) {
    if (quantity != null) estimate = (estimate ?? 0) + quantity;
  }
  station.chargePointBasis = estimate === undefined ? 'unknown' : 'estimated';
  return estimate === undefined || estimate >= minchargepoints;
}
