import pathlib, plistlib, tempfile, unittest
from unittest import mock

import settings

CLEAN = {f"program/{k}": "no" for k in settings.WATCH}


class Settings(unittest.TestCase):
    def run_check(self, a, b, programs=(CLEAN, CLEAN)):
        with tempfile.TemporaryDirectory() as t:
            for side, run in (("a", a), ("b", b)):
                p = pathlib.Path(t) / side / "ios/Build/Products/Release"
                (p / "BakeNativeKitTests.xctest").mkdir(parents=True)
                (p / "BakeNativeKitTests.xctest/BakeNativeKitTests").write_text("")
                (p.parent / "x.xctestrun").write_bytes(plistlib.dumps({"T": run}))
            with mock.patch.object(settings, "watched", side_effect=list(programs)):
                return settings.check(f"{t}/a", f"{t}/b", "ios")

    def test_equal_settings_start(self):
        text, ok = self.run_check({"EnvironmentVariables": {"A": "1"}}, {"EnvironmentVariables": {"A": "1"}})
        self.assertTrue(ok)
        self.assertEqual(text[-1], "settings: the same on both sides")

    def test_any_other_setting_stops(self):
        for change in ({"EnvironmentVariables": {"A": "1", "MallocScribble": "1"}}, {"EnvironmentVariables": {"A": "2"}}, {"EnvironmentVariables": {}},
                       {"EnvironmentVariables": {"A": "1"}, "CommandLineArguments": ["-x"]}, {"EnvironmentVariables": {"A": "1"}, "NewSwitch": True}):
            with self.subTest(change):
                text, ok = self.run_check({"EnvironmentVariables": {"A": "1"}}, change)
                self.assertFalse(ok)
                self.assertEqual(text[-1], "NOT STARTED: settings")
                self.assertTrue(any(l.startswith("SETTINGS DIFFER") for l in text))

    def test_the_folder_of_the_checkout_may_differ(self):
        self.assertTrue(self.run_check({"BlueprintProviderRelativePath": "base"}, {"BlueprintProviderRelativePath": "main"})[1])

    def test_a_watched_program_stops_even_on_both_sides(self):
        on = CLEAN | {"program/code coverage": "yes"}
        self.assertFalse(self.run_check({}, {}, (on, on))[1])
        self.assertFalse(self.run_check({}, {}, (CLEAN, on))[1])


if __name__ == "__main__":
    unittest.main()
