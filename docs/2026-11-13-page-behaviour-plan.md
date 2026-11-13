# Acquisition and page behaviour across analytics providers

Date: 13 November 2026.
Status: approved first release implemented and verified locally on 13 November 2026. Engage acquisition/exits/transitions remain gated on verified aggregate API contracts, as scoped.

## Requested scope

Add detailed acquisition, selected-page transitions, time measurements, exits and exit rates to the shared Page Evidence product. Preserve Matomo, GA4, Engage and GSC-only users. Keep CLI and MCP as interfaces over shared services and provider adapters. Goals/events, tracking changes and a CLI-router refactor are outside this proposal.

## Evidence and limits

Source inspection: `src/analytics.ts`, `src/core.ts`, `src/service.ts`, provider fixtures, `docs/analytics-providers.md` and architecture. Existing GA4 evidence is a landing-page/session-acquisition report. Matomo uses a page URL report plus site-level referrer types. Engage already requests `avgTimeOnPage` and `avgEngagedTimeOnPage`; it does not implement acquisition or transitions. These are code observations, not live installation verification.

Official documentation reviewed:

| Capability | Matomo | GA4 through the current Data API connection | Engage |
| --- | --- | --- | --- |
| Detailed acquisition | Referrer/search-engine reports; entry-page visit segments | Session source/medium, campaign and session channel dimensions | Referral domains/paths documented in the product; management API fields and scope remain unverified |
| Selected-page transitions | Dedicated Transitions reporting API | Page-referrer observations can provide limited navigation evidence; not a complete session path API | Internal referrers are collected; an aggregate transition API is unverified |
| Time measurements | Average time on page and source timing totals | Foreground engagement duration; retain that meaning and a stated denominator for any derived average | Total and engaged time documented with client script prerequisites; adapter already requests both averages |
| Exits / exit rate | Reported page exit metrics | No standard exits or exit-rate field found in the current Core Reporting schema; unavailable in this scope | Exit pages documented, but aggregate API fields/formula require verification |

The GA4 limitations above follow inspection of the published schema and method list; they are not proof that no other Google integration could provide the evidence. Google publishes an event-export pageview sequencing example for BigQuery. Adding BigQuery would introduce another connection, permissions, export availability and query costs, so it is excluded from this proposal.

Engage's documentation establishes collection/product reports, not a portable analytics-query schema for new fields. Before implementing acquisition/exits/transitions, verify read-only OpenAPI contracts for the supported Engage 17/18 versions and obtain synthetic or consented scrubbed responses. Do not infer API support from backoffice screenshots, guess metric names, query visitor profiles or read database tables as a shortcut. Collection units must not be assumed to be aggregate API units.

## Implemented shared design

1. Preserve existing `landingEvidence`, response fields, defaults and stored snapshots. Add small optional adapter operations for selected-page acquisition, behaviour and transitions, with shared result types and service orchestration. Keep acquisition and internal navigation separate.
2. Every optional feature has an explicit state: supported evidence, unsupported, not configured, empty/not observed, failed or partial. One optional report failure must not discard successful baseline evidence or break GSC-only workflows. Unsupported metrics remain null/unavailable, never zero.
3. Retain provider metric names, units, scope and rate denominators. Distinguish visits from sessions, landing-page cohorts from all page views, and foreground engagement from elapsed time. Preserve source timezones and current/comparison dates; disclose boundary mismatches.
4. GA4 behaviour needs its own page-scoped query, separate from the current landing-page cohort. Validate dimension/metric combinations before treating them as supported. Any referrer-based navigation output must say how it was collected and what is missing; never calculate exits by subtracting bounded transition rows from page totals.
5. Keep new retrieval explicit and bounded. Cache by configuration identity, operation, URL, both selected periods and applicable filters. Return row caps, grouping, truncation, source timestamps and failures. Matomo Transitions may depend on raw-data retention and can be expensive; do not run it automatically for every candidate page.
6. Shared CLI commands and MCP tools delegate to the same service contracts. Additive commands: `page-acquisition URL`, `page-behaviour URL`, `page-transitions URL`; use existing preset/custom-date inputs, bounded limits and query-safety output. Source URLs/referrers remain untrusted external data.
7. No dependencies, new credentials, integrations, schema migration, deployment forks, provider-switching transport or external writes are proposed. Legacy snapshots lacking optional fields remain valid and explicitly lack that evidence.

## Implementation scope and acceptance

- First: define minimal optional contracts, implement Matomo acquisition/page metrics/transitions, and GA4 acquisition/engagement with honest navigation limits. Engage retains its current time evidence and explicit unavailable states for new unverified capabilities.
- Next: implement Engage additions only after its versioned aggregate API schemas and returned fields are verified. This is an evidence gate, not permission to replace its API or expand scopes.
- Never claim three-provider feature parity. A GA4/Engage limitation must not disable Matomo's richer supported evidence, and Matomo additions must not require unsupported calls from other providers.

Implemented files: `src/page-analytics.ts` (contracts and shared parsing), `src/analytics-page.ts` (provider report mapping), `src/page-analytics-service.ts` (orchestration/cache), existing adapters/service and CLI/MCP registration, provider/service/CLI/MCP tests, README and architecture/provider notes. No enclosing Astro website changes.

Acceptance: current tests and public outputs stay compatible; requested dates/scope reach correct APIs; averages and rates are not summed across acquisition rows; missing and zero remain distinct; optional failures preserve successful evidence; old snapshots and `none` remain supported. Use synthetic GA4/Matomo/Engage/none configurations and explicit unsupported-feature cases, pagination/row caps, normalization, identity isolation, custom dates, provider partial failures and CLI/MCP output safety. Run affected tests, package build and full suite. Source/build tests do not prove live instance compatibility.

## Primary sources

- [Matomo Reporting API](https://developer.matomo.org/guides/reporting-api): referrer methods, selected-page reports and Transitions API.
- [Matomo metric definitions](https://developer.matomo.org/guides/archive-data): page timing and exit metrics.
- [Matomo segmentation](https://developer.matomo.org/api-reference/reporting-api-segmentation): visit cohort filters including entry page.
- [Matomo Transitions](https://matomo.org/faq/reports/transitions-analyze-the-previous-and-following-actions-of-your-visitors-for-each-page/): preceding/following actions, grouping and coverage limits.
- [GA4 Core Reporting schema](https://developers.google.com/analytics/devguides/reporting/data/v1/api-schema): session acquisition, page referrer and engagement fields; no standard exits/exit-rate field found.
- [GA4 Data API methods](https://developers.google.com/analytics/devguides/reporting/data/v1/rest): available reporting surfaces.
- [GA4 compatibility checks](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/checkCompatibility): query combination validation.
- [GA4 BigQuery examples](https://developers.google.com/analytics/bigquery/basic-queries): event-export pageview sequencing; separate integration, excluded here.
- [Engage referral reports](https://docs.umbraco.com/umbraco-engage/marketers-and-editors/analytics/referral-traffic): external referral domains and paths.
- [Engage default measurements](https://docs.umbraco.com/umbraco-engage/marketers-and-editors/analytics/what-is-measured-by-default): internal/external referrer collection and exit-page reporting.
- [Engage client measurements](https://docs.umbraco.com/umbraco-engage/developers/analytics/client-side-events-and-additional-javascript-files/additional-measurements-with-the-analytics-scripts): total/engaged time and script prerequisites.

## Verification and remaining limits

- `npm run build` passed on the existing Node 24 runtime.
- Focused provider/service/CLI/MCP, baseline analytics and digest/cache checks passed: 90 tests in 8 files.
- Full `npm test -- --maxWorkers=2 --testTimeout=20000` passed: 405 tests in 35 files. These runtime options accommodate the checkout's subprocess-heavy tests; repository test configuration was not changed.
- `git diff --check` and local documentation source-path checks passed.
- Synthetic tests verify GA4 compatibility checks and dimension scope; Matomo exact entry URL segment escaping, timing/exits, grouped transitions and independent source failures; Engage native units/unsupported capabilities; GSC-only; missing versus zero; identity/period/limit-scoped caches, expiry/refresh and bounded eviction; default/custom date inputs and CLI/MCP safety. Existing baseline provider, history and snapshot tests still pass.

Authorized Engage CLI exploration used installed `umbraco` 0.4.26 help, `engage analytics metrics`, `dimensions`, query dry-run and credential-redacted auth status/list. Static metadata lists acquisition/referrer dimensions and `entrySessions`; it has no exit metric. A sourceMedium/pageUrl query validated in dry-run only. The configured server failed DNS resolution during auth status, so no aggregate report response was retrieved. CLI metadata alone does not validate fields, units, scope or supported-version responses. No configuration/credential file contents, profiles or visitor records were read; no external writes, tracking changes or report regeneration occurred.

The Matomo transition response groups/count field were checked against the [official Matomo 5.x Transitions implementation](https://github.com/matomo-org/matomo/blob/5.x-dev/plugins/Transitions/API.php). This supports synthetic contract fixtures, not a live compatibility claim.

No dependencies, credentials, storage migrations or architectural deviations. Pre-existing local edits were preserved. The approved first-release implementation is complete. Remaining: live Matomo/GA4 verification and versioned Engage aggregate API verification before enabling Engage acquisition/exits/transitions. Reconnect MCP processes using the updated shared build; separately installed instances require updating. Nothing was pushed, published or deployed.


### GA4 compatibility correction before commit

A user live check reported an unsupported page-behaviour query. Inspection found that the adapter incorrectly rejected any incompatible candidate field in Google's response, including unrelated unrequested fields. The guard now checks only named requested dimensions and metrics. Regression coverage exercises mixed candidate responses for acquisition, behaviour and transitions, and preserves rejection of an incompatible requested metric. Live retesting of the user's connection remains separate from these mocked checks.

The exact staged feature source was verified separately from pre-existing runtime/reconnect edits: 395 tests in 33 files passed, including four GA4 compatibility regressions. Isolated TypeScript build passed with `--preserveSymlinks` for reused dependencies; the normal working-checkout build also passed. The first isolated build without that flag hit a transitive dependency declaration-path portability error caused by the temporary dependency symlink; no application type error was reported. The feature commit excludes earlier runtime/reconnect work. Live GA4 retesting requires reconnecting the updated process.
