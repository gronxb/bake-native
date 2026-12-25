import gzip, pathlib, plistlib, tempfile, unittest
from unittest import mock

import settings

CLEAN = {f"program/{k}": "no" for k in settings.WATCH}


class Settings(unittest.TestCase):
    def run_check(self, a, b, programs=(CLEAN, CLEAN), flags=("-O", "-O"), rust=("opt-level = 3", "opt-level = 3")):
        with tempfile.TemporaryDirectory() as t:
            for i, (side, run) in enumerate((("a", a), ("b", b))):
                p = pathlib.Path(t) / side / "ios/Build/Products/Release"
                (p / "BakeNativeKitTests.xctest").mkdir(parents=True)
                (p / "BakeNativeKitTests.xctest/BakeNativeKitTests").write_text("")
                if flags[i]:
                    logs = pathlib.Path(t) / side / "ios/Logs/Build"
                    logs.mkdir(parents=True)
                    line = f"    builtin-Swift-Compilation -- /x/swiftc -module-name Kit {flags[i]} -I/{side}/include -working-directory /co/{side}"
                    (logs / "1.xcactivitylog").write_bytes(gzip.compress(f"note\r{line}\r".encode()))
                (pathlib.Path(t) / side / "ios.rust").write_text(rust[i] + "\n")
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

    def test_another_build_stops(self):
        for change in ({"flags": ("-O", "-Osize")}, {"flags": ("-O", "-O -DTRACE")}, {"flags": ("-O", "-O -enable-testing")}, {"rust": ("opt-level = 3", "opt-level = 2")}):
            with self.subTest(change):
                text, ok = self.run_check({}, {}, **change)
                self.assertFalse(ok)
                self.assertEqual(len([l for l in text if l.startswith("SETTINGS DIFFER")]) >= 1, True)

    def test_code_without_optimisation_stops_even_on_both_sides(self):
        self.assertFalse(self.run_check({}, {}, flags=("-Onone", "-Onone"))[1])

    def test_a_build_without_its_log_stops(self):
        with self.assertRaises(SystemExit):
            self.run_check({}, {}, flags=("-O", ""))

    def test_a_watched_program_stops_even_on_both_sides(self):
        on = CLEAN | {"program/code coverage": "yes"}
        self.assertFalse(self.run_check({}, {}, (on, on))[1])
        self.assertFalse(self.run_check({}, {}, (CLEAN, on))[1])

    def test_the_mock_host_is_named(self):
        with tempfile.TemporaryDirectory() as t:
            for side, text in (("a", "fn go() {}\n"), ("b", "fn go() {}\n"), ("c", "fn go() { walk() }\n")):
                (pathlib.Path(t) / side / "mock").mkdir(parents=True)
                (pathlib.Path(t) / side / "mock/mock.rs").write_text(text)
            self.assertEqual(len(settings.mocks(f"{t}/a", f"{t}/b")), 1)
            other = settings.mocks(f"{t}/a", f"{t}/c")
            self.assertTrue(other[0].startswith("MOCK HOST DIFFERS"))
            self.assertIn("  mock.rs: +fn go() { walk() }", other)
            with self.assertRaises(SystemExit):
                settings.mocks(f"{t}/a", f"{t}/none")


if __name__ == "__main__":
    unittest.main()
