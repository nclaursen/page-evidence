# Page Evidence

Previously called Site Signal.

**A local-first Google Search Console + GA4, Matomo, or Umbraco Engage content-opportunity CLI and stdio MCP server.**

Page Evidence helps answer a deliberately narrow question: *which pages are worth investigating next, what changed, and what can the data not prove?* It saves reports and snapshots locally, uses no model API, and never changes a website or analytics property.

## What it does

- Fetches finalized GSC page performance for two equivalent 30-day periods.
- Shows bounded, side-by-side GSC query examples for a selected page and highlights observed movement.
- Fetches provider-specific page evidence separately from GA4, Matomo, or Umbraco Engage. Acquisition evidence is available where the provider exposes it.
- Normalizes URLs before comparing sources; retains the underlying source scope.
- Labels every report and recommended investigation as `ready`, `incomplete_coverage`, `too_fresh`, or `insufficient_evidence`, with the reason shown alongside it.
- Supports 7-, 30-, 60-, and 90-day comparisons, labels pages without a meaningful baseline as `maturing`, and offers bounded country, device, and search-appearance diagnostics.
- Returns optional, bounded local source context for a selected page or question when a repository path is configured; a chat client can then assess answer coverage and propose changes.
- Returns a chat-first page brief and keeps a local, explicit action/review log.
- Returns comparable locally stored page history and before/after review evidence for recorded changes without claiming causality.
- Shows how much of each page total is represented by the bounded query examples.
- Exposes raw context, segments, lifecycle evidence, query entry/exit, measurement readiness, and opt-in repository/link context over MCP.
- Creates a deterministic local Markdown + JSON report of review-gated changes.
- Exposes local status, opportunity discovery, and report generation over stdio MCP.

## What it does **not** do

- Publish content, change tags/events, or send data to a third party.
- Claim GSC clicks equal analytics visits/sessions, or attribute a query to a visit, session, or conversion.
- Reconstruct complete GSC query coverage from top rows.
- Call an LLM, crawl competitors, or sell an “AI visibility score.”

## Install

Requires Node.js 22 or later. For a source checkout, use an up-to-date Node.js 22 or 24 LTS release to match CI.

Clone the repository and run it locally:

```sh
git clone https://github.com/nclaursen/page-evidence.git
cd page-evidence
npm install
cp .env.example .env
npm run build
npm link
```

After the first npm release, `npm install -g page-evidence` will also be supported.

## Configure Google access

1. In a Google Cloud project, enable **Google Search Console API**. Also enable **Google Analytics Data API** when using GA4.
2. Configure the OAuth consent screen; if it is External and in testing, add yourself as a test user.
3. Create an OAuth client of type **Desktop app**.
4. Put its values and one analytics-provider configuration in a local `.env`:

```env
PAGE_EVIDENCE_PROFILE=example
SITE_DOMAIN=example.com
GSC_PROPERTY=sc-domain:example.com
ANALYTICS_PROVIDER=ga4
GA4_PROPERTY_ID=123456789
GOOGLE_OAUTH_CLIENT_ID=1234567890-example.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=replace-me
PAGE_EVIDENCE_DATA_DIR=/absolute/path/to/private/page-evidence-data/example
```

`GA4_PROPERTY_ID` is the numeric reporting property ID, **not** a `G-...` Measurement ID. For Matomo, use `ANALYTICS_PROVIDER=matomo` plus `MATOMO_URL`, `MATOMO_SITE_ID`, and a read-only `MATOMO_TOKEN_AUTH`; see [.env.example](.env.example). For Umbraco Engage 17 or 18, use `ANALYTICS_PROVIDER=engage` plus `UMBRACO_BASE_URL`, `UMBRACO_CLIENT_ID`, and `UMBRACO_CLIENT_SECRET` for a dedicated API user. Tokens, cache, SQLite database, and reports default to `~/.site-signal`, outside your repository.

The Engage connector calls the Umbraco Management API directly. It authenticates through `/umbraco/management/api/v1/security/back-office/token`, checks `/umbraco/engage/management/api/v1/package`, and reads `/umbraco/engage/management/api/v1/analytics/query`. The API user needs Engage section access and the minimum analytics read permission. `page-evidence doctor` checks authentication, permissions, the enabled Engage package, and the supported major version before sync.

Engage evidence includes page views, page sessions, page visitors, bounce rate, average time on page, average engaged time on page, and configured goal completions when those columns are returned. A missing column is reported as unavailable, not zero. This integration intentionally excludes acquisition-source evidence, visitor profiles, heatmaps and scroll maps, write operations, and reporting regeneration.

```sh
page-evidence auth
page-evidence doctor
page-evidence sync
page-evidence report
page-evidence brief https://example.com/page/ --90
page-evidence history https://example.com/page/ --days=30 --limit=6
page-evidence questions --days=90 --limit=30
page-evidence investigate https://example.com/page/ --days=60
page-evidence question-context https://example.com/page/ --question="How do I solve this?" --days=90
page-evidence segments https://example.com/page/ device
page-evidence actions list
page-evidence actions review ACTION_ID
```

For optional local repository and outcome evidence, add these only to your private env file:

```env
PAGE_EVIDENCE_REPOSITORY_PATH=/absolute/path/to/site-repository
PAGE_EVIDENCE_SITEMAP_URL=https://example.com/sitemap.xml
GA4_OUTCOME_EVENT_NAMES=generate_lead,form_submit
```

Repository and sitemap context remain opt-in. GA4 outcome events are returned as selected-period, property-level event counts; they are never attributed to individual Search Console queries.

The OAuth flow requests `webmasters.readonly` and, only for GA4, `analytics.readonly`. GSC dates use Pacific time; GA4 uses the property timezone. Engage requests use explicit UTC date boundaries, while the reporting timezone and processing delay remain properties of the configured Engage installation. Verify provider behaviour with `page-evidence doctor` and a fixed-range sync before relying on comparisons.

## Profiles and MCP

One running Page Evidence MCP server represents one site profile and one analytics provider. To use GA4, Matomo, or Engage for different sites, run the same built executable as separate named MCP entries, each with its own private env file and `PAGE_EVIDENCE_DATA_DIR`. Do not share a data directory between profiles.

Snapshots, reports, and page-context results identify their profile and analytics provider; some other MCP responses currently omit identity metadata. New snapshots also carry a versioned site/property/settings fingerprint, validated before reuse or comparison. Provider evidence retains its own metric names and scope, and separate private data directories remain required. See [evidence identity and legacy-data compatibility](docs/evidence-identity.md).

## Keep your local installation up to date

The public repository is the canonical codebase. Keep your credentials in a private env file outside the clone, then run the public clone against that file:

```sh
cd page-evidence
git pull --ff-only
npm install
npm run build
node --env-file=/secure/path/secret.env dist/cli.js doctor
```

For a local MCP configuration, run the same built executable with the same private env file:

```sh
node --env-file=/secure/path/secret.env /absolute/path/to/page-evidence/dist/cli.js mcp
```

This keeps one codebase for you and everyone else. Do not copy your env file, OAuth token, snapshots, or reports into the repository. If you previously used `PRIVATE_SITE_DATA_DIR`, Page Evidence accepts it as a legacy alias so an existing private data directory and OAuth token can be reused; use `PAGE_EVIDENCE_DATA_DIR` for new setups.

## Demo and MCP

Run `page-evidence demo` for a synthetic output example—no credentials required. See [fixtures/demo-report.md](fixtures/demo-report.md).

For a local MCP host, run:

```sh
page-evidence mcp
```

The MCP tools are `get_site_status`, `get_change_digest`, `get_cache_status`, `refresh_site_evidence`, `find_content_opportunities`, `find_question_opportunities`, `find_query_page_drift`, `get_page_context`, `get_page_investigation_context`, `get_question_page_context`, `get_page_segments`, `get_page_lifecycle`, `get_page_history`, `get_query_entry_exit`, `get_measurement_readiness`, `get_repository_context`, `get_internal_link_context`, `review_local_actions`, `get_action_review_context`, and `record_local_action`.

### Change digest and cache controls

`get_change_digest` answers “what changed since my last check?” using page-level GSC evidence. The first call saves a local baseline and returns `status: baseline_needed`; subsequent calls compare against that check and advance it. Checkpoints are separate from snapshots, scoped by profile, property, provider, window and relevant settings, and survive server restarts. Use `advanceCheckpoint: false` to preview without advancing the baseline, and `refresh: true` to fetch fresh evidence first. `windowDays` accepts 7, 30, 60 or 90; `limit` defaults to 5 per group (maximum 20).

The digest returns gains, declines, low-baseline/maturing pages, missing pages, current and previous measurement issues, counts, timestamps and the compared periods. A signal needs at least 100 impressions in either check, a mature baseline, and either a click change of at least 3 and 20%, or an impression change of at least 25 and 20%. Click movement takes priority when both qualify; conflicting directions are labelled. These are transparent triage thresholds, not statistical significance. A missing GSC row is not treated as zero traffic. Rolling windows may overlap; movements are not causal claims. Set `includeQueries: true` (CLI `--include-queries`) to enrich at most three returned flagged pages with the five highest-impression entered and exited query rows per group. This is off by default and reuses the one-hour page-query cache. Query evidence compares the current snapshot's adjacent periods, **not** the digest checkpoint periods; each page includes fetch times, cap flags and coverage. Failed page-query retrieval is labelled unavailable without discarding the digest or exposing provider error details. Newly observed rows are not evidence of new demand.

`get_cache_status` shows snapshot fetch time, age, expiry and whether it is stale, plus this process’s profile-scoped query-cache counts. It does not call external providers. Snapshots are reused for up to 24 hours; query rows for up to one hour, bounded to 50 cache entries across profiles. Expired entries are refetched on demand. Query evidence includes its own freshness metadata separately from the page snapshot. An explicit historical snapshot remains historical rather than being automatically replaced.

`refresh_site_evidence` refetches the selected window and invalidates the current profile’s in-process query cache; query rows reload when next requested. Existing `find_content_opportunities(refresh: true)` and CLI `sync --refresh` also invalidate that query cache. Historical snapshots, actions and digest checkpoints are retained. This does not invalidate another running MCP process’s query cache. Provider failures are reported, not silently replaced with stale evidence.

CLI equivalents (using your usual private environment):

```sh
page-evidence digest --days=30 --limit=5
page-evidence digest --days=30 --refresh --preview --include-queries
page-evidence cache-status --days=30
page-evidence refresh --days=30
```

Product ideas and follow-ups live in [the backlog](docs/backlog.md).

### Custom date ranges

Date-selectable MCP tools accept inclusive `dateRange: {start: "2026-10-01", end: "2026-10-31"}` instead of `windowDays`. The default comparison is the immediately preceding period of equal length. Supply `comparisonRange: {start: "2026-09-01", end: "2026-09-30"}` to choose a different comparison, including year-over-year dates.

```sh
page-evidence page https://example.com/page/ --start=2026-10-01 --end=2026-10-31
page-evidence brand-search --start=2026-10-01 --end=2026-10-31 --compare-start=2026-09-01 --compare-end=2026-09-30
```

Both endpoints are required, with valid `YYYY-MM-DD` dates. Custom dates cannot be combined with `windowDays` / `--days` (or `--60` / `--90`); comparison dates require a current range. Future dates are rejected. Dates inside the configured reporting lag, overlapping periods, unequal durations and historical source availability are disclosed in `dateSelection.warnings`. Unequal totals are not normalized by day; snapshots with recent, overlapping or unequal periods are not marked ready for comparison. Existing provider timezones, row caps, retention and unavailable-data behavior still apply.

Available on page/investigation/question context, segments, query entry/exit, opportunities, question discovery, query drift, brand search, measurement readiness, refresh/cache status, digest, sync and reports. Custom snapshot IDs and digest checkpoints include both periods; a custom history request selects the exact pair. Preset history and action review exclude custom snapshots. Lifecycle retains its 30/60/90-day summary, and action review retains its preset-based stored-observation workflow. Existing presets, defaults and saved data remain valid; no migration or configuration change is needed.

Digest still compares with the previous saved check for the same selection; it does not substitute the supplied comparison period for that checkpoint. Optional query enrichment uses the selected current/comparison periods. After rebuilding, reconnect an existing MCP process to load the updated schemas.

### Seven-day windows and content-change reviews

Use `windowDays: 7` in MCP or `--days=7` in CLI for a full seven-day lookback. With `REPORTING_LAG_DAYS=3`, the three most recent complete days are excluded; for example, on October 3 the current week is September 23–29 and the prior week September 16–22. Existing defaults remain unchanged. Seven days is not automatically low-confidence: volume, coverage and comparability determine descriptive readiness. The lifecycle tool continues its established 30/60/90-day trend view.

`get_action_review_context(actionId, windowDays?)` and `page-evidence actions review ACTION_ID --days=7` return click and impression deltas (absolute and relative), CTR percentage-point change, position change, other implemented/reviewed same-page actions within the comparison span, and an `evidenceAssessment`. Zero baselines have no relative percentage. Adequate observations permit descriptive review, not causal attribution or statistical significance.

The baseline must be wholly before the implementation date and the after-period wholly after it, with equal lengths and matching site/property/settings identity. Pinned baselines are validated rather than silently substituted; a pinned 30-day baseline cannot be used for a 7-day comparison. A new seven-day review needs stored seven-day observations. Missing history is not automatically backfilled. Assessment checks volume in both periods against `MINIMUM_BASELINE_IMPRESSIONS`, coverage/readiness and reporting lag. Other recorded changes are caveats, not proof of a confounding effect. Unrecorded or site-wide changes are not detected.

For a September 2 edit, a stored August 26–September 1 baseline and September 3–9 after-period can support an initial weekly comparison once the reporting delay has passed. A latest-week lookback alone does not isolate the effect of that edit.

### Untrusted Search Console query text

Search queries are untrusted third-party text. By default, MCP responses and query-printing CLI commands preserve ordinary query text, bound other prompt-shaped queries to 200 characters, and completely hide recognized instruction-like text. The same filtering applies to echoed questions and query/question-derived retrieval terms. Opaque IDs and metadata distinguish hidden queries while preserving their metrics. This keyword heuristic reduces exposure; it is not a security boundary and can miss instructions or hide harmless queries.

All MCP responses carry an `untrustedText` warning covering externally sourced text, including URLs, analytics labels, repository content, and annotations. A warning does not make that text safe; consumers must treat it as data and enforce their own action permissions.

Optional strict mode, `PAGE_EVIDENCE_QUERY_TEXT_MODE=omit`, hides all query and question text and disables query-derived retrieval terms. It retains IDs and metrics but prevents query-text analysis, text-based topic classification, and query-driven source/link suggestions. Downstream clients must use `queryId`, not placeholders, to distinguish queries. Leave this variable unset (or set it to `heuristic`) for the useful filtered default. The explicit raw-text override below takes precedence over either mode.

Raw snapshots and generated reports remain local and unchanged, so they can contain complete untrusted query text and must not be passed to an AI. An owner can explicitly opt into raw query text in MCP and CLI output with `PAGE_EVIDENCE_INCLUDE_RAW_QUERY_TEXT=1`; the warning metadata remains present. Set a private `PAGE_EVIDENCE_QUERY_ID_KEY` to keep opaque HMAC-based query IDs stable across server restarts. Without it, IDs are stable only for the lifetime of one process. Never commit either setting or its value.

### How page query rows are fetched

Search Console sorts query rows by clicks and orders ties arbitrarily; it has no sort parameter and does not guarantee all rows. A small `rowLimit` therefore returns an arbitrary sample of zero-click queries. For each page and period, Page Evidence makes one request for up to 5000 query rows, ranks them locally by impressions, and returns only the top rows. `get_query_entry_exit` computes entered, exited, and retained on the fetched rows, returns counts and the highest-impression rows of each group (20 by default, `limit` up to 50, preserving full metric rows and baseline labels), and includes fetched-row coverage against the page total. If the 5000-row cap is reached, the response says so. Entered and exited mean absent from the fetched rows; they do not show that a query started or stopped receiving impressions. Fetches are reused for up to one hour within one running process and profile, so repeat questions about the same page and period do not call the API again until expiry or manual refresh.

`find_question_opportunities` is a site-wide, bounded GSC query-and-page view for sparse question-like queries. It uses transparent Danish and English text patterns and can include one-impression, zero-click rows. It returns measured Google queries only: it cannot identify questions asked in ChatGPT or another answer engine, and it does not recommend a content action.

`get_page_investigation_context` is the general chat entry point for “inspect this URL over 7, 30, 60, or 90 days.” It combines the selected URL's GSC and provider-scoped analytics evidence with bounded query examples and optional local source headings/excerpts. `get_question_page_context` does the same for a selected question and landing page. Neither tool judges answer quality or writes copy: a chat client does that from the returned evidence.

`get_page_history` reads up to 12 matching observations already stored locally for one page, verified site/property/settings identity, and comparison window. Legacy snapshots remain stored but are excluded when their identity cannot be verified; coverage reports the excluded count. It does not backfill missing history. Local actions can be typed as content, technical, campaign, tracking, external, or other changes. `get_action_review_context` retrieves a recorded baseline, a clean post-implementation observation when one exists, and any period that overlaps the implementation date. These are review aids, not causal attribution.

Page context includes displayed query subtotals beside the page totals. A difference means only that it is not explained by the bounded rows returned; Page Evidence does not label the difference as privacy-withheld or absent. `get_site_status` reports optional repository, sitemap, outcome-event, and analytics readiness separately from required profile setup.

## Interpretation rules

### External search evidence and search opportunities

```sh
page-evidence external-import ./organic-keywords.csv
page-evidence opportunities --external=./organic-keywords.csv --days=30
page-evidence opportunities --external-id=external_DATASET_ID --format=text
page-evidence opportunities --action=IMPROVE --independent-support
page-evidence opportunities --days=30
```

V1 imports local Ahrefs Organic Keywords exports into provider-neutral, profile-scoped evidence. JSON is the default; `--format=text` prints a terminal summary. External evidence is optional. The MCP tools are `import_external_search_evidence` and `find_search_opportunities`, alongside the existing tools above. Analysis returns a small set of review-gated IMPROVE, EXPAND, CREATE, CONSOLIDATE and IGNORE candidates with provenance, contradictions and missing evidence. Semantic actions require explicit client/reviewer assessments; the server makes no model calls. DataForSEO and a UI are not implemented.

See [search opportunity rules and inputs](docs/search-opportunities.md) and [synthetic evaluation fixtures](fixtures/README.md).

The report returns fewer opportunities when data is sparse. Current gates require at least 100 impressions in either comparison period. A `ready` state requires GSC page rows to remain within the configured cap and at least a three-day reporting lag. If either comparison source is incomplete, or the lag is shorter, Page Evidence shows that state instead of presenting the candidate as decision-ready. Use `page-evidence page https://example.com/page/` to inspect the selected page's current and prior query examples. Query evidence is illustrative, not a complete total: the GSC API returns top rows and may withhold low-volume data. Analytics evidence uses the selected provider's own metric names and scope; it is not query-attributed. High impressions plus low CTR is not automatically a title problem. Before changing a page, inspect the query mix, position, reader intent, and implementation context.

## Product direction

The actively maintained, decision-gated backlog lives in [BACKLOG.md](BACKLOG.md). It is intentionally not a feature roadmap: an item is built only when it improves a specific content decision while preserving Page Evidence's local-first, read-only posture.

## Development guidance

Page Evidence evolves as one reusable product across the Umbraco, personal, and future instances. Read [AGENTS.md](AGENTS.md) (also imported by [CLAUDE.md](CLAUDE.md)), the [verified architecture and feature placement process](docs/architecture.md), and the [architecture improvement backlog](docs/architecture-backlog.md). Shared functionality belongs in core, provider behavior in adapters, and instance differences in configuration or explicit extensions. Backlog proposals do not authorize code changes.

## Privacy and security

Read [SECURITY.md](SECURITY.md). Never commit `.env`, `~/.site-signal`, report files, or OAuth tokens.

## Licence

[MIT](LICENSE).

## Compatibility after the rename

The executable is now `page-evidence`. The old `site-signal` command remains an alias. Use `PAGE_EVIDENCE_*` variables for new configurations; existing `SITE_SIGNAL_*` variables remain supported, with the new names taking precedence. The default storage directory remains `~/.site-signal` and the database filename remains `site-signal.sqlite`, so existing credentials and action logs remain available without a schema migration. Legacy snapshots remain stored, but only identity-verified snapshots are reused for analysis; see the compatibility notes above. Existing local checkout paths and MCP entry names can stay as they are.

## Change history and accumulated case knowledge

Use [page-evidence-learning-loop](skills/page-evidence-learning-loop/SKILL.md) alongside investigations to retrieve prior cases and, when local logging is authorised, record proposals, actual changes, user feedback and follow-up evidence. The [existing-field workflow](skills/page-evidence-learning-loop/references/change-log.md) preserves the original hypothesis through full-record updates. The goal is traceable, reusable experience; improved advice or traffic is not assumed. A first real-case retrieval/review/reuse pilot has been exercised; a comparable before/after outcome review remains pending. This is a client workflow, not automatic server-side learning or an immutable audit log.

## Query-to-page drift

`find_query_page_drift` compares observed landing pages for exact GSC queries, with optional exact-query selection, 7/30/60/90-day windows, bounded page evidence and explicit coverage. CLI: `page-evidence query-page-drift --query="enterprise cms" --days=30`. Discovery returns observed leader/page-set changes; ties and absent periods remain explicit. This is GSC-only evidence, not a cannibalization diagnosis. See [usage, metrics and limitations](docs/query-page-drift.md).

## Selected-page HTTP evidence

Use `page-evidence page-http https://example.com/page` or MCP `get_page_http_evidence` with `{url: "https://example.com/page"}` to inspect one URL on `SITE_DOMAIN`. This explicit live GET returns profile/site/provider identity, retrieval times, observed status/Location at each hop, the terminal URL and up to ten static HTML canonical references. It needs no analytics access or local snapshot and does not run automatically in other tools.

Requests stay on the configured hostname or its root/www alias, use default HTTP(S) ports and follow at most five redirects. Off-site redirects are recorded and blocked; canonical targets are never fetched. Each DNS result must be public, and the validated address is pinned to the connection. Requests send no credentials or cookies. Limits are 20 seconds total, 16 KiB response headers and 256 KiB HTML. Partial failures retain earlier responses. `state` describes retrieval completeness, not page health: a fully observed 404 can be `complete`.

`canonicalEvidence` distinguishes `observed`, `not_observed` within inspected static HTML, and `unavailable`. Truncation, non-HTML, unsupported encoding and failures remain explicit; missing evidence does not establish a missing canonical. References resolve against the final document and first static base href, retaining duplicate/invalid references. This bounded parser supports UTF-8/ASCII and common/numeric HTML entities; malformed HTML, other named entities, HTTP Link-header canonicals and JavaScript are outside its coverage. It does not establish Google's chosen canonical or recommend a fix. No storage/configuration migration is needed; restart MCP clients using the updated build to expose the added tool.

### Descriptive click-change and internal-link evidence

`get_page_context` includes `pagePerformance.clickBreakdown`; comparable digest gains/declines include `clickBreakdown`. Positive-impression periods receive symmetric arithmetic components: `(I_now - I_before) × (CTR_now + CTR_before) / 2` and `(CTR_now - CTR_before) × (I_now + I_before) / 2`. Their sum equals the observed click change within floating-point precision. CTR is recalculated from clicks/impressions. Missing, invalid or zero-impression periods return unavailable. These are descriptive components, not causal attribution, forecasts, or a diagnosis that the title needs changing. Inspect comparable queries, position, device/country and the displayed result separately.

`get_internal_link_context` retains `verifiedOpportunities` and adds up to three surrounding excerpts per candidate, with source line numbers, plus `existingLinks` with anchors and passages. Each list is bounded to 20 source files, with counts/truncation metadata. It checks configured local Markdown/MDX/Astro/HTML source, not the rendered website. Absolute/root-relative Markdown inline/reference links and HTML anchors can be detected; relative links, dynamic components and shortcut references may be missed. Candidates mean no target link was detected by this limited parser, not proven absence of a rendered link. The client judges relevance and anchor wording. No website changes are made.


## Selected-page acquisition, behaviour and transitions

Three optional commands (and MCP tools `get_page_acquisition`, `get_page_behaviour`, `get_page_transitions`) retrieve current/comparison evidence independently of GSC and saved snapshots:

```sh
page-evidence page-acquisition https://example.com/guide/ --days=30 --limit=10
page-evidence page-behaviour https://example.com/guide/ --start=2026-10-01 --end=2026-10-31
page-evidence page-transitions https://example.com/guide/ --days=7 --limit=5 --refresh
```

MCP inputs are `url`, optional `windowDays` or `dateRange`/`comparisonRange`, `limit` (1–50; default 10 per source report) and `refresh`. Results include identity, source periods, report scope, metric labels/units/meaning, availability states, coverage and cache freshness. States distinguish `observed`, `not_observed`, `partial`, `unsupported`, `not_configured` and `failed`. Inspect the JSON states even when the command exits successfully. Missing rows never establish zero traffic.

| Provider | Acquisition | Behaviour | Transitions |
| --- | --- | --- | --- |
| Matomo | Referrer types, search engines, websites and campaigns for visits entering the exact URL; reports overlap | Exact-page visits/views, timing, entries, exits and source exit rate | Explicit previous/following pages, outlinks/downloads and source-calculated page totals; grouped/retained raw-data limits apply |
| GA4 | Landing-page sessions by session source/medium, campaign and channel | Separate page-scoped views, active users and foreground engagement seconds | Incoming `page_view` referrer observations only; outgoing paths and exits unavailable |
| Engage | Unavailable until aggregate API contracts are verified | Existing page/time metrics; time units retained as provider-native until verified | Unavailable until aggregate API contracts are verified |
| GSC-only | Unsupported | Unsupported | Unsupported |

GA4 checks report compatibility before retrieval, preserves returned property timezone and discloses thresholding/sampling/Other-row flags. Its engagement duration is not elapsed time on page. Landing-page acquisition is path-based and does not distinguish hosts within a property. Matomo/GA4 exact filters do not merge other URL variants; Page Evidence first removes configured tracking parameters/fragments. Rates/averages and distinct users are not summed across rows. Engage retains UTC request boundaries with unverified reporting timezone and aggregate time units.

These calls are explicit: candidate discovery, normal page context, reports and sync do not automatically trigger them. Successful results cache for one hour, up to 30 requests per process, scoped by data directory/settings, operation, normalized URL, exact current/comparison dates and limit. Failed reports are retried; `--refresh` bypasses that request's cache. Existing site refresh clears optional evidence for its profile. Old snapshots stay valid; no migration, extra credentials or BigQuery connection is required.

New methods use existing provider read access. They do not modify tracking or request visitor profiles. Source labels/URLs are untrusted external text and pass through the shared CLI/MCP output boundary. See [design and verification](docs/2026-11-13-page-behaviour-plan.md). Reconnect an existing MCP process after updating its shared build to expose the three new tools.

## Provider readiness and local URL inventory

`page-evidence measurement-readiness` (MCP `get_measurement_readiness`) retrieves the current and previous 30-day analytics periods independently of GSC, without writing snapshots. Each period includes metric observations, missing/zero row counts, coverage and source scope. A failed period or configured-outcome request is reported without discarding successful evidence. Legacy `lenses` booleans remain observation flags; use `lensEvidence` to distinguish `observed`, `not_observed`, `missing`, `unsupported` and `failed`. GA4 session source/medium matching belongs to the adapter. Matomo's site-level referrer categories cannot identify Google organic or AI referrals; Engage and GSC-only profiles do not provide acquisition evidence. GA4/Matomo metric availability now reflects returned numeric values. Missing configured GA4 event counts are `null`, while observed zero stays `0`; event counts retain property scope.

`page-evidence url-inventory --limit=50` (MCP `get_url_inventory`, optional `limit` 1–100) inspects `PAGE_EVIDENCE_REPOSITORY_PATH`. It lists same-site absolute URL references and static frontmatter `url`, `canonical` or `permalink` declarations, source files, unmapped URLs and source files without declarations. Filename matches are explicitly unverified candidates. Limits are 500 source files, 5,000 directory entries, 256 KiB per file, 2,000 known URLs and five sources per mapping category. Coverage flags disclose skipped files and truncation; output defaults to 50 URLs. Dependency/build directories, `outputs`, `drafts` and symlink entries are skipped. This is repository evidence, not a complete route or published-page inventory. Sitemap fetching, relative declarations and dynamic route inference are unsupported; sitemap-only setup returns `unavailable`. It performs no provider requests or local state writes.

See the [implementation plan](docs/2026-11-07-readiness-inventory-plan.md) for scope and validation. Rebuild and reconnect MCP clients to load the additional tool; no configuration or storage migration is required.


`opportunities --query-visibility` optionally filters existing search opportunities by current query impressions and average position on the inspected page budget. Customize with `--query-minimum-impressions`, `--query-minimum-position` and `--query-maximum-position`; MCP accepts `queryVisibility` on `find_search_opportunities`. Up to five matching query examples include prior observations and movement; missing prior evidence stays null. The mode preserves existing defaults when absent and requires intent/content review before edits. See [filter semantics and limits](docs/search-opportunities.md#optional-query-visibility-filters).


## Branded and non-branded query evidence

`page-evidence brand-search '--brand-terms=["Example","Example Cloud"]' --days=30` (MCP `get_brand_search_performance`) returns current/prior GSC query-only groups with explicit matching rules, bounded examples and coverage. Optional `PAGE_EVIDENCE_BRAND_TERMS` configures a JSON phrase array per instance; per-call phrases override it. No names are inferred automatically. Missing rules return `needs_configuration` before provider requests.

Whole token phrases match after Unicode/case/punctuation normalization. Non-branded means no configured phrase matched; intent still requires review. Fetched query totals are not complete site totals. Missing groups/periods stay unavailable, observed zero stays zero, and capped/failed retrieval is explicit. No analytics attribution, persistent state or dependency changes. See [matching, arithmetic and cache contracts](docs/brand-search.md) and [verification](docs/2026-11-08-brand-search-plan.md). Rebuild/reconnect MCP clients to load the additional tool.

## Export site-wide AI search queries

`page-evidence ai-query-export` uses the selected Page Evidence profile and its read-only Search Console OAuth connection. In a source checkout, use `npm run cli -- ai-query-export`. For a private profile file, run `node --env-file=/secure/path/profile.env dist/cli.js ai-query-export` after building. Set `GSC_PROPERTY` and `PAGE_EVIDENCE_BRAND_TERMS` in the profile. If Google authorization is missing, run the Page Evidence `auth` command with the same profile.

| Option | Default and behavior |
| --- | --- |
| `--start`, `--end` | The 12 calendar months through the profile’s latest reporting date, with the current month clipped to that date. Dates are inclusive and can be overridden. |
| `--terms-file` | Bundled `config/ai-terms.txt`. UTF-8, one term per line. |
| `--category-file` | Bundled `config/category-queries.txt`. UTF-8 lines or CSV. A multi-column CSV needs a `query` or `category_query` header. The bundled examples that match the profile’s brand rules are skipped. |
| `--row-cap` | 100,000 rows per pull. A one-row probe records cap truncation. |
| `--out-dir` | `ai-query-export` under the profile's private reports directory. Set this flag to place the files elsewhere. |

Matching uses Unicode normalization and ignores case. AI terms use substring matching, with letter/number boundaries for one- to three-character words such as `ai`, `geo`, `mcp`, `llm`, and `gpt`. Brand terms use whole token phrases. The token rule covers possessives. Add optional spelling variants through the profile’s `PAGE_EVIDENCE_AI_BRAND_ALIASES` JSON array.

The export writes five UTF-8 files with the run date and `v01` in their names. Use a fresh output directory to rerun on the same day.

- `ai-query-monthly-summary.csv` contains clicks, impressions, query counts, CTR, average position, and cap coverage for all four brand/AI segments.
- `ai-query-rows-6m.csv` and `ai-query-rows-12m.csv` contain AI-term queries from the trailing six and twelve calendar months within the selected range. Previous-period columns use the adjacent same number of calendar months for a period starting on the first, or an adjacent equal-day period otherwise. Fields are blank when no matching prior row was fetched or the comparison is outside retention. The monthly summary also includes the previous 12-month comparison when available.
- `category-query-check.csv` reports exact-match metrics and the best fetched URL by average position, plus close variants that contain every category token in any order. `no_gsc_rows` is labelled “no impressions recorded” and indicates missing fetched evidence. Rank is unknown without impressions.
- `ai-query-export-manifest.md` records exact dates, matching rules, pull sizes, truncation and retention gaps, and one month's reconciliation against the dimensionless property total.

Search Console final web data is ranked and subject to provider top-row limits. Anonymised queries and row limits can leave query sums below property totals. CTR is computed from summed clicks and impressions. Position is impression-weighted and can vary by page or market. AI term matching is heuristic. Raw queries remain in private CSVs, instruction-like text is flagged, and potential spreadsheet formulas are escaped with an apostrophe. See [Google's Search Analytics API reference](https://developers.google.com/webmaster-tools/v1/searchanalytics/query) and [property and page aggregation rules](https://support.google.com/webmasters/answer/17011364?hl=en).
