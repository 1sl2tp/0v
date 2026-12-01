# ACTION-ONCE-01 inventory (v13.308 candidate)
Source inventory at E2a: index.html has 20 direct click listener occurrences, 214 onClick property occurrences, 41 onclick assignments and 4 submit listeners, including synthetic labs. Counts are lexical occurrences, not proof of full coverage. Group by parent owner and action contract; do not wrap every Button blindly (native activation, repeatable navigation and input must remain functional).
| Family | Existing owner/entry | Admission and state | Status |
|---|---|---|---|
| Financial text / normal text | sendText, DraftIsolation, composer submit, existing RPC | once approval; sync UI gate; durable text key, ACK, same-key retry | E2a candidate; F5 and tabs tests pending |
| Caption + media send | sendOwnerMedia, mediaPending, prepare/upload/finish | once approval, existing batch key, bytes and atomic ACK | E1a; RAM-only batch across reload, durable gate pending |
| Picker / paste / drop / remove | DraftMedia.ingest, Input, native picker | exact scoped byte dedup; remove and intentional new draft allowed; IME preserved | E1a browser PASS |
| Read/receive/ACK/cache | LiveChatSnapshotPolicy, ReadStateController, delta/cache owners | canonical ID, revision and scope, coalesce requests; pending-vs-canonical ACK race needs trace | Existing partial; no new writer |
| Load directory/thread | loadDirectory, fetchLiveSnapshot, navigationEpoch | latest valid scope, shared in-flight read, old visible content | Existing revision guards; inventory deeper joins pending |
| Image/file/audio/video load | auditBlobCache.get/image, live asset materialize | shared cache/download promise, retry one operation; native playback repeatable | existing partial; regression needed |
| Image viewer/export | MediaController viewerExport, save/share, Popup | single share promise; save native handoff lacks ACK, avoid repeat while handoff active | share E1a; save gate pending |
| Copy/share/forward message | Message actions / sample actions | copy/share native user activation; forward live disabled, do not enable fake writer | pending; no production forward claim |
| Navigation/search/filter/scroll | Main, Contact, Input, ScrollController | repeatable and latest intent wins, not permanent dedup | retain; KB4 |
| Popup and confirmations | PopupController, Popup | single modal owner; opt-in once for irreversible confirmation | E1a financial only |
| Callback/contact number | openCallback/readCallback | existing busy, session/room scope; dialer native | preserve, deeper regression pending |
| Bill audit/OCR/receipt | fetchAudit, OCR owners, existing finance writer | no blind retries, per-bill idempotency and financial guards | read-only inventory; no modifications |
| Account / MFA / refresh / F5 | getClient, connect, clear, ReleaseUpdater | scope revocation, no stale completion or automatic send | E2a text only; media and independent partition pending |
| Demo/test labs and diagnostics | existing fixture controllers | isolate fixture, no production write | lexical inventory only |
Release blocked until actual complete UI action map and required regressions, same-intent recovery for media, storage loss/corruption, separate device strategy and native proof. No change to financial SQL or receipt owner.

## E2b update (candidate, not accepted)
- Text/media share scope lock + journal; media saves random command/asset IDs, not payload. After refresh reselect exact ordered images and caption. Tests exercise simulated runtime reset and concurrency; native browser media F5 and independent device remain open.
- Viewer native save uses 1s handoff guard; actual file completion unknown, deliberate retry allowed. Share gate spans pending promise; synthetic browser repeats added, not accepted yet.
- Download/cache already has shared `auditBlobCache.get` promise per authorized key; measure before change. Live forwarding remains disabled and requires official owner proof. Independent device needs server-intent identity issued to both clients; no false inference from same text/bytes or arbitrary time window. Candidate hold.

## E2c
- E2b CI7/7 verified; text F5/shared tabs both engines and media runtime16/16 accepted fixture only. Copy single-flight + mediaPart load lease candidate; browser media F5 and independent canonical read added. No server-side intent issuing routine found in scoped catalog. Independent write same-intent, actual native handoff, full action map remain gated. Forward is disabled until approved authority path; no use of unrelated TAPHOA command journal or borrowed app session.


### ACTION-ONCE-01 E3a/E3b — isolated shared-intent owner integration
- E2c d83b25c CI5/7: API142664934498 WebKit320 GLASS-05 E0b candidate scroll p95 27ms (>25), slow2/24, popup p95 28ms, JS p95 1ms. Media F5 both engines PASS. E3a 2c3a50c unit/action/draft/media browser steps PASS, final API still running at evidence capture (6/7). No threshold changes or attribution of GLASS failure without final trace.
- Extract E3a shared-intent into test-only reusable module, use official 0v:UUID client key format. E3b uses two isolated Playwright contexts with explicit fixture session handoff, no shared browser journal or production calls; delegate to existing media prepare/upload/finish test authority, verify exact asset fields and canonical read, reject foreign session/mismatched body/order, busy during lost ACK, retry same key, canonical UI + Realtime/F5, actual file-load 20-repeat and retry, copy repeat evidence. Measure cache downloads; no unverified zero-download claim. Existing production HTML, ActionController, DraftIsolation, media writers, KB4, SQL and ledger unchanged. Fixture port is NOT production auth, persistent storage, or integrated composer shared-intent; native E4, real owner integration and full release gates remain open. No new writer. Rollback v13.307; keep draft.
