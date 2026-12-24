"""The android build of gatecheck.sh with a stand-in for make.ts. Nothing is compiled. python3 benchmarks/gate/gatecheck_test.py"""
import os, pathlib, re, subprocess, tempfile, unittest

HERE = pathlib.Path(__file__).resolve().parent
LIBS = ["libhermesvm.so", "libbakehermes.so", "libc++_shared.so"]
MAKE = r"""
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
const mode = process.env.MODE, out = 'examples/android-brownfield/app/build/outputs/apk/release', w = 'build/apk';
if (process.argv.slice(2).join(' ') !== '--no-run --abis arm64-v8a --only coin-list' || !process.env.GRADLE_OPTS.includes('daemon=false')) process.exit(9);
if (existsSync('examples/android-brownfield/build/react/other')) process.exit(8); // --only keeps the pages of an earlier build
if (mode === 'fails') process.exit(3);
if (mode === 'no apk') process.exit(0);
for (const d of [out, w + '/assets/react/coin-list', w + '/lib/arm64-v8a']) mkdirSync(d, { recursive: true });
const commit = execFileSync('git', ['rev-parse', '--short', mode === 'other commit' ? 'HEAD~1' : 'HEAD'], { encoding: 'utf8' }).trim();
writeFileSync(w + '/assets/react/build.json', JSON.stringify({ commit: commit + (mode === 'dirty' ? '+dirty' : '') }) + '\n');
writeFileSync(w + '/lib/arm64-v8a/x.so', '');
const code = Buffer.alloc(12); code.writeUInt32LE(99, 8);
if (mode !== 'no page') writeFileSync(w + '/assets/react/coin-list/app.hbc', code);
execFileSync('zip', ['-qr', process.cwd() + '/' + out + '/app-release.apk', '.'], { cwd: w });
if (mode === 'leaves a file') writeFileSync('left.txt', '');
"""


class Android(unittest.TestCase):
    def run_it(self, mode="", what="build", kinds=("android",), libs=LIBS, old_apk=False):
        with tempfile.TemporaryDirectory() as t:
            root = pathlib.Path(t)
            side, kit = root / "pr-472/main", root / "gate-bench"
            app = side / "examples/android-brownfield"
            for d in (app, side / "node_modules", side / "packages/cli/dist", side / "native/hermes/artifacts/bin",
                      side / "native/hermes/artifacts/hermesvm.xcframework", side / "native/hermes/artifacts/android/arm64-v8a", kit):
                d.mkdir(parents=True)
            (side / ".gitignore").write_text("build/\nnode_modules\npackages\nnative\n")
            (app / "make.ts").write_text(MAKE)
            for f in ["packages/cli/dist/bake.js", "native/hermes/artifacts/bin/hermesc"] + [f"native/hermes/artifacts/android/arm64-v8a/{x}" for x in libs]:
                (side / f).write_text("")
            git = lambda d, *a: subprocess.run(["git", "-C", d, "-c", "user.name=t", "-c", "user.email=t@localhost", *a], check=True, capture_output=True, text=True).stdout.strip()
            for d in (side, kit):
                git(d, "init", "-q"); git(d, "commit", "-q", "--allow-empty", "-m", "first"); git(d, "add", "."); git(d, "commit", "-q", "--allow-empty", "-m", "second")
            if old_apk:
                release = app / "app/build/outputs/apk/release"
                copied = root / "gate/out/new/android.apk"
                for f in (release / "app-release.apk", copied, app / "build/react/other"):
                    f.parent.mkdir(parents=True); f.write_text("old")
            script = root / "gatecheck.sh"
            script.write_text(re.sub(r"kit=[0-9a-f]{40}", "kit=" + git(kit, "rev-parse", "HEAD"), (HERE / "gatecheck.sh").read_text()))
            (root / "env").write_text("")
            head = git(side, "rev-parse", "HEAD")
            env = os.environ | {"GATE_ROOT": t, "GATE_ENV": f"{t}/env", "GATE_LOGS": f"{t}/logs", "KIT": str(HERE), "SIDE": "new", "COMMIT": head, "MODE": mode}
            r = subprocess.run(["bash", script, what, *kinds], env=env, capture_output=True, text=True)
            return r.returncode, r.stdout + r.stderr, (root / "gate/out/new/android.apk").exists(), head

    def test_builds_and_names_the_apk(self):
        code, text, apk, head = self.run_it(old_apk=True)
        self.assertEqual((code, apk), (0, True), text)
        self.assertRegex(text, rf"APK sha256=[0-9a-f]{{64}} commit={head} abi=arm64-v8a bytecode=99\n")

    def test_refuses_a_wrong_apk(self):
        for mode in ("fails", "no apk", "other commit", "dirty", "no page"):
            with self.subTest(mode):
                code, text, apk, _ = self.run_it(mode, old_apk=True)
                self.assertEqual((code, apk), (1, False), text)
                self.assertNotIn("APK sha256", text)

    def test_says_when_the_checkout_is_dirty_afterwards(self):
        code, text, _, _ = self.run_it("leaves a file")
        self.assertEqual(code, 1, text)
        self.assertIn("has changes", text)

    def test_looks_for_the_libraries_only_for_android(self):
        code, text, _, _ = self.run_it(what="check", libs=LIBS[1:])
        self.assertEqual(code, 1, text)
        self.assertIn("libhermesvm.so is missing", text)
        self.assertEqual(self.run_it(what="check", kinds=(), libs=[])[0], 0)

    def test_does_not_start_android(self):
        self.assertEqual(self.run_it(what="smoke")[0], 2)


if __name__ == "__main__":
    unittest.main()
