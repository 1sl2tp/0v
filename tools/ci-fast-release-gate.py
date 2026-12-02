"""CI-FAST-01: pure, fail-closed exact-head workflow inventory for trusted release code."""
ROOT = ".github/workflows/"
CORE = {
    "api-apply-check.yml": "API application check",
    "bank-db-fixture.yml": "Bank database fixture",
    "cache-delta-candidate.yml": "CACHE-LIFECYCLE-01 delta policy candidate",
    "focused-bill-evidence-cache.yml": "Focused bill evidence cache",
    "scroll-01-s6.yml": "SCROLL-01 S6 single tail writer",
    "media-cache-frame-01.yml": "MEDIA-CACHE-FRAME-01 stable album and cache",
    "media-send-fixture.yml": "MEDIA-SEND-01 private fixture",
}
# Once these runtime owners exist, absence of a required run is a blocker, not a pass.
RUNTIME = {
    "action-outbox-auth.yml": "ACTION-OUTBOX-01 isolated real Auth AAL2",
    "action-outbox-e1.yml": "ACTION-OUTBOX-01 isolated durable admission E1",
    "glass-popup-candidate.yml": "GLASS-05 isolated PopupController paint candidate",
}
OPTIONAL = {
    "bill-audit-fixture.yml": "Bill audit synthetic fixture",
    "media-draft-fit-01.yml": "MEDIA-DRAFT-FIT-01 targeted native photo",
    "snapshot-01-s2.yml": "SNAPSHOT-01 durable cache and prior Pages proof",
}
KNOWN = {ROOT+k: v for k, v in (CORE | RUNTIME | OPTIONAL).items()}

def inventory(catalog, present_runtime=None):
    if catalog["total_count"] > 100:
        raise ValueError("workflow catalog exceeds bound")
    items = {}
    for w in catalog["workflows"]:
        path = w.get("path")
        if path in KNOWN:
            if path in items or w.get("name") != KNOWN[path]:
                raise ValueError("workflow identity conflict: " + path)
            items[path] = w
    required = {ROOT+k for k in CORE}
    required |= ({ROOT+k for k in RUNTIME} & (set(items) if present_runtime is None else set(present_runtime)))
    for path in required:
        if path not in items or items[path].get("state") != "active":
            raise ValueError("required workflow unavailable: " + path)
    return items, required

def exact_runs(payload, items, required, *, repo, head, branch, number, base):
    if payload["total_count"] > 100:
        raise ValueError("run inventory exceeds bound")
    latest = {}
    for run in payload["workflow_runs"]:
        if run.get("event") != "pull_request" or run.get("head_sha") != head:
            continue
        if (run.get("head_repository") or {}).get("full_name") != repo:
            continue
        if run.get("head_branch") != branch:
            continue
        refs = run.get("pull_requests") or []
        if not any(p.get("number") == number for p in refs):
            continue
        if len(refs) != 1:
            raise ValueError("ambiguous PR association")
        path = run.get("path")
        item = items.get(path)
        if not item or item.get("id") != run.get("workflow_id") or run.get("name") != item.get("name"):
            raise ValueError("unreviewed workflow identity: " + str(path))
        old = latest.get(path)
        if old is None or (run["id"], run.get("run_attempt", 1)) > (old["id"], old.get("run_attempt", 1)):
            latest[path] = run
    missing = required - set(latest)
    if missing:
        raise ValueError("missing exact CI: " + ", ".join(sorted(missing)))
    for path, run in latest.items():
        ref = run["pull_requests"][0]
        if (ref.get("head") or {}).get("sha") != head or (ref.get("base") or {}).get("sha") != base:
            raise ValueError("stale base/head: " + path)
        if run.get("status") != "completed" or run.get("conclusion") != "success":
            raise ValueError("CI not successful: " + path)
    return latest
