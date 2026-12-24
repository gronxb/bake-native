"""python3 run_test.py"""
import unittest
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
        self.assertEqual(run.parse("android-scroll", "text-fits-scroll mainCpuMs=300\n"), {"text-fits-scroll mainCpuMs": 300e6})

    def test_update(self):
        self.assertEqual(run.parse("android-update", "text-wrapped-update updateMs=7.5\n"), {"text-wrapped-update updateMs": 7.5e6})

    def test_the_kit_takes_the_kinds(self):
        self.assertEqual(run.KINDS, ("ios-mount", "ios-scroll", "android-mount", "android-update", "android-scroll"))


if __name__ == "__main__":
    unittest.main()
