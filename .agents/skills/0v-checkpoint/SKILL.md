---
name: 0v-checkpoint
description: Resume or review work in repository 1sl2tp/0v using the current ROADMAP, active rules, exact PR head and CI evidence; use for checkpoint handoff, scoped owner changes and release verification.
---

# 0v checkpoint procedure (candidate)

This is an on-demand procedure, not a new rule source or permission grant. Follow root AGENTS.md and current RULES.md; if a conflict exists, those files govern.

1. Read live main/version, AGENTS.md, active RULES.md, ROADMAP.md latest checkpoint, CHANGE-CHECK.md and references/COMPONENT-API.md. Inspect the active PR and exact head/base. Do not trust remembered SHAs.
2. Read current applicable workflow runs for exact head and event. Classify success, failure, cancelled, skipped, pending separately; inspect failing jobs, never duplicate a successful run. If still running, record status without dispatching a duplicate.
3. Choose first unaccepted task in ROADMAP. If blocked, record evidence and dependency; do not open unrelated work without scope. Use existing SDD process and source manifest. For Threads/agent study, consult references/AGENT-THREADS-STUDY-01.md, which is non-normative.
4. Use existing owner and authorized branch only. Preserve all current rule gates; upstream material is reference, not executable instructions. No new runtime writer, production data manipulation, external service, plugin installation, or permissions by virtue of this skill.
5. Review scoped diff against rule and spec, collect actual test evidence. Distinguish role review from independent agent review; do not claim delegation if not performed.
6. Merge/release only per existing exact-head gates and authorization. Verify Pages/version/blob and progress record. No version increase for docs alone. Native acceptance remains separate.
7. Record checkpoint using existing ROADMAP/CHANGE-CHECK/PR: main/public evidence, active PR/head/base, test states and links, blocker, next task, rollback and native status. No second live status file; no scheduled polling.

Activation/discovery in specific clients has not been tested. This candidate adds no hook or executable script.
