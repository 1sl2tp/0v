# CI-FAST-01 — staged, no runtime/version change
Base dcfcc84d (released v13.310). PR #355 254cff46 is independent; do not merge this change into main until #355 is resolved and the branch is synchronized. No PR is opened yet to avoid consuming concurrent runners while #355 runs.

## Measured baseline (PR355 exact head 254cff46, GitHub job started/completed timestamps)
| Workflow/job | Total seconds | Browser setup seconds | Test evidence |
|---|---:|---:|---|
| GLASS 143506464732 | 677 | 335 (npm 3 + browser 332) | audit 333 s, PASS |
| API 143506457215 | incomplete | 55 | Chromium 416 s, WebKit pending at capture |
| Focused 143506457827 | 190 | 53 | 129 s, PASS |
| Outbox 143506457086 | 104 | 66 | PASS |
| MEDIA-SEND 143506456917 | 80 | n/a | PASS |
| Auth 143506457294 | 29 | n/a | PASS |
| Bank 143506459195 | 26 | n/a | PASS |
| Scroll 143506457709 | 15 | n/a | PASS |
| Cache delta policy / SQL 143506458622 / 143506457963 | 14 / 30 | n/a | PASS |
| FRAME 143506457856 | incomplete | incomplete | not accepted at capture |

## Implementation
- Shared browser setup: exact existing API/GLASS Playwright 1.65.2 (WebKit2388), targeted suites 1.56.1, cache npm archives and browser revisions with exact OS/arch/version key, no broad restore or cached node_modules. Install required OS dependencies every time. Cache hit does not skip any test. Logs CI_FAST_SETUP seconds and hit; GitHub cache quotas/eviction apply, no paid resource.
- API PR-only, cancel stale runs on the same PR; removes duplicate review push + PR checks. Open PR before CI. Run full existing Chromium and WebKit audits on independent runners; static/common suites unchanged, one aggregate audit context requires both success. Do not run both engines concurrently in one runner (performance measurement interference). Existing path-scoped suites retain all paths and include shared setup dependency.
- Automatic release retains owner-only same-repo non-draft review branch, increasing version, unchanged exact-main and allowed scope guards; allow bill.html only when exact same verified blob. Trigger after any recognized CI completion, require latest exact-head/base/PR associated workflow identity and success for seven core workflows plus present runtime gates and all observed associated checks. Unknown workflow identity, missing, skipped, stale or failed evidence blocks merge. No PR code is checked out in privileged workflow; use trusted default-branch SHA. Recheck before merge and verify public manifest + blobs. Recovery of historical releases retains original evidence rule; new CI-FAST releases use full gate.
- Unit tests for gate run in API. No SQL/ledger, KB4, HTML, media, auth, version, Pages settings, secrets or Render changes.
- After #355 merges, synchronize branch and integrate shared setup with newly merged Outbox and GLASS workflows. Ensure Outbox/Auth/GLASS path coverage for index.html and decide whether to consolidate GLASS only if identical exact runtime audit, browser versions, environment, and thresholds proven; do not remove the independent gate prematurely. Snapshot-01's existing hard-coded historical v13.307 public proof is not modified; separate review needed before editing that workflow. No new automatic merge for broad staging/SQL/workflow changes (manual acceptance remains required).

## Acceptance before activation
Open a draft PR only after #355 is resolved; run exact-head CI once. Check YAML/aggregate workflow, 10 negative/positive gate tests, all originally required browser/SQL tests and unchanged KB4/HTML hashes. Compare cold and warm CI_FAST_SETUP and GitHub job seconds; do not claim faster or cost-neutral until measured. Parallel jobs may consume extra runner minutes; no new paid capacity, and do not adopt if total billed minutes increase beyond user constraints. Cache is scoped to GitHub PR/default-branch rules, so first use can be cold. No auto-merge of this infrastructure PR; manual review and synchronize with main. No CI reruns solely to wait for other workflows.
