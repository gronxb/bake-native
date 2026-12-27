import os, subprocess, sys, unittest
from pathlib import Path

class Privacy(unittest.TestCase):
    def test_missing_interpreter(self):
        r=subprocess.run([sys.executable,'-I','night.py','--early'],cwd=Path(__file__).parent,
            env={'HOME':'/missing/not-public','PATH':'/missing/not-public'},capture_output=True,text=True)
        self.assertNotEqual(r.returncode,0)
        self.assertEqual(r.stdout+r.stderr,'preflight unavailable\n')
    def test_bad_target(self):
        r=subprocess.run([sys.executable,'-I','first-look.py','/missing/not-public','bad-id'],cwd=Path(__file__).parent,
                         capture_output=True,text=True)
        self.assertNotEqual(r.returncode,0)
        self.assertEqual(r.stdout+r.stderr,'first look unavailable\n')

if __name__=='__main__': unittest.main()
