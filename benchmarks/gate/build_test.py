"""build.sh ios compiles the bench alone and puts the other tests back. Stand-ins for the compilers. python3 benchmarks/gate/build_test.py"""
import os, pathlib, plistlib, subprocess, tempfile, unittest

KIT = pathlib.Path(__file__).resolve().parent


class Ios(unittest.TestCase):
    def build(self, status):
        with tempfile.TemporaryDirectory() as t:
            root = pathlib.Path(t)
            src, out, tools = root / "src", root / "out", root / "bin"
            for f, text in {"native/uikit-tests/OtherTests.swift": "uses e2eLayoutDump", "native/uikit-tests/Sub/More.swift": "more", "tools/build-rust-apple.sh": "exit 0  # cargo ", "native/rust/Cargo.toml": "[profile.release]\nlto = true\n"}.items():
                (src / f).parent.mkdir(parents=True, exist_ok=True); (src / f).write_text(text)
            git = lambda *a: subprocess.run(["git", "-C", src, "-c", "user.name=t", "-c", "user.email=t@localhost", *a], check=True, capture_output=True, text=True).stdout
            git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "a")
            tools.mkdir()
            (tools / "xcodebuild").write_text(f'#!/bin/bash\n(cd native/uikit-tests && find . -type f) > "{root}/seen"\nmkdir -p "{out}/ios/Build/Products"\n'
                                              f'python3 -c "import plistlib; plistlib.dump({{\'T\': {{\'EnvironmentVariables\': {{\'MallocScribble\': \'1\', \'DYLD_INSERT_LIBRARIES\': \'x\', \'KEPT\': \'1\'}}}}}}, open(\'{out}/ios/Build/Products/a.xctestrun\', \'wb\'))"\nexit {status}\n')
            (tools / "xcodebuild").chmod(0o755)
            (tools / "rustc").write_text("#!/bin/bash\necho rustc 1\n"); (tools / "rustc").chmod(0o755)
            r = subprocess.run(["/bin/bash", KIT / "build.sh", src, out, "ios"], env=os.environ | {"PATH": f"{tools}:{os.environ['PATH']}"}, capture_output=True, text=True)
            self.run_file = plistlib.loads((out / "ios/Build/Products/a.xctestrun").read_bytes())
            self.rust = (out / "ios.rust").read_text()
            return r.returncode, (root / "seen").read_text().split(), git("status", "--porcelain"), (src / "native/uikit-tests/OtherTests.swift").read_text()

    def test_only_the_bench_is_compiled_and_the_checkout_is_clean_afterwards(self):
        for status in (0, 65):
            with self.subTest(status):
                self.assertEqual(self.build(status), (status, ["./FullCommitBench.swift"], "", "uses e2eLayoutDump"))

    def test_the_run_file_loses_what_an_app_never_has_and_the_rust_build_is_noted(self):
        self.build(0)
        self.assertEqual(self.run_file, {"T": {"EnvironmentVariables": {"KEPT": "1"}}})
        self.assertIn("lto = true", self.rust)


if __name__ == "__main__":
    unittest.main()
