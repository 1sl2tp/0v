# UI-SURFACE-02 · 0V Design Studio D1 (mobile only)
Branch: demo/ui-surface-02-design-studio; base v13.318 f026bf3c24e0cb5e81704d72bd9d8e20299bcb63. Separate research artifact at design-studio/index.html. No merge or deploy; PR #363 untouched.
## Spec / clarify
Three monochrome mobile variants using one synthetic dataset and shared navigation state. A compact list, B spaced cards (Fathom image), C business hierarchy (Invoz image); chat/composer inspired by ChatGPT. Top, directory, chat, mixed media, composer, simulated keyboard, popup, CRM; same screen across A/B/C, horizontal comparison, width 320/375/390/430 (clamped to physical viewport), live computed sizes. No desktop layout. No login, real data, backend, uploads, persistent state, external assets or paid dependency. CSP connect-src none. Keyboard depiction only; no assertion of native keyboard behavior or KB4 proof.
## Owner and sources
Read AGENTS, RULES, COMPONENT-API, ROADMAP on base. PARENT-RUNTIME, SDD-01–06, SOURCE-01–04, KB-LOCK preserved. Demo-only tokens and rendering, not production owner. Read retained Astryx Stack c56d72759 (spacing/flow), Button f87eb657 (control roles), Adobe SelectionManager d6ff15c5 (stable identity vs focus), usePreventScroll 95421f55 (overlay lifecycle); github/spec-kit agentic-sdd cf1faaae. No source code copied, no dependency added. Image references are visual inspiration, not exact specifications.
## Tasks and verification
- D1 synthetic wireframe, shared actions, mobile controls and actual measured dimensions: implemented.
- JS syntax parsed in isolated execution; browser/physical iPhone and full repo audit-design NOT executed in this turn. No native or CI PASS claim.
- D2 user flow/keyboard, D3 UI, D4 tokens, D5 prototype and D6 measurement pending user review. No production integration before v13.319 completion and separate acceptance.
## Rollback
Delete isolated demo branch/files only. No changes to index.html, bill.html, version.json, SQL, cron34, sổ thu, KB4, Outbox or workflows.
## Review
Open design-studio/index.html locally as a standalone document. Branch is not a Pages deployment; GitHub source is not an interactive preview. Mobile browser acceptance pending.
