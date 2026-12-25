"""python3 run_test.py"""
import json
import contextlib
import io
import os
import tempfile
import unittest
import unittest.mock
import gate
import run

IOS = "BAKE_IOS_HYDRATED label=a mode=cold-norrow baked={} viewsBeforeHermes={} viewsCreatedOnAdopt={} adoptedNodes=2003 firstCommitMs=80.500 evalMs=3.0\n"


class Parse(unittest.TestCase):
    def setUp(self):
        run.views.clear()

    def test_first_mount(self):
        self.assertEqual(run.parse("ios-mount", "text-wrapped-mount " + IOS.format("true", 2003, 0)), {"text-wrapped-mount firstCommitMs": 80.5e6})
        self.assertEqual(run.parse("android-mount", "text-fits-mount views=1003 firstCommitMs=61.25\n"), {"text-fits-mount firstCommitMs": 61.25e6})

    def test_a_first_screen_without_all_rows_is_no_time(self):
        for baked, views, adopt in (("false", 2003, 0), ("true", 999, 0), ("true", 2003, 5)):
            self.assertEqual(run.parse("ios-mount", "text-wrapped-mount " + IOS.format(baked, views, adopt)), {})

    def test_two_sides_with_other_views_cannot_answer(self):
        run.parse("android-mount", "text-fits-mount views=1003 firstCommitMs=61\n")
        with self.assertRaises(SystemExit):
            run.parse("android-mount", "text-fits-mount views=1004 firstCommitMs=61\n")

    def test_scroll(self):
        line = "text-fits-scroll GATE_SCROLL steps={} distance={} mainCpuMs=210.5 commits={} hostCalls=9\n"
        self.assertEqual(run.parse("ios-scroll", line.format(480, 9600, 7)), {"text-fits-scroll mainCpuMs": 210.5e6})
        for wrong in ((479, 9600, 7), (480, 9000, 7), (480, 9600, 0)):
            self.assertEqual(run.parse("ios-scroll", line.format(*wrong)), {})
        self.assertEqual(run.parse("android-scroll", "text-fits-scroll mainCpuMs=300 rows=31,30 texts=22\n"), {"text-fits-scroll mainCpuMs": 300e6})

    def test_update(self):
        self.assertEqual(run.parse("android-update", "text-wrapped-update updateMs=7.5\n"), {"text-wrapped-update updateMs": 7.5e6})

    def test_the_kit_takes_the_kinds(self):
        self.assertEqual(run.KINDS, ("ios-mount", "ios-scroll", "android-mount", "android-update", "android-scroll", "core-visit"))

    def test_core_visit(self):
        self.assertEqual(run.parse("core-visit", "\ntext-fits-visit visitNs=310.50 stepNs=9000.0\n"), {"text-fits-visit visitNs": 310.5, "text-fits-visit stepNs": 9000.0})
        self.assertEqual(run.problems("core-visit", ["none"], {"LANES": __file__}), ["none/commit is missing: run core.mjs build", "none/text-visit is missing: run core.mjs build"])


class Keep(unittest.TestCase):
    def test_only_the_rows_of_the_texts_stay(self):
        with tempfile.TemporaryDirectory() as folder:
            rows = {"text-fits-mount firstCommitMs": {"low": 1}, "text-address-mount firstCommitMs": {"low": 2}}
            with open(f"{folder}/ios-mount-control.json", "w") as f:
                json.dump({"pairs": 12, "dropped": [], "rows": rows}, f)
            with open(f"{folder}/ios-mount-control-twice.json", "w") as f:
                json.dump({"closed": None}, f)
            before, run.TEXTS = run.TEXTS, ["address"]
            try:
                run.keep(folder, f"{folder}/new")
            finally:
                run.TEXTS = before
            with open(f"{folder}/new/ios-mount-control.json") as f:
                self.assertEqual(json.load(f), {"pairs": 12, "dropped": [], "rows": {"text-address-mount firstCommitMs": {"low": 2}}})
            self.assertTrue(os.path.exists(f"{folder}/new/ios-mount-control-twice.json"))


class Beside(unittest.TestCase):
    """A run of the whole program, with stand-ins for the gate's runs and for the looks."""

    ROW = "text-address-mount firstCommitMs"

    def row(self, mode, change, found, cleaning=(), pairs=20):
        """(exit status, what is printed, the calls in their order). `change`: % of the second side for a pair. `found`: the marks of beside.mjs."""
        order = []

        def ask(program, script, action, *more):
            order.append(action)
            if action == "changed":
                return "1.0"
            if action == "beside":
                return "2.0\nthe cleaning job" if int(more[1]) in cleaning else "1.0"
            return json.dumps({"pairs": [], "load": False, "unknown": False, "looks": order.count("look") - 1} | found) if action == "marks" else ""

        def runs(kind, mode, base, other, results, wanted):
            good = []
            with open(f"{results}/{kind}-{mode}.jsonl", "w") as f:
                for i in range(int(wanted)):
                    times = {}
                    for side in ("base", "other")[:: 1 if i % 2 == 0 else -1]:
                        gate.command(kind, side)
                        order.append("run")
                        times[side] = {self.ROW: 100e6 * (1 + (change(i + 1) / 100 if side == "other" else 0))}
                        f.write(json.dumps({"pair": i, "side": side, "rows": times[side]}) + "\n")
                    good.append((times["base"], times["other"]))
            with open(f"{results}/{kind}-{mode}.json", "w") as f:
                json.dump({"pairs": int(wanted), "dropped": [], "rows": gate.rows_of(good)}, f)
            print("THE NUMBERS")
            return 0

        said = io.StringIO()
        kit = unittest.mock.patch.multiple(run, printed_by=ask, command=lambda kind, out: [kind, out])
        with kit, unittest.mock.patch.multiple(gate, main=runs, command=None, parse=None), unittest.mock.patch.dict(os.environ, {"LANES": "lanes"}):
            with contextlib.redirect_stdout(said):
                code = run.main("ios-mount", mode, "a", "b", self.folder, str(pairs))
        return code, said.getvalue(), order

    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name

    def test_a_look_after_each_pair_and_never_inside_one(self):
        code, said, order = self.row("control", lambda pair: 0, {}, pairs=2)
        self.assertEqual(order, ["changed", "look", "run", "run", "beside", "look", "run", "run", "beside", "look", "marks"])
        self.assertEqual(code, 0)
        self.assertIn("THE NUMBERS", said)
        self.assertIn("no pair is marked", said)

    def test_load_of_ours_closes_the_row_and_no_number_is_seen(self):
        code, said, _ = self.row("control", lambda pair: 0, {"load": True, "pairs": [3]})
        self.assertEqual(code, 3)
        self.assertIn("VOID", said)
        self.assertNotIn("THE NUMBERS", said)
        with self.assertRaisesRegex(SystemExit, "the control is closed"):
            self.row("compare", lambda pair: 0, {})

    def test_the_cleaning_job_marks_its_pair_too(self):
        code, said, _ = self.row("control", lambda pair: 0, {"pairs": [3, 4]}, cleaning=(9,))
        self.assertEqual(code, 0)
        self.assertIn("without the 3 marked of 20 pairs", said)
        self.folder = tempfile.mkdtemp(dir=self.folder)
        self.assertEqual(self.row("control", lambda pair: 0, {"pairs": [3, 4, 5]}, cleaning=(9,))[0], 3)  # 4 of 20 are more than 15 %

    def test_the_comparison_says_the_time_of_one_text(self):
        self.assertEqual(self.row("control", lambda pair: 0, {})[0], 0)
        code, said, _ = self.row("compare", lambda pair: 5, {})
        self.assertEqual(code, 4)
        # 5 % of 100 ms for 500 texts
        self.assertIn(f"{self.ROW}: +10.00 µs for each text [+10.00, +10.00]", said)

    def test_marked_pairs_that_change_the_verdict_close_the_row(self):
        self.assertEqual(self.row("control", lambda pair: 0, {})[0], 0)
        # 7 of 20 slow pairs reach above 3 %, 4 of 17 do not.
        code, said, _ = self.row("compare", lambda pair: 4 if pair <= 7 else 0, {"pairs": [1, 2, 3]})
        self.assertEqual(code, 3)
        self.assertIn("the verdict is not the same", said)
        self.assertNotIn("THE NUMBERS", said)


class Problems(unittest.TestCase):
    def test_what_is_missing_is_said_by_name(self):
        with tempfile.TemporaryDirectory() as out:
            said = run.problems("android-mount", [out], {"FLING_JAR": f"{out}/no.jar"})
            for part in (f"{out}/commit is missing", f"{out}/text.apk is missing", "SERIAL is not set", "no.jar is not a file"):
                self.assertTrue(any(part in line for line in said), part)
            said = run.problems("ios-mount", [out], {})
            self.assertIn("SIM is not set", said)
            self.assertIn("LANES is not a file: the list of the lanes, see beside.mjs", said)

    def test_a_built_side_misses_nothing(self):
        with tempfile.TemporaryDirectory() as out:
            for file in ("commit", "text.apk", "fling.jar", "lanes"):
                open(os.path.join(out, file), "w").close()
            said = run.problems("android-mount", [out], {"SERIAL": "s", "FLING_JAR": f"{out}/fling.jar", "LANES": f"{out}/lanes"})
            self.assertEqual([line for line in said if "PATH" not in line], [])


if __name__ == "__main__":
    unittest.main()
