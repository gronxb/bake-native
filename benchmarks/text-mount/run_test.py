"""python3 run_test.py"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
import run
import twice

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
        self.assertEqual(run.parse("android-scroll", "text-fits-scroll mainCpuMs=300\n"), {"text-fits-scroll mainCpuMs": 300e6})

    def test_update(self):
        self.assertEqual(run.parse("android-update", "text-wrapped-update updateMs=7.5\n"), {"text-wrapped-update updateMs": 7.5e6})

    def test_remount(self):
        said = "text-label-remount remountMs=9.5\ntext-wrapped-remount remountMs=4\n"
        self.assertEqual(run.parse("android-remount", said), {"text-label-remount remountMs": 9.5e6, "text-wrapped-remount remountMs": 4e6})

    def test_load_and_space_are_read_before_each_pair_and_never_inside_one(self):
        notes, free = [], iter([33000, 31000, 30999])
        looked = run.between_pairs(lambda kind, out: [kind, out], notes.append, 31000, lambda: next(free), lambda: (1.5, 2, 3))
        for side in ("old", "new", "new", "old"):
            self.assertEqual(looked("android-mount", side), ["android-mount", side])
        self.assertEqual(notes, ["pair 0 load 1.50 free 33000 MiB", "pair 1 load 1.50 free 31000 MiB"])
        with self.assertRaisesRegex(SystemExit, "STOPPED before pair 2: 30999 MiB free"):
            looked("android-mount", "old")
        self.assertEqual(notes[2], "pair 2 load 1.50 free 30999 MiB")

    def test_our_own_programs_are_looked_at_before_each_pair(self):
        notes, looks = [], iter(["nothing", "SOMETHING at 14:23:10"])
        looked = run.between_pairs(lambda kind, out: [kind, out], notes.append, 0, lambda: 1, lambda: (1.5, 2, 3), lambda: next(looks))
        for side in ("old", "new", "new", "old"):
            looked("android-mount", side)
        self.assertEqual(notes, ["pair 0 load 1.50 free 1 MiB; nothing", "pair 1 load 1.50 free 1 MiB; SOMETHING at 14:23:10"])

    def test_the_last_look_never_hides_what_broke_a_row_off(self):
        def fails():
            raise SystemExit("STOPPED")

        self.assertEqual(run.last_line(lambda: "SOMETHING at 14:23:10", "nothing"), "SOMETHING at 14:23:10")
        self.assertEqual(run.last_line(fails, ""), "NOT KNOWN what ran beside its end: the last look failed")
        self.assertIn("before that: SOMETHING", run.last_line(fails, "SOMETHING at 14:23:10"))

    def test_with_an_alarm_no_number_is_printed_before_the_decision(self):
        clean, rows = run.CLEAN + "; new processes of known programs: helper at 14:00:00", "+1.25 %"
        self.assertEqual(run.printed(clean, rows, "f.txt", False), f"{clean}\n{rows}")
        self.assertEqual(run.printed("", rows, "f.txt", False), rows)
        for alarm in ("SOMETHING RAN BESIDE IT", "NOT KNOWN what ran beside its end"):
            said = run.printed(alarm, rows, "f.txt", False)
            self.assertTrue(said.startswith(alarm) and "f.txt" in said and "1.25" not in said, said)
            self.assertIn(rows, run.printed(alarm, rows, "f.txt", True))

    def test_the_boxes(self):
        self.assertEqual(run.parse("android-mount", "text-boxes-mount views=1005 firstCommitMs=40\n"), {"text-boxes-mount firstCommitMs": 40e6})
        self.assertEqual(run.parse("android-mount", "text-boxes-mount views=905 firstCommitMs=40\n"), {})
        text = "text-boxes-update updateMs=5\ntext-spans-update updateMs=2.5\n"
        self.assertEqual(run.parse("android-update", text), {"text-boxes-update updateMs": 5e6, "text-spans-update updateMs": 2.5e6})

    def test_a_row_says_the_difference_in_ms_with_its_range(self):
        row = "text-boxes-update updateMs"
        found = run.gate.rows_of([({row: 10e6 + i}, {row: 10.25e6 + i}) for i in range(4)])
        self.assertEqual(found[row]["ms"], [0.25, 0.25, 0.25])
        self.assertIn("10.00 -> 10.25 ms, +0.250 ms [+0.250, +0.250], +2.50 % [", run.gate.line(row, found[row], found[row]))
        apart = run.gate.rows_of([({row: 10e6}, {row: 10e6 + i * 1e5}) for i in range(9)])[row]["ms"]
        self.assertEqual(apart[0], 0.4)
        self.assertTrue(0 <= apart[1] < 0.4 < apart[2] <= 0.8, apart)

    def test_the_pages_of_the_boxes(self):
        said = subprocess.run([sys.executable, "-c", "import run; print(run.MOUNT, run.UPDATE, run.SCROLL)"], capture_output=True, text=True,
                              cwd=os.path.dirname(os.path.abspath(run.__file__)), env=os.environ | {"TEXT_KINDS": "boxes spans"}).stdout
        self.assertEqual(said.strip(), "('text-boxes-mount',) ('text-boxes-update', 'text-spans-update') ()")

    def test_the_marks_are_those_of_beside_mjs(self):
        with open(os.path.join(os.path.dirname(os.path.abspath(run.__file__)), "marks-cases.json"), encoding="utf8") as f:
            for case in json.load(f):
                wanted = {key: case[key] for key in ("pairs", "load", "unknown")}
                self.assertEqual(twice.marks_of(case["looks"]), wanted, case["name"])

    def test_the_verdict_twice_is_that_of_beside_mjs(self):
        with open(os.path.join(os.path.dirname(os.path.abspath(run.__file__)), "twice-cases.json"), encoding="utf8") as f:
            cases = json.load(f)
        for case in cases:
            pairs, answers = case["pairs"], case["answers"]
            found = twice.judged_twice(case, case["total"], lambda keep: {"answer": answers[1 if pairs and not keep(pairs[0]) else 0]})
            self.assertEqual((found.get("closed"), found.get("said")), (case.get("closed"), case.get("said")), case["name"])
        with self.assertRaisesRegex(ValueError, "no pair"):
            twice.judged_twice({"pairs": [0]}, 9, lambda keep: {"answer": "ok"})

    def test_the_kit_takes_the_kinds(self):
        self.assertEqual(run.KINDS, ("ios-mount", "ios-scroll", "android-mount", "android-update", "android-remount", "android-scroll"))


class Problems(unittest.TestCase):
    def test_what_is_missing_is_said_by_name(self):
        with tempfile.TemporaryDirectory() as out:
            said = run.problems("android-mount", [out], {"FLING_JAR": f"{out}/no.jar"})
            for part in (f"{out}/commit is missing", f"{out}/text.apk is missing", "SERIAL is not set", "no.jar is not a file"):
                self.assertTrue(any(part in line for line in said), part)
            self.assertIn("SIM is not set", run.problems("ios-mount", [out], {}))

    def test_a_built_side_misses_nothing(self):
        with tempfile.TemporaryDirectory() as out:
            for file in ("commit", "text.apk", "fling.jar"):
                open(os.path.join(out, file), "w").close()
            said = run.problems("android-mount", [out], {"SERIAL": "s", "FLING_JAR": f"{out}/fling.jar", "LANES": f"{out}/lanes"})
            self.assertEqual([line for line in said if "PATH" not in line], [])


if __name__ == "__main__":
    unittest.main()
