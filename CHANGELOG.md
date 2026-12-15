# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.3.0](changelog/0.3.x/0.3.0.md) — 2026-12-14 · ⚠️ Breaking

Page through a country’s charging stations by ID and require a single connection to meet the requested power, plug and level. Remove IDs above 2147483647 before searching.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-12-14

Filter stations by data provider and see the latest community check-in alongside each search result.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-11-19

Route search along a polyline, bounding boxes that search outward from their center, a stable result order, and word-start reference lookups.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-10-26

Station evidence, stable search, and charger guidance.

## [0.1.10](changelog/0.1.x/0.1.10.md) — 2026-10-08

Adopts mcp-ts-core 0.13.14: tool errors carry their request ID, numeric strings and null optionals in find_stations and get_station arguments are repaired instead of rejected, and find_stations names the real openstreetmap_search_places geocoding tool. The Docker image installs dependencies in a build-platform deps stage on Bun 1.4.2.

## [0.1.9](changelog/0.1.x/0.1.9.md) — 2026-09-20 · ⚠️ Breaking · 🛡️ Security

Adopts mcp-ts-core 0.13.6: argument rejections return InvalidParams with a recovery hint, sessionMode is declared in src/, and the skill tree moves to framework-skills/ so installing the plugin no longer leaks development skills. Carries the SSRF, ReDoS, and rate-limit-key security fixes; raises the Bun floor to >=1.4.0.

## [0.1.8](changelog/0.1.x/0.1.8.md) — 2026-08-25 · ⚠️ Breaking

Tool inputs are now strict at the root, the station resource declares an output schema and cache lifetime, and the Docker build cross-compiles cleanly on Bun 1.4

## [0.1.7](changelog/0.1.x/0.1.7.md) — 2026-08-06

Offset pagination on capped list outputs, fixed find_stations cap accounting, and reference-data source disclosure

## [0.1.6](changelog/0.1.x/0.1.6.md) — 2026-08-06

Error-path accuracy fixes, stricter input validation, and malformed-response handling

## [0.1.5](changelog/0.1.x/0.1.5.md) — 2026-08-06

Registry-status honesty and check-in outcomes in the station renderers; mcp-ts-core ^0.11.1; broadened test coverage

## [0.1.4](changelog/0.1.x/0.1.4.md) — 2026-07-04 · 🛡️ Security

Local minchargepoints enforcement and zero-coordinate filtering in find_stations; tightened tool/resource descriptions; dependency bump clears a moderate js-yaml DoS advisory

## [0.1.3](changelog/0.1.x/0.1.3.md) — 2026-06-20

mcp-ts-core ^0.10.6 → ^0.10.9 maintenance — fresh-scaffold devcheck guards, new check-dependency-specifiers step, plugin-manifest packaging checks, synced framework skills

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-06-15

Add public hosted endpoint at openchargemap.caseyjhand.com/mcp

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-06-14

Action-first package, manifest, and plugin descriptions — lead with what the server does.

## [0.1.0](changelog/0.1.x/0.1.0.md) — 2026-06-13

Initial release — global Open Charge Map EV charging: find stations, get detail, resolve reference IDs, and read community reliability check-ins.
