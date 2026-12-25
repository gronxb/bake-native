"""python3 between_test.py : between.py around a made-up kit of 4 pairs. The look is made up, or b015's real one with a lane's file of ours. No simulator, no real path."""
import json, os, subprocess, sys, tempfile, unittest
G = os.path.dirname(os.path.abspath(__file__))
KIT = """import os, sys, json, subprocess
def command(kind, out): return ["true"]
def main(kind, mode, base, other, results, pairs):
    for i in range(int(pairs)):
        for side in "ab": command(kind, base); open(os.environ["ORDER"], "a").write(f"{i + 1}{side}\\n"); act(i + 1, side)
    return 0
def act(pair, side):
    if f"{pair}{side}" == os.environ.get("TOUCH"): os.utime(os.environ["TOUCHED"], (1, 1))
    if f"{pair}{side}" == os.environ.get("START"): act.other = subprocess.Popen(["bash", "-c", 'exec -a "$0" sleep 3', os.environ["PROGRAM"]], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
"""
FAKE = """import json, os, sys
state, plan = sys.argv[1], json.loads(os.environ["PLAN"]); s = json.load(open(state)) if os.path.exists(state) else {"looks": [], "n": 0}
open(os.environ["ORDER"], "a").write("look\\n"); n = int(open(state + ".n").read()) if os.path.exists(state + ".n") else 0; open(state + ".n", "w").write(str(n + 1))
found = plan[n]
if found == "fail": sys.exit(1)
if n: s["looks"].append(found)
json.dump(s, open(state, "w")); print("said")
"""
S = {"process": "simctl", "listed": False, "service": "service 1"}
P, B, L, OK = {"process": "codex", "listed": False}, {"process": "cargo", "listed": False, "load": True}, {"lane": "a"}, {"process": "ps", "listed": True}


class Between(unittest.TestCase):
    def go(self, plan=None, **env):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as d:
            for n, t in (("gate.py", KIT), ("fake.py", FAKE), ("order", ""), ("lane", "x"), ("job", "x")): open(f"{d}/{n}", "w").write(t)
            open(f"{d}/lanes", "w").write(f"own {d}/lane\n"); open(f"{d}/path", "w").write(f"{d}/job\n")
            e = os.environ | {"ORDER": f"{d}/order", "QUIET": f"{d}/quiet", "LANES": f"{d}/lanes", "DISK_LIMIT_GB": "1", "TOUCHED": f"{d}/{env.pop('FILE', 'lane')}", "JOB_PATH": f"{d}/path"} | env
            if plan is not None: e |= {"PLAN": json.dumps(plan), "LOOK": json.dumps([sys.executable, f"{d}/fake.py"])}
            code = f"import sys, runpy; sys.path[:0] = ['/Volumes/SSD_2TB/.tmp/own/benchmarks/host-check', {G!r}]; import cleaned; cleaned.log_path = lambda *a: {d + '/job'!r}; sys.argv = ['between.py', {d + '/gate.py'!r}, 'boxes', 'compare', 'a', 'b', {d + '/rows'!r}, '4']; runpy.run_path({G + '/between.py'!r}, run_name='__main__')"
            r = subprocess.run([sys.executable, "-B", "-W", "ignore", "-c", code], capture_output=True, text=True, env=e)
            marks = json.load(open(f"{d}/rows-compare-marks.json")) if os.path.exists(f"{d}/rows-compare-marks.json") else None
            return r.returncode, marks, open(f"{d}/order").read().split(), r.stderr

    def marks(self, plan, **env):
        code, m, _, err = self.go(plan, **env); self.assertEqual(code, 0, err); return m

    def test_it_looks_before_after_and_between_and_never_inside_a_pair(self):
        code, m, order, err = self.go([[]] * 5); self.assertEqual(code, 0, err)
        self.assertEqual(order, ["look", "1a", "1b", "look", "2a", "2b", "look", "3a", "3b", "look", "4a", "4b", "look"])
        self.assertEqual(m, {"pairs": [], "load": False, "unknown": False, "why": [], "starts": [0, 0, 0, 0]})

    def test_a_process_marks_two_pairs_a_lane_one_a_listed_one_none(self):
        m = self.marks([[], [], [P], [], []]); self.assertEqual(m["pairs"], [2, 3]); self.assertEqual(m["why"], ["after pair 2: codex"])
        self.assertEqual(self.marks([[], [], [L], [OK], []])["pairs"], [2]); self.assertEqual(self.marks([[], [], [], [], [P]])["pairs"], [4])

    def test_a_start_of_a_standing_service_is_counted_and_marks_nothing(self):
        m = self.marks([[], [], [S, S], [], [S]]); self.assertEqual((m["pairs"], m["why"], m["starts"]), ([], [], [0, 2, 0, 1])); self.assertFalse(m["load"] or m["unknown"])

    def test_the_same_program_with_an_unknown_parent_or_a_lane_marks_as_always(self):
        m = self.marks([[], [], [S, {"process": "simctl", "listed": False}], [], []]); self.assertEqual((m["pairs"], m["why"]), ([2, 3], ["after pair 2: simctl"]))
        self.assertEqual(self.marks([[], [], [S, L], [], []])["pairs"], [2]); m = self.marks([[], [], [S | {"load": True}], [], []]); self.assertTrue(m["load"]); self.assertEqual(m["pairs"], [2, 3])

    def test_load_and_a_failed_look_close_the_row(self):
        m = self.marks([[], [], [], [], [B]]); self.assertTrue(m["load"]); self.assertIn("cargo", m["why"][0])
        for plan in ([[], [], "fail", [], []], [[], [], [], [], "fail"]):
            m = self.marks(plan); self.assertTrue(m["unknown"]); self.assertFalse(m["load"])

    def test_no_row_without_a_first_look(self):
        code, m, order, err = self.go(["fail"]); self.assertNotEqual(code, 0); self.assertEqual(order, ["look"]); self.assertIsNone(m); self.assertIn("NOT STARTED", err)

    def test_the_cleaning_job_marks_beside_the_looks(self):
        for pair in (1, 4):
            m = self.marks([[], [L], [], [], []], TOUCH=f"{pair}b", FILE="job"); self.assertEqual(m["pairs"], sorted({1, pair})); self.assertFalse(m["load"] or m["unknown"])

    def test_the_real_look_sees_a_lane_that_wakes(self):
        m = self.marks(None, TOUCH="3a"); self.assertIn(3, m["pairs"]); self.assertTrue(any("lane own" in w for w in m["why"]), m)

    def test_the_real_look_and_the_real_list_a_second_simulator_voids_the_first_ones_programs_do_not(self):
        m = self.marks(None, START="3a", PROGRAM="launchd_sim"); self.assertTrue(m["load"], m); self.assertTrue(any(w.startswith("after pair 3: ") and "launchd_sim" in w for w in m["why"]), m)
        from twice import closed_by; self.assertTrue(closed_by(m, 4).startswith("VOID"))
        root = "Library/Developer/CoreSimulator/Profiles/Runtimes/iOS 26.4.simruntime/Contents/Resources/RuntimeRoot"
        for program, marked in ((f"/Library/Developer/CoreSimulator/Volumes/iOS_1/{root}/usr/libexec/new-daemon", False), (f"/private/var/run/x/mnt/iOS_2/{root}/new-daemon", False), ("/Users/u/bin/new-daemon", True)):
            m = self.marks(None, START="3a", PROGRAM=program); self.assertFalse(m["load"], m); self.assertEqual(any("new-daemon" in w for w in m["why"]), marked, m)


class Proof(unittest.TestCase):
    def go(self, plan):
        with tempfile.TemporaryDirectory(dir=os.environ.get("TMPDIR")) as d:
            open(f"{d}/fake.py", "w").write(FAKE)
            code = f"""import sys; sys.path.insert(0, {G!r}); import scrolldiag985 as s, subprocess
real = subprocess.run
class R: stdout = stderr = ''; returncode = 0
s.subprocess = type('S', (), {{'run': staticmethod(lambda *a, **k: R)}}); s.between.JOB = None
s.read = lambda text: {{p: dict.fromkeys(('instr', 'cpuMs', 'slowInstr', 'commits', 'hostCalls', 'plantMs', 'plantInstr'), 4242) for p in s.PAGES}}
s.main('out', {d + '/raw.jsonl'!r}, 4)"""
            e = os.environ | {"ORDER": f"{d}/order", "QUIET": f"{d}/quiet", "DISK_LIMIT_GB": "1", "PLAN": json.dumps(plan), "LOOK": json.dumps([sys.executable, f"{d}/fake.py"])}
            r = subprocess.run([sys.executable, "-B", "-W", "ignore", "-c", code], capture_output=True, text=True, env=e); return r.returncode, r.stdout + r.stderr

    def test_a_build_beside_the_proof_shows_no_number_and_a_mark_is_told(self):
        code, text = self.go([[], [], [P], [], []]); self.assertEqual(code, 0, text); self.assertIn("marked rounds: [2, 3]", text); self.assertIn("4242", text)
        for plan in ([[], [], [], [], [B]], [[], "fail", [], [], []]):
            code, text = self.go(plan); self.assertEqual(code, 1); self.assertIn("does not count", text); self.assertNotIn("4242", text)


if __name__ == "__main__": unittest.main()
