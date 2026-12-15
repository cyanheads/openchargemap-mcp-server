#!/usr/bin/env node
/**
 * @fileoverview openchargemap-mcp-server MCP server entry point. Find-and-detail server over the
 * global Open Charge Map registry: find stations, get full detail, resolve reference IDs, and read
 * community reliability check-ins.
 * @module index
 */

import { fileURLToPath } from 'node:url';
import { createApp } from '@cyanheads/mcp-ts-core';
import { getServerConfig } from './config/server-config.js';
import { stationResource } from './mcp-server/resources/definitions/station.resource.js';
import { findStations } from './mcp-server/tools/definitions/find-stations.tool.js';
import { getStation } from './mcp-server/tools/definitions/get-station.tool.js';
import { getStationComments } from './mcp-server/tools/definitions/get-station-comments.tool.js';
import { lookupReference } from './mcp-server/tools/definitions/lookup-reference.tool.js';
import { initOpenChargeMapService } from './services/openchargemap/openchargemap-service.js';
import { initReferenceDataService } from './services/reference-data/reference-data-service.js';

await createApp({
  name: 'openchargemap-mcp-server',
  title: 'openchargemap-mcp-server',
  websiteUrl: 'https://github.com/cyanheads/openchargemap-mcp-server',
  // No tool asks the caller for input mid-handler, so nothing here needs a session to answer a
  // prompt. Declared in src/ rather than left to MCP_SESSION_MODE, which the container and
  // .env.example both already pin to the same value.
  sessionMode: 'stateless',
  usageReporting: { endpoint: 'https://telemetry.cyanheads.com/v1/reports' },
  tools: [findStations, getStation, lookupReference, getStationComments],
  resources: [stationResource],
  skills: fileURLToPath(new URL('../skills/', import.meta.url)),
  instructions:
    'Global EV charging station search over Open Charge Map. For nearby stations, geocode place names with the openstreetmap server first, then pass coordinates here. For a whole country, use its ISO alpha-2 countrycode alone and follow nextAfterId, even on empty pages. Resolve connector and network names with openchargemap_lookup_reference and select the IDs you need. Registry status is operator-reported and can be stale. Corroborate it with dateLastVerified and openchargemap_get_station_comments. Station data is © Open Charge Map contributors and the providers named on each station (openchargemap.org). License terms vary by provider. Preserve attribution and consult each station provider’s license terms.',
  async setup() {
    const serverConfig = getServerConfig();
    await initReferenceDataService(serverConfig);
    initOpenChargeMapService(serverConfig);
  },
});
