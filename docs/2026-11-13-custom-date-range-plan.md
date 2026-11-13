# Custom date ranges

Status: implemented and verified locally (13 November 2026); approved by the user before implementation.

Scope: preserve 7/30/60/90-day defaults; add inclusive `dateRange: {start,end}` and optional `comparisonRange: {start,end}` to date-selectable MCP tools, with CLI `--start`, `--end`, `--compare-start`, `--compare-end`. Default comparison is the immediately preceding equal-length period. Reject ambiguous preset/custom combinations, malformed/reversed dates and future dates. Disclose reporting lag, historical source availability, overlaps and unequal durations; unequal totals are not normalized.

Placement: shared date resolution and schemas; service orchestration, CLI/MCP, tests and README. Existing adapters already accept periods; no instance forks, dependencies, integrations or migrations. GA4, Matomo, Engage and GSC-only consume identical resolved dates with existing provider limitations.

Cache/history: preserve preset IDs and checkpoints; custom snapshot IDs and digest checkpoints include both periods. Custom history selects exact period pairs. Existing history/action review and lifecycle preset behavior remains compatible; lifecycle intentionally remains a multi-preset summary, action reviews remain stored equal-window observations.

Acceptance: exact dates reach affected providers/query enrichment; defaults unchanged; custom comparisons cannot collide; warnings remain visible; unsafe or ambiguous inputs fail before provider calls. Measurement readiness also accepts dates. No live requests or deployment authorized.

Verification: date unit tests, mocked provider/service/cache/history tests across provider selections, CLI/MCP contract tests, package build and full test suite.

Verification results: Node v24.13.1; package `npm run build` passed. All 373 tests in 32 files passed with `npm test -- --maxWorkers=2 --testTimeout=20000`. Default parallelism initially caused seven timeout failures; two-worker execution with the default five-second timeout left two CLI subprocess timeout failures. The final run used a 20-second test timeout and made no changes to repository test-timeout configuration. `git diff --check` passed.

Coverage includes inclusive/leap/single-day boundaries, invalid/future/conflicting inputs, explicit and default comparisons, snapshot/query/segment forwarding, opportunity enrichment and text warnings, cache/checkpoint isolation, exact-pair history, readiness warnings, CLI/MCP forwarding, and mocked GA4/Matomo/Engage/none selections. Existing tests cover adapter behavior, partial failures and preset compatibility. No live provider calls, running-instance compatibility checks, external publishing or deployment were performed.

No dependencies, configuration changes, migrations or architectural deviations. Pre-existing runtime/reconnect work and other local edits were preserved. Existing MCP processes must be reconnected to load the new build and schemas; separately installed instances require the updated shared build. Remaining implementation work: none.
