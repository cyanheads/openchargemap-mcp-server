<div align="center">
  <h1>@cyanheads/openchargemap-mcp-server</h1>
  <p><b>Find EV charging stations worldwide by location and connector from the global Open Charge Map registry — full station detail, reference-ID resolution, and community reliability check-ins via MCP. STDIO or Streamable HTTP.</b>
  <div>4 Tools • 2 Resources</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.3.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/openchargemap-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/openchargemap-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/openchargemap-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.0.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/openchargemap-mcp-server/releases/latest/download/openchargemap-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22openchargemap-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fopenchargemap-mcp-server%22%5D%2C%22env%22%3A%7B%22OPENCHARGEMAP_API_KEY%22%3A%22your-api-key%22%7D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://openchargemap.caseyjhand.com/mcp](https://openchargemap.caseyjhand.com/mcp)

</div>

---

## Overview

EV charging stations worldwide from Open Charge Map. Search by location, connector, and network, pull full station detail, and read community check-ins on whether a charger actually works.

### Tools

| Tool | Description |
|:---|:---|
| `openchargemap_find_stations` | Search near a point, inside a box, along a route or across a country. Filter by connector, power, network, data provider, usage, status and charge points. Optionally include a comment summary for each station. |
| `openchargemap_get_station` | Full record for one station by numeric OCM ID — every connection, operator, access rules, charge points, cost, contact details, media, and a computed reliability note. |
| `openchargemap_lookup_reference` | Resolve names to connector, operator, usage, status and level IDs or country codes from an in-memory snapshot. |
| `openchargemap_get_station_comments` | Community check-ins for one station alongside the registry status and last-verified date, so registry-vs-reality mismatch is visible. |

### Resources

| Resource | Description |
|:---|:---|
| `openchargemap://station/{id}` | Full station record (with community comments) by numeric OCM ID — the URI-addressable twin of `openchargemap_get_station`. |
| `skill://openchargemap-guide/SKILL.md` | Guide to recommending compatible, accessible chargers, assessing reliability evidence, and checking search coverage. Also ships with plugin, npm, Docker, and MCPB installs. |

Use `openchargemap_find_stations` to discover station IDs. The station resource serves one record at a time. Reference data is available through `openchargemap_lookup_reference`.

## Capability reference

### `openchargemap_find_stations` <sub>tool</sub>

Choose a search area. For a radius or route, `distance` defaults to 25 and cannot exceed 500. Use `distanceUnit` to select `KM` (default) or `Miles`.

| Area | Input and ordering | Continuation |
|:---|:---|:---|
| Radius | `latitude` and `longitude`. Nearest first by unrounded distance. | Pass `nextOffset` as `offset`. |
| Box | `boundingbox`. Nearest to the center first. A box with `sw_lng` greater than `ne_lng` crosses ±180°. An explicit `distance` is ignored with a notice. | Pass `nextOffset` as `offset`. |
| Route | `route` takes 2–500 `{latitude, longitude}` points in travel order. Each leg spans less than 180° of longitude. `distance` sets the corridor half-width. Rows show `routeDistance` along the route and `offRouteDistance` from it. | Pass `nextOffset` as `offset`. |
| Country | A recognized `countrycode` alone, e.g. `DE`. Ascending OCM station ID, without distance. | Pass `nextAfterId` as `afterId` even on an empty page. Keep `offset` at zero. |

`maxresults` sets the page size (default 25, maximum 800). Keep the area and filters fixed between pages.

- **Spatial searches** start with 500 candidates and can expand to 2,000 or 5,000. `totalCount` counts matches in the retrieved pool and can grow as you page. Follow `nextOffset` while present. If `truncated` remains true without a continuation, read the coverage notice before reporting a count. Narrow the area or add filters to look beyond the pool.
- **Country searches** examine up to one page of records before local filtering. `totalCount` counts returned rows on this page only. The cursor advances past the last examined ID, so a short or empty page can still have a successor. A notice reports records dropped for placeholder coordinates.

Resolve `connectiontypeid`, `operatorid`, `usagetypeid`, `levelid` and `statustypeid` with `openchargemap_lookup_reference`. Each accepts one ID or an array of alternatives. Select only the variants you want, e.g. `[32, 33]` for either CCS standard. For `dataproviderid`, use `dataProviderId` from a station record. OCM applies this filter (one positive ID or up to ten alternatives) independently of the operator before limiting results.

- By default, different connections at a station can satisfy the connector, `minpowerkw` and level filters. Set `sameConnection: true` to require one connection to meet all supplied criteria. The result still lists every connection at that station.
- With `minchargepoints`, each row includes `chargePointBasis`. A `reported` point count takes precedence over an `estimated` sum of known connector quantities. Stations with neither stay in the results as `unknown`. `unknownCapacityCount` covers the same set as `totalCount`.
- Station rows include `usageTypeId`, `usageCost`, `address.line2`, `dataProviderId`, `dataProviderReference`, `operatorReference` and `datePlanned` when supplied. A planned commissioning date can pass before a site opens. Text lists shared provider license terms once per page, keyed by provider ID.
- Set `includeCommentSummary: true` for a fresh lookup of the page’s station IDs. Results can differ from detail or comments cached for up to ten minutes. `commentCount` includes check-ins without text. Zero means no comments on record. A null count and a notice mean the summary was unavailable, including when the ID list exceeds the request length limit. `latestCommentDate` and `latestCheckinStatus` refer to the same, most recent dated comment. An undated history has neither value, and a missing outcome stays null even if an older check-in has one.

A spatial search can also specify an ISO 3166-1 alpha-2 `countrycode`. An unrecognized code leaves the spatial search unrestricted with a notice. As the sole location it fails with `invalid_location`. That error also covers missing or conflicting locations, a partial center, an incompatible cursor or offset, a route leg spanning at least 180° of longitude, a corridor crossing a pole or ±180°, and an encoded search request over 8,177 bytes. No matches returns an empty list with recovery guidance. Other errors include `auth_failed` and `upstream_unavailable`.

---

### `openchargemap_get_station` <sub>tool</sub>

- Full record for one station by numeric OCM `id` — every connection, operator/network, usage and access rules, charge-point count, usage cost, site and operator contact details (phone, web page, website, fault-report email; never returned for a private residence), data provider with its license terms, media, `dateCreated`, and `dateLastVerified`; `includeComments` adds every check-in inline, unpaged (use `openchargemap_get_station_comments` for a heavily-commented station)
- `reliabilityNote` is plain prose computed from observable facts (verification age, registry status, operational flag, fault-vs-positive check-ins), omitted when there is nothing to flag; fails with `not_found`, `auth_failed`, or `upstream_unavailable`

---

### `openchargemap_lookup_reference` <sub>tool</sub>

- Choose a `category` (`connectiontypes`, `operators`, `usagetypes`, `statustypes`, `currenttypes`, `levels`, `countries`). A case-insensitive `query` can name a title, code or alias (`"CCS"`, `"Tesla Supercharger"`, `"FR"`, `"UK"`, `"DC fast"`). Words match at word starts. In multiword queries a numeric word must match a complete number, so `BS 136` misses `BS1363`. A single number can match a prefix, e.g. `177` for J1772.
- Omit `query` to browse (`limit` defaults to 25, maximum 2,000). Pass `nextOffset` as `offset`. A miss returns an empty list with spelling or browse guidance.
- Use `filterParam` to place selected IDs in a station search. Countries supply `isoCode` for `countrycode`. Current types have no direct search filter. Read `source` (`live` or `bundled`) and `snapshotDate` to check the age of the reference data.

---

### `openchargemap_get_station_comments` <sub>tool</sub>

- Check-ins for one station by numeric OCM `id`, newest first, with rating, date and recorded outcome when available. A check-in can have only a numeric `checkinStatusId`. Page with `maxresults` (default 25, maximum 1,000) and `offset`/`nextOffset`. `totalComments` counts the whole history, and `reliabilityNote` uses all visits even on a partial page.
- Returns the registry status, `isOperational`, and `dateLastVerified` beside the comments; an empty `comments: []` is not an error (no reports is not evidence the charger works); fails with `not_found`, `auth_failed`, or `upstream_unavailable`

---

### `openchargemap://station/{id}` <sub>resource</sub>

- Full record for one station by numeric OCM ID, community comments always included — the URI-addressable twin of `openchargemap_get_station`, cached for 600 seconds, and not listable
- The ID accepts digits through `2147483647`, including leading zeros. An unresolved station returns `not_found`. Authentication failures (`auth_failed`) and upstream errors (`upstream_unavailable`) include recovery hints.

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Open Charge Map-specific:

- Type-safe client for the OCM v3 POI API with retry and session-scoped result caching
- Reference data (connectors, operators, usage/status types, countries) bundled as an offline snapshot — name→ID resolution needs no live `/referencedata` call, with an optional startup refresh to prevent drift
- Curated aliases for connectors (`CCS`, `NACS`/`Tesla`/`Supercharger`, `J1772`, `Type 2`, `CHAdeMO`), countries (`UK`, `USA`, `Holland`), and charge levels (`DC fast`) so the names agents actually use resolve to the right IDs; matching is word-start and Unicode-aware, so `US` never lands inside `Australia`
- Geocoding intentionally delegated — the server is coordinate-native and composes with any geocoding MCP server (e.g. the `openstreetmap` server's `openstreetmap_search_places`) rather than rebuilding place-name lookup
- Use the numeric OCM `stations[].id` from `openchargemap_find_stations` for detail and comments. Either tool also accepts `stationid` or `ocmid` alone. Multiple identifier keys fail with `invalid_arguments`. Station and filter IDs are bounded at 2,147,483,647. An out-of-range member invalidates the entire filter. UUID lookup is unsupported. An unrelated or conflicting station response fails with `upstream_unavailable` and stays out of the cache.
- For records marked `IsPrivateIndividual`, the server withholds structured contact fields and replaces detected phone numbers, email addresses and messaging links with `[contact withheld]` in access notes, usage costs and general comments. This applies to search, detail and the station resource.

Agent-friendly output:

- Reliability surfaced as first-class signal — `status`, `statusTypeId`, `isOperational`, and `dateLastVerified` on every station, plus a plain-prose `reliabilityNote` derived only from observable facts (no fabricated confidence score)
- Honest sparsity — heavily-omitted upstream fields are optional with "absence means unknown, not zero/false" descriptions; the server never invents data OCM didn't return
- Attribution to Open Charge Map contributors and station data providers on every response; provider license terms and open-data flags when supplied, on every structured row and listed once per search page keyed by provider ID in the text output

## Getting started

### Public Hosted Instance

A public instance is available at `https://openchargemap.caseyjhand.com/mcp` — no installation required. Point any MCP client at it via Streamable HTTP, with this client config:

```json
{
  "mcpServers": {
    "openchargemap-mcp-server": {
      "type": "streamable-http",
      "url": "https://openchargemap.caseyjhand.com/mcp"
    }
  }
}
```

### Self-Hosted / Local

Add the following to your MCP client configuration file. An Open Charge Map API key is required — see [Prerequisites](#prerequisites).

```json
{
  "mcpServers": {
    "openchargemap-mcp-server": {
      "type": "stdio",
      "command": "bunx",
      "args": ["@cyanheads/openchargemap-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "OPENCHARGEMAP_API_KEY": "your-api-key"
      }
    }
  }
}
```

Or with npx (no Bun required):

```json
{
  "mcpServers": {
    "openchargemap-mcp-server": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@cyanheads/openchargemap-mcp-server@latest"],
      "env": {
        "MCP_TRANSPORT_TYPE": "stdio",
        "MCP_LOG_LEVEL": "info",
        "OPENCHARGEMAP_API_KEY": "your-api-key"
      }
    }
  }
}
```

Or with Docker:

```json
{
  "mcpServers": {
    "openchargemap-mcp-server": {
      "type": "stdio",
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-e", "MCP_TRANSPORT_TYPE=stdio",
        "-e", "OPENCHARGEMAP_API_KEY=your-api-key",
        "ghcr.io/cyanheads/openchargemap-mcp-server:latest"
      ]
    }
  }
}
```

For Streamable HTTP, set the transport and start the server:

```sh
MCP_TRANSPORT_TYPE=http MCP_HTTP_PORT=3010 OPENCHARGEMAP_API_KEY=... bun run start:http
# Server listens at http://localhost:3010/mcp
```

### Prerequisites

- [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).
- An Open Charge Map API key — free instant signup: register an application at [openchargemap.org](https://openchargemap.org/site/profile/applications). Sent as the `X-API-Key` header on every request; the server fails fast at startup if it's unset.

### Installation

1. **Clone the repository:**

```sh
git clone https://github.com/cyanheads/openchargemap-mcp-server.git
```

2. **Navigate into the directory:**

```sh
cd openchargemap-mcp-server
```

3. **Install dependencies:**

```sh
bun install
```

4. **Configure environment:**

```sh
cp .env.example .env
# edit .env and set OPENCHARGEMAP_API_KEY
```

## Configuration

All configuration is validated at startup via Zod schemas in `src/config/server-config.ts`. Key environment variables:

| Variable | Description | Default |
|:---|:---|:---|
| `OPENCHARGEMAP_API_KEY` | **Required.** Open Charge Map API key, sent as the `X-API-Key` header. Free signup at [openchargemap.org](https://openchargemap.org/site/profile/applications). | — |
| `OPENCHARGEMAP_BASE_URL` | OCM API base URL. Override for a private mirror or testing. | `https://api.openchargemap.io/v3` |
| `OPENCHARGEMAP_REFERENCE_REFRESH` | At startup, load all seven categories from `/referencedata` only if the full response validates. Keep the bundled snapshot and its date on failure. With refresh off, reference lookups use only the bundle. | `false` |
| `OPENCHARGEMAP_CLAMP_LIMITS` | Clamp oversized positive integer page sizes to 800 stations, 1,000 comments or 2,000 reference entries, with a notice, log and `openchargemap.pagination.clamps` counter. `false` restores rejection. Zero, negative and fractional sizes always reject. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | Port for the HTTP server. | `3010` |
| `MCP_AUTH_MODE` | Auth mode: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (RFC 5424). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<project-root>/logs` |
| `LOG_TOOL_FAILURE_PAYLOADS` | Log each failed tool call's arguments and result, redacted by key name and capped at `LOG_TOOL_FAILURE_PAYLOAD_MAX_BYTES` (default `16384`). A secret inside a free-form value is not redacted. | `false` |
| `STORAGE_PROVIDER_TYPE` | Storage backend. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry instrumentation](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry) (spans, metrics, completion logs). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of optional overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

- **Build and run:**

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:stdio
  # or
  bun run start:http
  ```

- **Run checks and tests:**

  ```sh
  bun run devcheck   # Lint, format, typecheck, security, changelog sync
  bun run test       # Vitest test suite
  bun run lint:mcp   # Validate MCP definitions against spec
  ```

To update the bundled reference data, set `OPENCHARGEMAP_API_KEY` and run `bun run reference:refresh` from the repository root. Review the diff in `src/data/ocm-reference-data.ts`. The command checks all seven categories before writing and stops for review if an ID or a populated field would disappear. `OPENCHARGEMAP_REFERENCE_REFRESH` affects only the running server.

### Docker

```sh
docker build -t openchargemap-mcp-server .
docker run --rm -e OPENCHARGEMAP_API_KEY=your-key -p 3010:3010 openchargemap-mcp-server
```

The Dockerfile defaults to HTTP transport, stateless session mode, and logs to `/var/log/openchargemap-mcp-server`. OpenTelemetry peer dependencies are installed by default — build with `--build-arg OTEL_ENABLED=false` to omit them.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point — registers tools/resources and inits services. |
| `src/config` | Server-specific environment variable parsing and validation with Zod. |
| `src/data` | Bundled Open Charge Map reference snapshot (`ocm-reference-data.ts`) — the offline source for ID resolution. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`) plus the shared station schema and renderers. |
| `src/mcp-server/resources` | Resource definitions (`*.resource.ts`). |
| `src/services/openchargemap` | OCM POI API client, response normalization, bounding-box and route geometry, attribution, and the reliability-note helper. |
| `src/services/reference-data` | Reference-data service — snapshot loading, lookup indices, curated aliases, optional live refresh. |
| `tests/` | Unit and integration tests mirroring `src/`. |

## Development guide

See [`AGENTS.md`](./AGENTS.md) (and [`CLAUDE.md`](./CLAUDE.md)) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for request-scoped logging, `ctx.state` for tenant-scoped storage
- Register new tools and resources in the `createApp()` arrays
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Attribution and data license

Charging-station, connector, and operator data is sourced from **[Open Charge Map](https://openchargemap.org)**, the community-maintained global registry of EV charging locations. License terms vary by data provider. Station records expose `dataProviderId`, `dataProviderLicense`, and `isOpenDataLicensed` when supplied; an unspecified license is unknown.

> Station data © Open Charge Map contributors and the providers named on each station (openchargemap.org). License terms vary by provider.

Every tool response carries this `attribution` string, and the server restates it in its session-level `instructions`. Preserve attribution to Open Charge Map, its contributors, and each station's provider, and consult that provider's license terms before reuse. This server's own code is Apache-2.0 (below).

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

Apache-2.0 — see [LICENSE](LICENSE) for details. Open Charge Map data carries its own license; see [Attribution and data license](#attribution-and-data-license).
