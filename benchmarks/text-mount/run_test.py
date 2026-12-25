"""python3 run_test.py"""
import json
import contextlib
import io
import os
import tempfile
import unittest
import unittest.mock
import run  # first: it tells Python where the gate is
import gate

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
            if action == "starts":
                return f"standing: {' '.join(more[1:])}"
            if action == "changed":
                return "1.0"
            if action == "beside":
                return "2.0\nthe cleaning job" if int(more[1]) in cleaning else "1.0"
            return json.dumps({"pairs": [], "load": False, "unknown": False, "loadFrom": 0, "looks": order.count("look") - 1} | found) if action == "marks" else ""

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
        self.assertEqual(order, ["changed", "look", "run", "run", "beside", "look", "run", "run", "beside", "look", "marks", "starts"])
        self.assertIn("standing: other base", said)
        self.assertEqual(code, 0)
        self.assertIn("THE NUMBERS", said)
        self.assertIn("no pair is marked", said)

    def test_a_run_stops_itself_when_its_time_is_over(self):
        with unittest.mock.patch.dict(os.environ, {"UNTIL": "1"}), self.assertRaisesRegex(SystemExit, "the time is over"):
            self.row("control", lambda pair: 0, {}, pairs=2)
        self.folder = tempfile.mkdtemp(dir=self.folder)
        with unittest.mock.patch.dict(os.environ, {"UNTIL": "99999999999"}):
            self.assertEqual(self.row("control", lambda pair: 0, {}, pairs=2)[0], 0)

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


class Starts(unittest.TestCase):
    """The starts of `main`: one build, a look after each start, and only the unmarked ones count."""

    ROW = "text-fits-scroll mainCpuMs"

    def row(self, found, cleaning=(), wanted=8, dropped=0):
        order, ran = [], []

        def ask(program, script, action, *more):
            order.append(action)
            if action == "changed":
                return "1.0"
            if action == "beside":
                return "2.0\nthe cleaning job" if int(more[1]) in cleaning else "1.0"
            if action == "starts":
                return f"standing: {' '.join(more[1:])}"
            return json.dumps({"pairs": [], "load": False, "unknown": False, "loadFrom": 0, "looks": order.count("look") - 1} | found) if action == "marks" else ""

        def runs(kind, mode, base, other, results, pairs):
            with open(f"{results}/{kind}-{mode}.jsonl", "w") as f:
                for i in range(pairs):
                    for side in ("base", "other"):
                        gate.command(kind, side)
                        order.append("run")
                        ran.append(100 + len(ran))  # start 1 has 100 ms, start 2 has 101 ms
                        f.write(json.dumps({"pair": i, "side": side, "rows": {self.ROW: ran[-1] * 1e6}}) + "\n")
            print("THE TABLE OF TWO SIDES")
            return dropped

        with tempfile.TemporaryDirectory() as folder:
            said = io.StringIO()
            kit = unittest.mock.patch.multiple(run, printed_by=ask, command=lambda kind, out: [kind, out])
            with kit, unittest.mock.patch.multiple(gate, main=runs, command=None, parse=None), unittest.mock.patch.dict(os.environ, {"LANES": "lanes"}):
                with contextlib.redirect_stdout(said):
                    code = run.starts("ios-scroll", "a", folder, str(wanted))
            with open(f"{folder}/ios-scroll-starts.json") as f:
                kept = json.load(f)
        self.assertNotIn("THE TABLE", said.getvalue())
        return code, said.getvalue(), kept, order

    def test_a_look_after_each_start(self):
        code, said, kept, order = self.row({}, wanted=4)
        self.assertEqual(order, ["changed", "look", *["run", "beside", "look"] * 4, "marks", "starts"])
        self.assertEqual((code, kept["used"], kept["closed"]), (0, [1, 2, 3, 4], None))
        self.assertIn(f"{self.ROW}: smallest 100.00 ms", said)
        self.assertIn("standing: main", said)

    def test_a_marked_start_does_not_count(self):
        code, said, kept, _ = self.row({"pairs": [1, 2]}, cleaning=(8,))
        self.assertEqual((code, kept["used"]), (0, [3, 4, 5, 6, 7]))
        self.assertIn(f"{self.ROW}: smallest 102.00 ms", said)
        self.assertIn("5 of 8 starts count, without the marked ones [1, 2, 8]", said)

    def test_four_starts_have_to_stay(self):
        self.assertEqual(self.row({"pairs": [1, 2, 5, 6]})[0], 0)
        code, said, kept, _ = self.row({"pairs": [1, 2, 5, 6]}, cleaning=(8,))
        self.assertEqual(code, 3)
        self.assertIn("only 3 of 8", kept["closed"])
        self.assertNotIn("smallest", said)

    def test_no_start_after_load_counts(self):
        code, said, kept, _ = self.row({"pairs": [6, 7], "load": True, "loadFrom": 6})
        self.assertEqual((code, kept["used"]), (0, [1, 2, 3, 4, 5]))
        self.assertIn("[6, 7, 8] (load ran)", said)
        self.assertEqual(self.row({"pairs": [4, 5], "load": True, "loadFrom": 4})[0], 3)

    def test_a_failed_look_or_start_closes(self):
        self.assertEqual(self.row({"unknown": True})[0], 3)
        self.assertEqual(self.row({}, dropped=1)[0], 1)
        for wanted in (2, 7):
            with self.assertRaisesRegex(SystemExit, "an even number"):
                self.row({}, wanted=wanted)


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
