#!/usr/bin/python3
"""python3 cleaned_test.py : made-up clocks and made-up files. It never touches the real log."""
import builtins, os, subprocess, sys, tempfile, unittest
from unittest import mock
import cleaned

T = 1_000_000.0  # s, when the row asks
MIN = 60


class Clock:
    """A machine whose log changes at `runs`; the clock moves only when somebody sleeps."""

    def __init__(self, last, *runs, gone=None):
        self.t, self.last, self.runs, self.gone = T, last, runs, gone

    def now(self):
        return self.t

    def sleep(self, s):
        self.t += s

    def read(self, _):
        return None if self.gone and self.t >= self.gone else max([self.last, *(r for r in self.runs if r <= self.t)])

    def wait(self, minutes):
        said = cleaned.wait(minutes * MIN, "x", self.now, self.sleep, self.read)
        return said, (self.t - T) / MIN


class Wait(unittest.TestCase):
    def test_a_part_that_fits_starts_now(self):
        said, waited = Clock(T - 5 * MIN).wait(20)
        self.assertEqual(waited, 0); self.assertIn("fits before the next run", said)

    def test_the_edge_of_what_fits(self):
        self.assertEqual(Clock(T - 5 * MIN, T + 25 * MIN).wait(23)[1], 0)
        self.assertGreater(Clock(T - 5 * MIN, T + 25 * MIN).wait(23.1)[1], 25)

    def test_else_it_starts_just_after_the_last_line_of_the_next_run(self):
        run = T + 10 * MIN  # three lines, 40 s apart
        said, waited = Clock(T - 20 * MIN, run, run + 40, run + 80).wait(15)
        self.assertGreaterEqual(waited * MIN, 10 * MIN + 80 + cleaned.SETTLED); self.assertLess(waited * MIN, 10 * MIN + 80 + cleaned.SETTLED + 6)
        self.assertIn("starts just after it", said)

    def test_a_run_that_does_not_come_ends_the_wait_after_35_minutes(self):
        said, waited = Clock(T - 20 * MIN).wait(15)
        self.assertEqual(waited, 35); self.assertIn("starts anyway", said)

    def test_a_job_that_never_stops_writing_ends_the_wait_too(self):
        said, waited = Clock(T - 20 * MIN, *(T + 30 * i for i in range(1, 200))).wait(15)
        self.assertEqual(waited, 35); self.assertIn("starts anyway", said)

    def test_no_wait_where_it_cannot_help(self):
        self.assertEqual(Clock(T - 20 * MIN, T + 10 * MIN).wait(28)[1], 0)  # longer than the gap between two runs
        said, waited = Clock(T - 36 * MIN).wait(15)  # an old log: no next run can be expected
        self.assertEqual(waited, 0); self.assertIn("nobody can say", said)

    def test_a_file_that_cannot_be_read_is_not_known_and_nothing_waits(self):
        self.assertEqual(cleaned.wait(900, None), "the owner's cleaning job: not known, no wait")
        said, waited = Clock(T - 20 * MIN, gone=T + 5 * MIN).wait(15)
        self.assertEqual(waited, 5); self.assertIn("not known", said)


class Beside(unittest.TestCase):
    def test_only_a_changed_time_marks_the_pair(self):
        self.assertEqual(cleaned.beside(T, 3, "x", lambda _: T), (T, ""))
        seen, mark = cleaned.beside(T, 3, "x", lambda _: T + 9)
        self.assertEqual(seen, T + 9); self.assertIn("beside pair 3", mark)

    def test_not_known_is_said_once(self):
        self.assertEqual(cleaned.beside(T, 3, "x", lambda _: None), (None, "the owner's cleaning job: not known any more"))
        self.assertEqual(cleaned.beside(None, 4, "x", lambda _: None), (None, ""))


class Files(unittest.TestCase):
    def test_only_the_change_time_is_read(self):
        class Stat:
            st_mtime = T
            def __getattr__(self, name): raise AssertionError(f"{name} was read")
        with mock.patch.object(builtins, "open", side_effect=AssertionError("opened")), mock.patch.object(os, "listdir", side_effect=AssertionError("listed")), \
                mock.patch.object(os, "scandir", side_effect=AssertionError("listed")), mock.patch.object(os, "stat", return_value=Stat()) as stat:
            self.assertEqual(cleaned.changed("/a/log"), T); stat.assert_called_once_with("/a/log")

    def test_the_commands(self):
        with tempfile.TemporaryDirectory() as folder:
            log, me = os.path.join(folder, "secret-name"), os.path.join(os.path.dirname(os.path.abspath(__file__)), "cleaned.py")
            def run(*args, **env):
                r = subprocess.run([sys.executable, me, *args], capture_output=True, text=True, env={**os.environ, "HOME": folder, **env})
                self.assertEqual(r.returncode, 0, r.stderr); self.assertNotIn("secret-name", r.stdout + r.stderr); return r.stdout.splitlines()
            self.assertEqual(run("changed", "--log", log), ["unknown"])
            self.assertEqual(run("wait", "15"), ["the owner's cleaning job: not known, no wait"])  # no local file, no argument
            open(log, "w").close(); os.utime(log, (T, T))
            before = run("changed", "--log", log); self.assertEqual(before, [repr(T)])
            self.assertEqual(run("beside", before[0], "2", "--log", log), before)
            os.utime(log, (T + 7.25, T + 7.25)); after = run("beside", before[0], "2", "--log", log)
            self.assertEqual(after[0], repr(T + 7.25)); self.assertIn("beside pair 2", after[1])
            os.utime(log, ns=(0, 1766727292_767807000)); odd = run("changed", "--log", log)  # a time that ms and back again would change
            self.assertEqual(run("beside", odd[0], "2", "--log", log), odd); os.utime(log, (T + 7.25, T + 7.25))
            os.makedirs(os.path.join(folder, ".bench-host"))
            with open(os.path.join(folder, ".bench-host", "cleaning-log"), "w") as f: f.write(log + "\n")
            self.assertEqual(run("changed"), [after[0]])


if __name__ == "__main__":
    unittest.main()
