import copy, runpy, unittest
from pathlib import Path
gate = runpy.run_path(str(Path(__file__).with_name("ci-fast-release-gate.py")))
ROOT, CORE, RUNTIME = (gate[k] for k in ("ROOT", "CORE", "RUNTIME"))

class ExactGateTest(unittest.TestCase):
    def setUp(self):
        self.catalog = {"total_count": len(CORE), "workflows": [
            {"id": i+1, "path": ROOT+p, "name": n, "state": "active"}
            for i, (p, n) in enumerate(CORE.items())]}
        self.items, self.required = gate["inventory"](self.catalog)
        self.runs = [{"id": 100+w["id"], "workflow_id": w["id"], "name": w["name"],
            "path": w["path"], "head_sha": "head", "head_branch": "review/v1.2-test",
            "head_repository": {"full_name": "1sl2tp/0v"}, "event": "pull_request",
            "pull_requests": [{"number": 1, "head": {"sha": "head"}, "base": {"sha": "base"}}],
            "status": "completed", "conclusion": "success"} for w in self.catalog["workflows"]]
    def check(self, runs=None):
        runs = self.runs if runs is None else runs
        return gate["exact_runs"]({"total_count":len(runs),"workflow_runs":runs},
            self.items,self.required,repo="1sl2tp/0v",head="head",
            branch="review/v1.2-test",number=1,base="base")
    def test_all_pass(self):
        self.assertEqual(len(self.check()),len(CORE))
    def test_missing(self):
        with self.assertRaises(ValueError): self.check(self.runs[:-1])
    def test_failed_or_pending_latest(self):
        for status,conclusion in [("completed","failure"),("in_progress",None),("completed","cancelled"),("completed","skipped")]:
            new=copy.deepcopy(self.runs[0]); new.update(id=999,status=status,conclusion=conclusion)
            with self.assertRaises(ValueError): self.check(self.runs+[new])
    def test_stale_base(self):
        self.runs[0]["pull_requests"][0]["base"]["sha"]="old"
        with self.assertRaises(ValueError): self.check()
    def test_wrong_identity(self):
        self.runs[0]["workflow_id"]=999
        with self.assertRaises(ValueError): self.check()
    def test_wrong_head_fork_and_push(self):
        for field,value in [("head_sha","other"),("head_repository",{"full_name":"fork/0v"}),("event","push")]:
            runs=copy.deepcopy(self.runs);runs[0][field]=value
            with self.assertRaises(ValueError):self.check(runs)
    def test_optional_runtime_required_when_registered(self):
        p,n=next(iter(RUNTIME.items()))
        self.catalog["workflows"].append({"id":50,"path":ROOT+p,"name":n,"state":"active"})
        self.catalog["total_count"]+=1
        self.items,self.required=gate["inventory"](self.catalog)
        with self.assertRaises(ValueError): self.check()
    def test_disabled_core(self):
        self.catalog["workflows"][0]["state"]="disabled_manually"
        with self.assertRaises(ValueError):gate["inventory"](self.catalog)
    def test_ambiguous_pr(self):
        self.runs[0]["pull_requests"].append({"number":2})
        with self.assertRaises(ValueError):self.check()
    def test_latest_attempt_same_id(self):
        old=copy.deepcopy(self.runs[0]); old.update(run_attempt=1,conclusion="failure")
        self.runs[0]["run_attempt"]=2
        self.assertEqual(len(self.check([old]+self.runs)),len(CORE))
if __name__=="__main__":unittest.main()
