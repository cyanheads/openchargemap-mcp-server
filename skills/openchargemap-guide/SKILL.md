---
name: openchargemap-guide
description: Assess EV charging options with openchargemap_* tools. Use when recommending a compatible, accessible charger, checking conflicting reliability evidence, or deciding whether a station search covers the requested area.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Scope

Use Open Charge Map to discover registered charging stations and inspect their equipment, access conditions and community check-ins. It cannot guarantee present operation or an unoccupied stall, plan a driving route (it can search along one the caller supplies), or search a global stream of fault reports. Live station calls require the server's configured Open Charge Map API key.

Geocode place names with a service such as `openstreetmap_search_places`. Skip this step for coordinates, a bounding box or a country-wide search.

## Identifiers

- Use `stations[].id` from `openchargemap_find_stations` for `openchargemap_get_station` and `openchargemap_get_station_comments`. Keep the station’s UUID and opaque source references separate. `dataProviderReference` identifies a provider record. An `operatorReference` may identify individual equipment at the site.
- `openchargemap_lookup_reference` returns category-specific IDs. Use `filterParam` for the entries you select. For countries, pass `isoCode` as `countrycode`. Current types have no direct search filter.
- For a search restricted to a source, take `dataProviderId` from a station row and pass it as `dataproviderid`. A single charging network can have records from multiple providers. Provider names can also coincide, so compare IDs before grouping records by source.
- Match connector variants to the vehicle and region. For example, a CCS Type 1 driver needs ID 32. Use `[32, 33]` only if either CCS standard is acceptable. An unknown connector entry cannot establish compatibility.

## Gates

1. **Confirm the applied search scope.** Check the summary and notices. An unrecognized code leaves a spatial search unrestricted and fails a country-only search. Resolve the code before reporting country counts. A box uses its full extent even if you also supply a distance.
2. **Check the intended connection.** If the driver needs 100 kW on a particular plug, use `sameConnection: true`. Otherwise a faster plug at the same site can satisfy the power filter. Check the matching connection’s status, notes and power in `openchargemap_get_station`, plus access restrictions and cost. Missing cost leaves the price unknown. Estimated power may differ from delivery. For a stall minimum, check `chargePointBasis` before counting matches. An estimate sums known connector quantities, which can exceed the number of cars that can charge at once. Unknown capacity stays in the results.
3. **Separate recent evidence from registry claims.** Compare status text, operational flags, verification dates and dated check-ins. A passed `datePlanned` does not establish that a site opened. A station-level operational flag cannot clear an unavailable or partly operational status or a fault on the intended connection. A numeric check-in ID alone leaves the outcome unclear. Neither silence nor the absence of a warning confirms that charging works.
4. **Establish coverage before claiming absence or completeness.** For spatial results, follow `nextOffset`. An empty page can mean an exhausted offset or no qualifying rows in the retrieved pool. If upstream records remain without another offset, report the count as a lower bound. Check how far the pool reaches and narrow the area or filter further. A partial route search may miss stations anywhere along the route. For a country, follow `nextAfterId` even after an empty page. An exhausted search establishes only what OCM records for that scope.
5. **Resolve reference misses before relaxing requirements.** Check spelling, broaden the term or browse the category. Read `source` and `snapshotDate` together. A bundled snapshot may lack a new operator or connector. Keep an unresolved filter explicit instead of silently dropping it or concluding the network does not exist.

## Workflows

### Recommend a nearby charger

Establish the user's location, connector and access requirements. Resolve the needed reference entries, then use `openchargemap_find_stations` for candidates. Inspect the most relevant candidates with `openchargemap_get_station` and compare the intended connections, access notes and cost before choosing.

When choosing which stations to investigate, request `includeCommentSummary` on the search. A null `commentCount` means the history is unknown. A dated comment can lack a check-in outcome, so read `openchargemap_get_station_comments` before drawing a conclusion from that gap. Use the same tool to check a reported failure against the intended connector and later reports. Explain material conflicts or missing evidence alongside the recommendation. If the nearest candidate is unsuitable, evaluate another or continue the search.

### Assess a known station

Use the numeric station ID to get its detail, which also carries site and operator contact details when the user needs to reach someone (never returned for a private residence), then read comments when the question concerns reliability. Comments are newest first, but the returned `reliabilityNote` evaluates the station's whole comment history, not just the displayed page. Distinguish a recent pattern from that historical summary; read further pages when the conclusion requires older evidence. An empty page with comments still on record calls for a lower offset, not a claim that nobody has reported a problem.

### Search along a route

Pass waypoints or a routing service’s geometry in travel order as `route`, with `distance` as the corridor half-width (2–10 km suits a driving corridor). Compare `routeDistance` along the route with `offRouteDistance` from it. Each leg must span less than 180° of longitude. Split routes longer than 500 points into overlapping stretches, then combine by station ID. Use `sameConnection: true` when the vehicle needs both a specific connector and a minimum power. Check shortlisted stops as for a nearby charger.

### Compare or enumerate an area

Keep the scope and filters fixed between calls. Check the applied page cap and notices. Deduplicate by numeric station ID because records can change between calls.

- For a whole country, start with its code alone as the location. Pass `nextAfterId` as `afterId` until the cursor disappears. The cursor tracks the last record examined, which might have failed a local filter. Do not derive it from the last station returned. Count the combined results because `totalCount` and `unknownCapacityCount` cover one page.
- For a radius, box or route, pass `nextOffset` as `offset`. As the search examines more candidates, the count can grow. Never add those counts together. If the final notice reports unread candidates, preserve that limitation in comparisons.

Report provider shares only when the search covers the full scope and every counted station has a known provider. Filtering by provider first can recover records beyond a mixed search’s candidate pool, but a partial count still gives only a lower bound.

Preserve returned attribution when presenting or exporting records. Check each provider’s license terms. The text lists shared terms once per page by provider ID, and each structured row carries its own when supplied.
