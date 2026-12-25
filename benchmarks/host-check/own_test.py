#!/usr/bin/python3
"""python3 own_test.py : made-up machines, and one real process of ours that nobody expects. Ends only the processes it started itself."""
import os, subprocess, sys, tempfile, unittest
import own

SLOT = "/Applications/Xcode.app/Contents/Python.app/Contents/MacOS/Python /Users/u/.bake-slots/slot "
SNAP = "/bin/zsh -c source /Users/u/.claude/shell-snapshots/s.sh 2>/dev/null || true && eval '%s'"
U1, U2 = "00000000-1111-4000-8000-000000000001", "00000000-1111-4000-8000-000000000002"
SIM = "launchd_sim /Users/u/Library/Developer/CoreSimulator/Devices/%s/data/var/run/launchd_bootstrap.plist"
MACHINE = [  # pid, parent, age, command
    (10, 1, 90000, "/Applications/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta) --require x"),
    (11, 10, 9000, "claude --output-format stream-json --verbose"), (12, 11, 9000, "node tests/e2e/mcp.ts"),
    (13, 12, 9000, "/u/node /w/node_modules/e2e/dist/cli/bin.js mcp --config /w/e2e.config.ts"),
    (14, 11, 90, '/bin/sh -c exec 3<&0; "$@" & watcher=$!; wait'), (15, 14, 90, "/Applications/Xcode.app/Contents/Developer/usr/bin/git -c x log"),
    (20, 1, 90000, "/Users/u/.local/bin/mk run"), (21, 20, 1, "git fetch origin"), (22, 1, 90000, "/Users/u/.disk-keeper/bin/sccache"),
    (23, 1, 90000, "/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder"),
    # the row
    (30, 11, 5000, SNAP % "slot bench -- bash rows.sh"), (31, 30, 5000, SLOT + "bench -- bash rows.sh"), (32, 31, 60, "bash rows.sh"), (33, 32, 1, "/usr/bin/python3 own.py"),
    (34, 32, 20, "sleep 2"), (35, 30, 5000, "ugrep -v waiting"),
    # another command that waits
    (40, 11, 700, SNAP % "slot heavy -- bash build.sh | grep x"), (41, 40, 700, SLOT + "heavy -- bash build.sh"), (42, 40, 700, "_"), (43, 42, 700, "ugrep -v waiting"), (44, 40, 700, "tee /w/out"),
    # an idle sleep from before
    (50, 11, 3000, SNAP % "sleep 6000; echo"), (51, 50, 3000, "sleep 6000"),
]


def bad(*more, sims=(), owner=()):
    text = "\n".join(f"{p} {q} {a // 3600:02}:{a // 60 % 60:02}:{a % 60:02} {c}" for p, q, a, c in [*MACHINE, *more])
    return own.judge(own.parse(text), 33, sims, owner)[0]


class Own(unittest.TestCase):
    def test_the_usual_machine_is_fine(self):
        self.assertEqual(bad(), [])

    def test_age(self):
        self.assertEqual([own.seconds(x) for x in ("00:05", "01:02:03", "01-09:44:45")], [5, 3723, 121485])

    def test_each_kind_that_is_not_on_the_list(self):
        for text in ("node build.ts", "gh run watch 1", "tail -f log", "/u/.cargo/bin/cargo test", "/Applications/Xcode.app/Contents/Developer/usr/bin/xcodebuild test", "/u/Android/sdk/emulator/qemu/darwin-aarch64/qemu-system-aarch64 -avd x",
                     "/Applications/Xcode.app/Contents/Developer/Applications/Simulator.app/Contents/MacOS/Simulator", "python3 -m http.server", "-zsh", "/u/node /w/nx/dist/src/daemon/server/start.js"):
            with self.subTest(text):
                self.assertEqual(bad((90, 1, 9999, text)), [90])
                self.assertEqual(bad((90, 11, 9999, text)), [90], "as a child of an agent")

    def test_a_watcher(self):  # its sleep can be older than the row's slot
        self.assertEqual(bad((90, 11, 9999, SNAP % "while :; do ls; sleep 60; done"), (91, 90, 61, "sleep 60")), [90, 91])

    def test_a_long_sleep_that_began_after_the_slot(self):
        self.assertEqual(bad((90, 11, 50, SNAP % "sleep 900"), (91, 90, 50, "sleep 900")), [90, 91])

    def test_a_shell_with_a_sleep_and_something_else(self):
        self.assertEqual(bad((90, 11, 999, SNAP % "node x & sleep 900"), (91, 90, 999, "sleep 900"), (92, 90, 999, "node x")), [90, 92])

    def test_another_command_that_runs_in_a_slot(self):
        self.assertEqual(bad((90, 41, 5, "bash build.sh"), (91, 90, 5, "node x")), [90, 91])

    def test_a_shell_that_looks_at_the_queue_does_not_wait_in_it(self):
        self.assertEqual(bad((90, 11, 700, SNAP % "while :; do slot status; sleep 5; done"), (91, 90, 1, SLOT + "status")), [90, 91])

    def test_simulators(self):
        one, two = (90, 1, 50, SIM % U1), (92, 1, 50, SIM % U2)
        self.assertEqual(bad(one, (91, 90, 50, "/sim/SpringBoard"), sims=(U1,)), [])
        self.assertEqual(bad(one, two, (93, 92, 50, "/sim/SpringBoard"), sims=(U1,)), [92])
        self.assertEqual(bad(one), [90])

    def test_the_owners_programs_come_from_a_local_file(self):
        def listed(text):
            with tempfile.NamedTemporaryFile("w", dir=os.environ.get("TMPDIR")) as f:
                f.write(text); f.flush(); return own.owners(f.name)
        one = (90, 1, 9999, "/u/Library/Made Up/helper --x")
        self.assertEqual(bad(one), [90]); self.assertEqual(bad(one, owner=listed(r"/\S*/Library/Made Up/helper # made up")), [])
        self.assertEqual(own.owners("/no/such/file"), []); self.assertEqual(listed("# a comment\n\n"), [])
        for wide in ("/ # all", ".* # all", "node # all", r"\S*cargo # all", "/bin/zsh # all", "/u/helper"):
            with self.subTest(wide), self.assertRaises(ValueError) as e: listed(wide)
            self.assertNotIn(wide.split(" # ")[0], str(e.exception).replace("line 1 of the owner's programs has no reason or lets a program of ours through", ""))

    def test_secrets_are_not_printed(self):
        self.assertNotIn("abc123", own.short("node x --token abc123 --password=abc123"))

    def test_a_real_unknown_process_stops_the_start(self):
        # Started by a process that ends at once, so it is nobody's child, as a forgotten watcher is.
        pid = int(subprocess.run(["/bin/sh", "-c", "(while :; do sleep 1; done) >/dev/null 2>&1 & echo $!"], capture_output=True, text=True).stdout)
        try:
            r = subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "own.py")], capture_output=True, text=True)
            os.kill(pid, 0)  # own.py left it alone
        finally:
            os.kill(pid, 15)
        self.assertEqual(r.returncode, 6); self.assertIn(f"not on the list: {pid},", r.stdout); self.assertIn("NOT STARTED", r.stdout)


if __name__ == "__main__":
    unittest.main()
