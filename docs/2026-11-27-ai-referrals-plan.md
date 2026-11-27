# AI referral reporting

## Implemented scope

Add a bounded read-only AI referral report to the shared CLI and MCP service. The Matomo adapter owns API calls, visit attribution and provider limitations. The service owns date selection, overlapping local measurement annotations and output bounds. Matomo profiles need no new credentials or state migration. GA4, Engage and GSC-only profiles retain their existing readiness behavior and the new command reports its availability explicitly.

## Probe findings and design

- Matomo Cloud exposes `Referrers.getAIAssistants` for site and native calendar-week rows and `Referrers.getReferrerType` for the corresponding channel totals. Reconcile against the channel before applying the display limit. The API supplied bounce counts and visits for the rate; a missing conversion field remains unavailable.
- The dedicated `Referrers.getEntryPageUrlsForAIAssistant` archive returns aggregate AI-cohort entry URLs without an ad hoc segment. Prefer that report. A channel-wide AI segment on the entry-page report also returned data. Exact entry-URL acquisition segments still returned empty with both client-generated and Matomo-generated segment expressions on a known landing page. The probes do not establish the server-side cause. Keep the existing selected-page availability explanation. The dedicated assistant report reconciled unsegmented. Adding an ad hoc AI-only segment dropped one visit in a probed week, so use the unsegmented report and disclose Matomo’s historical fallback when totals cannot be reconciled.
- Use the Websites and Search Engines source archives and, when exposed, the campaign-source archive for configured exact assistant aliases. Treat empty or missing report coverage explicitly. Direct entries supply no attributable source in these reports. Keep this evidence outside the official channel and avoid summing the different source reports.
- Use fixed limits on source rows and weekly buckets. Return native Monday–Sunday weeks wholly contained in the requested weekly range. Label and suppress unsafe third-party text and retain evidence of omissions.
- Read site timezone through the reporting API and dates through the existing date-selection rules. Read external-event annotations with a local read-only SQLite connection. Keep all live acceptance results outside this public repository.

## Acceptance and verification

Verify site totals and weekly sums against Cloud, previously missing landing-page evidence, Matomo support in setup and readiness, annotation overlap, disjoint outside-channel output, missing metrics, and bounded serialized output. Use synthetic API-shape fixtures and full package tests/build. GA4 has a native AI Assistant channel, so any future GA4 work should use its own session-scoped report rather than port Matomo metrics or use the existing source-name heuristic.
