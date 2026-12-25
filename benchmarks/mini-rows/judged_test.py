"""python3 judged_test.py : made-up rows through the real kits and the real between.py; no simulator."""
import contextlib, io, json, os, re, subprocess, sys, tempfile, unittest
from unittest import mock
import judged
from twice import judged_twice
G = os.path.dirname(os.path.abspath(__file__)); KIT = {"boxes": f"{G}/kit-1017/benchmarks/gate/gate.py", "scroll": f"{G}/kit-985/gate.py"}
CASES = json.load(open(f"{G}/twice-cases.json"))


class Judged(unittest.TestCase):
    def part(self, mode, more, marks, kind="boxes", total=28, damage=None, marksfile=True):
        """(exit, text). more(i, row) is the other side's extra in % for pair i from 1."""
        gate = judged.load(KIT[kind]); names = {"boxes": ["inline", "inline-plain", "mount", "change"], "scroll": ["react-coinlist20hz instr", "react-coinlist20hz mainCpuMs"]}[kind]
        turn = [0]
        def run(cmd, **k):
            i, side = turn[0] // 2 + 1, "base" if (turn[0] % 2 == 0) == (turn[0] // 2 % 2 == 0) else "other"; turn[0] += 1
            return subprocess.CompletedProcess(cmd, 0, json.dumps({n: 1e7 * (1 + ((more(i, n) if self.mode == "compare" else 0) + (i % 3 - 1) * .1 if side == "other" else 0) / 100) for n in names}), "")
        with tempfile.TemporaryDirectory() as f, mock.patch.object(gate.subprocess, "run", run), mock.patch.object(gate, "parse", lambda k, t: json.loads(t)), mock.patch.object(gate, "command", lambda *a: []), \
                mock.patch.object(gate.settings, "check", lambda *a: (["settings: the same on both sides"], True)):
            r = f"{f}/rows"
            for self.mode in ["control", "compare"][: 1 + (mode == "compare")]:
                turn[0] = 0; out = io.StringIO()
                with contextlib.redirect_stdout(out): gate.main(kind, self.mode, f, f, r, total)
                open(f"{r}-{self.mode}.log", "w").write("idle 97 %\n" + out.getvalue())
            if marksfile: json.dump({"load": False, "unknown": False, "why": [f"beside pair {p}" for p in marks.get("pairs", [])], "pairs": [], **marks}, open(f"{r}-{mode}-marks.json", "w"))
            if damage: damage(f"{r}/{kind}-{mode}")
            said = io.StringIO()
            with contextlib.redirect_stdout(said): code = judged.main(KIT[kind], kind, mode, r, f"{r}-{mode}.log")
        return code, said.getvalue()

    def shut(self, got, why, code=2):
        self.assertEqual(got[0], code, got[1]); self.assertIn(why, got[1]); self.assertNotRegex(got[1], r"->|width|\[[+-]")

    def test_no_mark_and_a_mark_that_changes_nothing(self):
        code, said = self.part("compare", lambda i, n: 1, {}); self.assertEqual(code, 0); self.assertEqual(said.count(": ok (no pair is marked)"), 4, said)
        code, said = self.part("compare", lambda i, n: 1, {"pairs": [7]}); self.assertEqual(code, 0); self.assertEqual(said.count("ok (the same verdict without the 1 marked of 28 pairs)"), 4, said); self.assertIn("beside pair 7", said)
        code, said = self.part("compare", lambda i, n: 9, {}); self.assertEqual((code, said.count("ABOVE 3 %"), said.count("ABOVE 1 ms")), (0, 3, 0), said)  # 9 % of 10 ms is below 1 ms

    def test_the_row_in_ms(self):
        code, said = self.part("compare", lambda i, n: 12 if n == "inline" else 0, {}); self.assertEqual(code, 0); self.assertIn("ABOVE 1 ms: back to the audit", said); self.assertEqual(said.count(": ok"), 3)

    def test_a_verdict_that_hangs_on_marked_pairs_shows_no_number(self):  # 9 of 28 pairs high: the range crosses 3 %, without 4 of them it does not
        got = self.part("compare", lambda i, n: (90 if n == "inline" else 9) if i <= 9 else 0, {"pairs": [1, 2, 3, 4]}); self.shut(got, "the verdict is not the same")

    def test_only_the_row_that_differs_is_closed(self):
        code, said = self.part("compare", lambda i, n: (9 if i <= 9 else 0) if n == "mount" else 0, {"pairs": [1, 2, 3, 4]}); self.assertEqual(code, 2); self.assertEqual((said.count("->"), said.count("mount: CANNOT ANSWER")), (3, 1), said)

    def test_too_many_marks_load_and_a_failed_look(self):
        self.shut(self.part("compare", lambda i, n: 1, {"pairs": [1, 2, 3, 4, 5]}), "more than 15 %"); self.assertEqual(self.part("compare", lambda i, n: 1, {"pairs": [1, 2, 3, 4]})[0], 0)
        self.shut(self.part("control", lambda i, n: 1, {"load": True}), "VOID"); self.shut(self.part("compare", lambda i, n: 1, {}, marksfile=False), "a look failed")

    def test_a_control(self):
        code, said = self.part("control", None, {"pairs": [3]}); self.assertEqual((code, said.count(": good (the same")), (0, 4), said); self.assertIn("pairs: 28 are enough", said)

    def test_a_part_that_did_not_end_and_a_raw_file_that_does_not_fit(self):
        self.shut(self.part("compare", lambda i, n: 1, {}, damage=lambda p: os.remove(p + ".json") or open(os.path.dirname(p) + "-compare.log", "w").write("STOP before pair 3\n")), "did not end", 1)
        self.shut(self.part("compare", lambda i, n: 1, {}, damage=lambda p: open(p + ".jsonl", "r+").write('{"pair": 9')) if False else self.part("compare", lambda i, n: 1, {}, damage=lambda p: open(p + ".json", "w").write(json.dumps({"pairs": 28, "dropped": [], "rows": {}}))), "the raw file gives other rows")

    def test_scroll_only_the_judged_row_decides_the_exit(self):
        with mock.patch.dict(os.environ, {"JUDGED": "instr$"}):
            hang = lambda name: lambda i, n: 9 if n.endswith(name) and i <= 9 else 0
            self.assertEqual(self.part("compare", hang("mainCpuMs"), {"pairs": [1, 2, 3, 4]}, "scroll")[0], 0); self.assertEqual(self.part("compare", hang("instr"), {"pairs": [1, 2, 3, 4]}, "scroll")[0], 2)

    def test_the_starts_of_the_standing_services_are_told_by_side(self):  # pair 1 ends with the other side, pair 2 with the base
        for starts, said in (([4, 6], "base 6, other 4\n"), ([7, 4], "base 4, other 7. UNEVEN, to Audit with the verdict\n"), ([5, 0, 4], "base 0, other 9\n"), ([5, 0, 5], "base 0, other 10. UNEVEN"), ([], "base 0, other 0\n")):
            got = self.part("control", None, {"starts": starts}); self.assertEqual(got[0], 0, got[1]); self.assertIn("starts of standing services, no marks: " + said, got[1])

    def test_the_shared_cases(self):
        for c in CASES:
            n = iter(c["answers"]); got = judged_twice({"pairs": c["pairs"], "load": c.get("load", False), "unknown": c.get("unknown", False)}, c["total"], lambda keep: {"answer": c["answers"][0 if keep(c["pairs"][0] if c["pairs"] else 1) else 1]})
            self.assertEqual(got.get("closed"), c.get("closed"), c["name"]); self.assertEqual(got.get("said"), c.get("said"), c["name"])


if __name__ == "__main__": unittest.main()
