"""python3 gate_test.py : the start row stops when the two sides mount different pages. Needs no simulator."""
import os, sys, tempfile, unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gate


def said(views, nodes=90):
    return "".join(f"{app}-norrow BAKE_IOS_HYDRATED label={app}-norrow baked=true viewsBeforeHermes={views} viewsCreatedOnAdopt=0 "
                   f"adoptedNodes={nodes} firstCommitMs=1.5 processHydratedMs=80.0\n" for app in ("react", "octane"))


class Start(unittest.TestCase):
    def run_pairs(self, base, other, pairs=2):
        """The programs of both sides print these texts. Gives the exit value and the names of the pictures."""
        with tempfile.TemporaryDirectory() as folder:
            texts = {"b": base, "o": other}
            old, pictures = gate.command, f"{folder}/pictures"
            program = "import os,sys; sys.stdout.write(sys.argv[1]); p=os.environ.get('GATE_PICTURE'); p and open(sys.argv[2],'a').write(os.path.basename(p)+'\\n')"
            gate.command = lambda kind, out: [sys.executable, "-c", program, texts[out], pictures]
            try:
                with open(f"{folder}/start-control.json", "w") as f:
                    f.write('{"pairs": %d, "rows": {}}' % pairs)
                try:
                    result = gate.main("start", "compare", "b", "o", folder, pairs)
                except KeyError as error:
                    result = error  # past the check: this control has no rows
                except SystemExit as stop:
                    result = stop.code
            finally:
                gate.command = old
            return result, open(pictures).read().split()

    def test_reads_what_each_page_mounted(self):
        self.assertEqual(gate.mounted(said(61)), {app: {"viewsBeforeHermes": 61, "adoptedNodes": 90} for app in ("react-norrow", "octane-norrow")})

    def test_the_same_pages_are_compared_with_one_picture_for_each_side(self):
        result, pictures = self.run_pairs(said(61), said(61))
        self.assertNotIsInstance(result, str)
        self.assertEqual(pictures, ["start-compare-base", "start-compare-other"])

    def test_other_views_or_nodes_cannot_answer(self):
        for other in (said(60), said(61, 91)):
            self.assertIn("cannot answer", str(self.run_pairs(said(61), other)[0]))

    def test_a_side_that_does_not_say_it_ends_the_run(self):
        self.assertIn("does not say", str(self.run_pairs(said(61), said(61).replace("adoptedNodes=90 ", ""))[0]))


if __name__ == "__main__":
    unittest.main()
