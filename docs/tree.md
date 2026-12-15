# openchargemap-mcp-server - Directory Structure

Generated on: 2026-12-15 06:23:49

```text
openchargemap-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── prune-musl-packages.ts
│   ├── refresh-reference.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── openchargemap-guide/
│       └── SKILL.md
├── src/
│   ├── config/
│   │   └── server-config.ts
│   ├── data/
│   │   └── ocm-reference-data.ts
│   ├── mcp-server/
│   │   ├── prompts/
│   │   │   └── definitions/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       └── station.resource.ts
│   │   ├── tools/
│   │   │   └── definitions/
│   │   │       ├── _page-limit.ts
│   │   │       ├── _station-schema.ts
│   │   │       ├── find-stations.tool.ts
│   │   │       ├── get-station-comments.tool.ts
│   │   │       ├── get-station.tool.ts
│   │   │       └── lookup-reference.tool.ts
│   │   └── station-errors.ts
│   ├── services/
│   │   ├── openchargemap/
│   │   │   ├── attribution.ts
│   │   │   ├── comment-summary.ts
│   │   │   ├── mask-private-contacts.ts
│   │   │   ├── openchargemap-service.ts
│   │   │   ├── route-geometry.ts
│   │   │   ├── search-filters.ts
│   │   │   ├── search-geometry.ts
│   │   │   └── types.ts
│   │   └── reference-data/
│   │       ├── parse-reference-data.ts
│   │       ├── reference-data-service.ts
│   │       └── types.ts
│   └── index.ts
├── tests/
│   ├── fixtures/
│   │   ├── ocm-corridor.ts
│   │   └── ocm.ts
│   ├── fuzz/
│   │   └── openchargemap-response.fuzz.test.ts
│   ├── integration/
│   │   ├── private-contacts.test.ts
│   │   ├── station-read.test.ts
│   │   ├── tool-boundary.test.ts
│   │   └── tool-contract.test.ts
│   ├── prompts/
│   ├── resources/
│   │   └── station.resource.test.ts
│   ├── scripts/
│   │   └── refresh-reference.test.ts
│   ├── services/
│   │   ├── attribution.test.ts
│   │   ├── mask-private-contacts.test.ts
│   │   ├── openchargemap-service.test.ts
│   │   ├── reference-data-service.test.ts
│   │   ├── route-geometry.test.ts
│   │   ├── search-geometry.test.ts
│   │   └── search-page.test.ts
│   ├── smoke/
│   │   └── definitions.smoke.test.ts
│   └── tools/
│       ├── find-stations.tool.test.ts
│       ├── get-station-comments.tool.test.ts
│       ├── get-station.tool.test.ts
│       ├── lookup-reference.tool.test.ts
│       ├── station-fidelity.test.ts
│       └── station-schema.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
