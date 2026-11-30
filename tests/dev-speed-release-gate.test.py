"""Offline tests of the exact inline release policy; never invoke GitHub or deployment."""
import ast, copy, pathlib, textwrap, unittest

root = pathlib.Path(__file__).resolve().parents[1]
workflow = (root / '.github/workflows/verified-release.yml').read_text()
script = textwrap.dedent(workflow.split("          python - <<'PY'\n", 1)[1].split("\n          PY", 1)[0])
tree = ast.parse(script)
scope = {'repo': '1sl2tp/0v'}
wanted = {'required_workflows', 'release_checks', 'protected_part', 'strict_rule_ok'}
nodes = [n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name in wanted]
nodes += [n for n in tree.body if isinstance(n, ast.Assign) and any(isinstance(t, ast.Name) and t.id == 'trusted' for t in n.targets)]
assert len(nodes) == 5
exec(compile(ast.Module(body=nodes, type_ignores=[]), '<release-policy>', 'exec'), scope)
checks, required, protected, strict = (scope[k] for k in ('release_checks', 'required_workflows', 'protected_part', 'strict_rule_ok'))
trusted = scope['trusted']
HEAD, BASE, BRANCH, RID = 'a'*40, 'b'*40, 'review/v13.294-fixture', 1469682755
PR = 999
ALL = required({'index.html'})

def run(wid, **override):
    r = dict(workflow_id=wid, path=trusted[wid], event='pull_request', head_sha=HEAD, head_branch=BRANCH,
             repository={'full_name':'1sl2tp/0v'}, head_repository={'full_name':'1sl2tp/0v'},
             run_number=1, run_attempt=1, id=wid, status='completed', conclusion='success',
             pull_requests=[{'number': PR, 'head': {'ref': BRANCH, 'sha': HEAD, 'repo': {'id': RID}},
                             'base': {'ref':'main', 'sha':BASE, 'repo':{'id':RID}}}])
    r.update(override)
    return r

def check(runs, needed=ALL, total=None, base=BASE, head=HEAD):
    return checks({'total_count':len(runs) if total is None else total,'workflow_runs':runs},head,base,PR,BRANCH,RID,needed)[0]

class ReleaseGate(unittest.TestCase):
    def setUp(self):
        self.runs=[run(w) for w in sorted(ALL)]
    def test_success(self):
        self.assertTrue(check(self.runs))
    def test_required_scope(self):
        self.assertEqual(len(ALL),5)
        self.assertEqual(required({'RULES.md'}),{429232143,429904975})
        self.assertTrue(check([run(w) for w in required({'RULES.md'})],required({'RULES.md'})))
    def test_missing_each(self):
        for i in range(len(self.runs)):
            self.assertFalse(check(self.runs[:i]+self.runs[i+1:]))
    def test_failure_pending_cancelled_skipped(self):
        for status,conclusion in [('completed','failure'),('in_progress',None),('completed','cancelled'),('completed','skipped'),('completed','neutral')]:
            with self.subTest(status=status,conclusion=conclusion):
                self.assertFalse(check([dict(self.runs[0],status=status,conclusion=conclusion),*self.runs[1:]]))
    def test_old_head_and_push(self):
        for extra in ({'head_sha':'c'*40},{'event':'push'}):
            self.assertFalse(check([dict(self.runs[0],**extra),*self.runs[1:]]))
    def test_base_moved(self):
        self.assertFalse(check(self.runs,base='d'*40))
    def test_newer_wrong_base_blocks_old_pass(self):
        newest=copy.deepcopy(self.runs[0]); newest['run_number']=2; newest['pull_requests'][0]['base']['sha']='d'*40
        self.assertFalse(check(self.runs+[newest]))
    def test_latest_failed_attempt_blocks(self):
        self.assertFalse(check(self.runs+[dict(self.runs[0],run_attempt=2,conclusion='failure')]))
    def test_latest_success_attempt_recovers(self):
        self.assertTrue(check([dict(self.runs[0],conclusion='failure'),*self.runs[1:],dict(self.runs[0],run_attempt=2)]))
    def test_missing_pr_identity(self):
        self.assertFalse(check([dict(self.runs[0],pull_requests=[]),*self.runs[1:]]))
    def test_wrong_pr(self):
        changed=copy.deepcopy(self.runs); changed[0]['pull_requests'][0]['number']=PR+1
        self.assertFalse(check(changed))
    def test_incomplete_pagination(self):
        self.assertFalse(check(self.runs,total=len(self.runs)+1))
    def test_unknown_workflow(self):
        self.assertFalse(check(self.runs+[dict(self.runs[0],workflow_id=999,path='unknown.yml')]))
    def test_kb_missing_or_duplicate(self):
        self.assertEqual(protected('aSTARTxENDz','START','END'),'STARTx')
        for s in ['END','STARTx','STARTxSTARTEND']:
            with self.assertRaises(ValueError): protected(s,'START','END')
    def test_strict_required_checks(self):
        good={'type':'required_status_checks','parameters':{'strict_required_status_checks_policy':True,'required_status_checks':[{'context':'audit'},{'context':'postgres-fixture'}]}}
        self.assertTrue(strict([good]))
        self.assertFalse(strict([]))
        bad=copy.deepcopy(good); bad['parameters']['strict_required_status_checks_policy']=False
        self.assertFalse(strict([bad]))
        bad=copy.deepcopy(good); bad['parameters']['required_status_checks'].pop()
        self.assertFalse(strict([bad]))

if __name__ == '__main__': unittest.main(verbosity=2)
