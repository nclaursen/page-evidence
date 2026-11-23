# Page Evidence backlog

Updated: 2026-11-14, reconciled with source, implementation plans and connected-instance runtime diagnostics.

This is the single product decision backlog. It answers: **what page should I investigate next, why, and what can the data not prove?** An item belongs here only if it improves that decision, makes a deliberate change reviewable, or prevents a measurement mistake. Page Evidence stays local-first and makes no changes to websites or external services.

This backlog contains remaining work only. Implemented capabilities and their verification history belong in [README.md](README.md), feature documentation and implementation plans. Source implementation, client availability and live-provider verification are separate states. Priorities below are recommendations, not approval to implement. Technical proposals remain in [the architecture backlog](docs/architecture-backlog.md).

## Product boundary

The MCP owns authenticated source access, normalized evidence, local snapshots, deterministic coverage flags, and explicit user-recorded state. The chat client owns semantic interpretation: query themes, hypotheses, answer quality, intent fit, and editorial recommendations.

Do not add an MCP feature unless it returns data or durable local state a client cannot reliably recreate from one chat turn. Search opportunities are an explicit exception for deterministic, inspectable action candidates and fixed next-step templates. They must retain provenance, contradictions, missing evidence and review gates. Semantic EXPAND, CREATE and CONSOLIDATE judgments come from explicit client/reviewer assessments with evidence references; they are never presented as observed facts. The server must not call a model, generate editorial copy, produce generic scores, or hide reasoning.

## Operational follow-up — verify existing features

1. **Exercise query-to-page drift with real evidence.** The tool is exposed on both connected instances. Inspect a bounded real query/page comparison and retain source, periods, coverage and interpretation; tool availability alone does not verify provider results.
2. **Complete the learning-loop outcome review.** Verify actual publication and implementation date, obtain comparable observations under the current evidence identity, and record the review using the [existing workflow](skills/page-evidence-learning-loop/SKILL.md). The first retrieval/review/reuse pilot is complete, but had no usable comparable baseline. Preserve original rationale, actual edits, reviewer feedback and concurrent changes; an inconclusive result remains inconclusive and movement does not establish causality. Add structured fields only if the review demonstrates a concrete persistence or retrieval gap.
3. **Verify digest checkpoints per instance.** Confirm a suitable checkpoint exists for the intended profile/window and exercise refresh/review. Current checkpoint state and comparable live digest results have not been verified in this review.
4. **Verify source mapping per instance.** Both connected instances have a repository configured. The personal instance also has a sitemap configured; Umbraco does not. Verify that a known URL maps to a real source file and link candidates are traceable. Keep configuration private; configuration presence alone does not prove correct mapping.
5. **Review configured outcome-event meaning.** The personal GA4 instance has six outcome event names configured. Confirm that they represent meaningful business outcomes; configuration presence does not establish their relevance. Counts remain property-level and are never attributed to GSC queries.
6. **Complete outstanding live-provider checks.** Verify selected-page HTTP evidence, readiness, emerging-query enrichment, query-visibility filters and branded/non-branded evidence where their plans still lack live results. For the new acquisition/behaviour/transition reports, live Matomo/GA4 verification and GA4 compatibility retesting remain separate from mocked tests. See the [page-behaviour plan](docs/2026-11-13-page-behaviour-plan.md). Both connected instances currently expose the new page tools and runtime diagnostics; their loaded build fingerprints match each other and their on-disk build. This does not prove provider compatibility or a particular reconnect sequence.

## Open product candidates — decision-gated

### Restore live Matomo segmented acquisition evidence

Live checks on 14 November returned empty acquisition reports for selected pages despite positive unsegmented entry counts. A simple new-visitor segment also returned no rows; alternate URL encodings did not recover results. The adapter now flags this mismatch and returns an inspectable entry-count availability check, verified against the same live connection. Remaining: establish segment archive availability and relevant server settings, then recover and verify real acquisition rows. No specific server cause has been confirmed; no server settings were changed or archiving forced. The local fix passed package build and all 413 tests. Existing desktop-owned MCP connections need reconnecting to load the updated build.

All reusable rules belong in shared core; provider-specific evidence belongs in adapters. Implementation does not authorise publishing or private instance configuration changes.

### Landing-page engagement mismatches

**Decision supported:** Which search landing experiences deserve review?

Acquisition, page behaviour and transitions are already available through explicit tools; see the [implemented first release](docs/2026-11-13-page-behaviour-plan.md). Remaining: a bounded workflow or candidate output contrasting GSC movement with provider-supported landing-page engagement, preserving source periods, cohort/page scope and metric semantics. Fast answers can have low engagement. Prefer existing tools if they answer the investigation without another server feature.

### Landing-page business outcomes

**Decision supported:** Which opportunities matter to real outcomes?

Extend adapters only where supported, with landing/session scope, compatible dimensions, configured meaningful events and coverage. Current GA4 property-level counts are not landing-page or query attribution. This is separate from property-level outcome trend snapshots; goals/events were excluded from the implemented page-behaviour release.

### Engage acquisition, exits and transitions

Enable these additions only after read-only aggregate API contracts and returned fields, units and scope are verified for supported Engage versions. Current time evidence is implemented; new acquisition/exit/transition evidence remains gated. CLI metadata and dry-run validation do not establish live aggregate support. See the [remaining evidence gate](docs/2026-11-13-page-behaviour-plan.md).

### Query themes in the chat client

Group related queries by intent with inspectable examples only when it helps a real investigation. This remains client interpretation, not measured fact or a server-side model feature. Existing question-pattern matching and entered/exited query lists do not implement thematic grouping. Start with a client workflow; add a data primitive only for a demonstrated retrieval gap.

### Sitemap-based URL inventory

**Decision supported:** What pages are covered beyond the configured repository evidence?

Repository inventory is implemented. Remaining: a bounded inventory from a configured sitemap, with provenance, limits and mapping gaps. Sitemap fetching is not implemented by the inventory; an existing sitemap-presence check is not a URL inventory. Complete framework route inference is also unsupported and requires its own demonstrated need. See the [existing repository scope](docs/2026-11-07-readiness-inventory-plan.md).

### Controlled segment definitions

**Decision supported:** Does an observed change differ meaningfully in a permitted market, device group, or analytics slice?

Country, device and search-appearance evidence is already available. Remaining: profile-defined approved segments and provider-supported analytics filters. Each response must retain its source, metric definition and scope; it must not combine incompatible segments into a synthetic score.

**Done when:** a configured segment can be requested reproducibly and an unavailable or unsupported segment is reported honestly.

### Configured business-outcome trend snapshots

Persist comparable property-level outcome counts across snapshots for configured events. Current measurement-readiness retrieval does not persist this history. Preserve the boundary that GSC queries are not conversion-attributed.

**Done when:** configured event counts can be compared across local snapshots with source scope and coverage shown explicitly.

## Explicitly not building

- Hosted dashboards, scheduled alerts, user accounts, or subscription rank tracking.
- Competitor crawling or SERP scraping.
- Automatic rewrites, metadata changes, internal-link insertion, commits, or publishing.
- Generic SEO, AEO, GEO, or AI-visibility scores.
- Attribution claims from GSC queries to visits, sessions, or conversions.

## Before starting any item

State the real decision it supports, who makes that decision, and what evidence would justify keeping it. If the current MCP response can answer the question with a small workflow or documentation change, prefer that over another feature.
