"""build.sh ios compiles the bench alone and puts the other tests back. Stand-ins for the compilers. python3 benchmarks/gate/build_test.py"""
import os, pathlib, subprocess, tempfile, unittest

KIT = pathlib.Path(__file__).resolve().parent


class Ios(unittest.TestCase):
    def build(self, status):
        with tempfile.TemporaryDirectory() as t:
            root = pathlib.Path(t)
            src, out, tools = root / "src", root / "out", root / "bin"
            for f, text in {"native/uikit-tests/OtherTests.swift": "uses e2eLayoutDump", "native/uikit-tests/Sub/More.swift": "more", "tools/build-rust-apple.sh": "exit 0"}.items():
                (src / f).parent.mkdir(parents=True, exist_ok=True); (src / f).write_text(text)
            git = lambda *a: subprocess.run(["git", "-C", src, "-c", "user.name=t", "-c", "user.email=t@localhost", *a], check=True, capture_output=True, text=True).stdout
            git("init", "-q"); git("add", "."); git("commit", "-q", "-m", "a")
            tools.mkdir()
            (tools / "xcodebuild").write_text(f'#!/bin/bash\n(cd native/uikit-tests && find . -type f) > "{root}/seen"\nmkdir -p "{out}/ios/Build/Products"\n'
                                              f'python3 -c "import plistlib; plistlib.dump({{}}, open(\'{out}/ios/Build/Products/a.xctestrun\', \'wb\'))"\nexit {status}\n')
            (tools / "xcodebuild").chmod(0o755)
            r = subprocess.run(["/bin/bash", KIT / "build.sh", src, out, "ios"], env=os.environ | {"PATH": f"{tools}:{os.environ['PATH']}"}, capture_output=True, text=True)
            return r.returncode, (root / "seen").read_text().split(), git("status", "--porcelain"), (src / "native/uikit-tests/OtherTests.swift").read_text()

    def test_only_the_bench_is_compiled_and_the_checkout_is_clean_afterwards(self):
        for status in (0, 65):
            with self.subTest(status):
                self.assertEqual(self.build(status), (status, ["./FullCommitBench.swift"], "", "uses e2eLayoutDump"))


if __name__ == "__main__":
    unittest.main()
