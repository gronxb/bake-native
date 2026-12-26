"""python3 gate_test.py : what a row says, and that the start row stops when the two sides mount different pages. Needs no simulator."""
import contextlib, io, json, os, pathlib, re, subprocess, sys, tempfile, unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import gate


def said(views, nodes=90):
    return "".join(f"{app}-norrow BAKE_IOS_HYDRATED label={app}-norrow baked=true viewsBeforeHermes={views} viewsCreatedOnAdopt=0 "
                   f"adoptedNodes={nodes} firstCommitMs=1.5 processHydratedMs=80.0\n" for app in ("react", "octane"))


def row(low, high, **more):
    return {"base": 100.0, "other": 100.0, "change": (low + high) / 2, "low": low, "high": high} | more


QUIET = row(-1, 1)
RANGES = [-9, -3.1, -3, -1.6, -1.4, -1, 0, 1, 1.4, 1.6, 2, 2.9, 3, 3.1, 9]


class Verdict(unittest.TestCase):
    def test_the_whole_range_decides(self):
        for low, high, answer in ((-1, 3, "ok"), (-9, -5, "ok"), (-1, 7, "CANNOT ANSWER (range crosses 3 %)"), (3, 9, "CANNOT ANSWER (range crosses 3 %)"),
                                  (3.1, 3.2, "ABOVE 3 %")):
            self.assertTrue(gate.line("1x first", row(low, high), QUIET).endswith(f": {answer}"), (low, high))

    def test_a_control_that_is_not_steady_never_answers(self):
        for control in (row(-1.6, 1.6), row(1, 3.1), row(-3.1, -1), {"base": 0.0, "other": 0.0}, {"refused": [1, 0]}):
            for change in (row(-1, 0), row(5, 6)):
                self.assertTrue(gate.line("1x first", change, control).endswith(": CANNOT ANSWER (control)"), control)

    def test_rows_without_a_time(self):
        self.assertTrue(gate.line("1x first", {"refused": [0, 2]}, QUIET).endswith(": CANNOT ANSWER (refused)"))
        self.assertTrue(gate.line("1x first", {"base": 0.0, "other": 1.0}, QUIET).endswith(": CANNOT ANSWER (clock)"))

    def test_the_control_says_it_itself_but_prove_does_not(self):
        self.assertTrue(gate.line("1x first", row(1, 3.1), None, "control").endswith(": CANNOT ANSWER (control)"))
        self.assertNotIn("ANSWER", gate.line("1x first", QUIET, None, "control") + gate.line("react mainCpuMs", row(40, 60), None, "prove"))

    def test_far_fewer_commits_are_named(self):
        self.assertIn("ok, but far lower", gate.line("react commits", row(-9, -5), QUIET))

    def test_a_row_with_a_limit_in_ms_is_judged_by_the_upper_end_of_its_difference(self):
        for low, high, answer in ((0.2e6, 1e6, "ok"), (0.2e6, 1.001e6, "ABOVE 1 ms: back to the audit"), (2e6, 3e6, "ABOVE 1 ms: back to the audit")):
            slower = row(20, 40, more=(low + high) / 2, moreLow=low, moreHigh=high)
            self.assertTrue(gate.line("inline", slower, QUIET).endswith(f": {answer}"), high)
            self.assertTrue(gate.line("inline", slower, row(-1.6, 1.6)).endswith(": CANNOT ANSWER (control)"))
        self.assertTrue(gate.line("inline-plain", row(20, 40), QUIET).endswith(": ABOVE 3 %"))

    def test_the_difference_is_that_of_each_pair(self):
        plain = [({"mount": 100.0 + i}, {"mount": 103.0 + 2 * i}) for i in range(9)]
        both = [(a | {"inline": 5e6 + i}, b | {"inline": 5.4e6 + i}) for i, (a, b) in enumerate(plain)]
        self.assertEqual([gate.rows_of(both)["inline"][k] for k in ("more", "moreLow", "moreHigh")], [0.4e6] * 3)
        self.assertNotIn("more", gate.rows_of(both)["mount"])

    def test_reads_the_four_rows_of_the_boxes(self):
        text = "BENCH inline=900 [800 950] inline-plain=700 [600 750] mount=50 [40 60] change=7 [6 8] host calls 40, 40, 2002, 1 END"
        self.assertEqual(gate.parse("boxes", text), {"inline": 900, "inline-plain": 700, "mount": 50, "change": 7})

    def test_reads_the_rows_and_the_host_calls_of_the_text(self):
        text = "CALLS repaint=40\nCALLS relayout=120\nBENCH repaint=900 [800 950] relayout=7000 [6000 7500] END"
        self.assertEqual(gate.parse("text", text), {"repaint": 900, "relayout": 7000})
        self.assertEqual(gate.calls(text), {"repaint": 40, "relayout": 120})

    def test_reads_the_rows_of_the_kerning(self):
        text = "CALLS kerned=80\nCALLS repeated=80\nBENCH kerned=900 [800 950] repeated=700 [600 750] END"
        self.assertEqual(gate.parse("kerning", text), {"kerned": 900, "repeated": 700})
        self.assertEqual(gate.calls(text), {"kerned": 80, "repeated": 80})

    def test_planted_work_is_seen_only_near_its_size(self):
        for low, high, answer in ((9, 11, True), (7, 13, True), (6.9, 10, False), (10, 13.1, False), (0, 1, False)):
            self.assertEqual(gate.seen(row(low, high)), answer, (low, high))
        self.assertFalse(gate.seen({"refused": [1, 0]}))

    def test_the_javascript_programs_say_the_same(self):
        pairs = [(a, b) for a in RANGES for b in RANGES if a <= b]
        cases = [(change, control) for change in pairs for control in pairs]
        code = "import(process.argv[1]).then(m => { let s=''; process.stdin.on('data', d => s+=d).on('end', () => console.log(JSON.stringify(JSON.parse(s).map(c => m.verdictOf(...c))))) })"
        file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "style-order/verdict.mjs")
        said = subprocess.run(["node", "-e", code, file], input=json.dumps(cases), capture_output=True, text=True, check=True).stdout
        self.assertEqual(json.loads(said), [gate.verdict(row(*change), row(*control)) for change, control in cases])


class Pairs(unittest.TestCase):
    def test_the_width_of_the_control_gives_the_number(self):
        for low, high, pairs in ((-1.5, 1.5, 40), (0, 0, 40), (-1.6, 1.6, 46), (-3, 3, 160)):
            self.assertEqual(gate.needed(40, row(low, high)), pairs)


class Start(unittest.TestCase):
    def run_pairs(self, base, other, pairs=2, same=True):
        """The programs of both sides print these texts. Gives the exit value and the names of the pictures."""
        with tempfile.TemporaryDirectory() as folder:
            texts = {"b": base, "o": other}
            old, pictures = gate.command, f"{folder}/pictures"
            program = "import os,sys; sys.stdout.write(sys.argv[1]); p=os.environ.get('GATE_PICTURE'); p and open(sys.argv[2],'a').write(os.path.basename(p)+'\\n')"
            check, gate.settings.check = gate.settings.check, lambda *a: (["settings"], same)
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
                gate.command, gate.settings.check = old, check
            return result, open(pictures).read().split() if os.path.exists(pictures) else []

    def test_other_settings_stop_before_a_program_runs(self):
        self.assertEqual(self.run_pairs(said(61), said(61), same=False), (1, []))

    def test_reads_what_each_page_mounted(self):
        self.assertEqual(gate.mounted(said(61)), {app: {"viewsBeforeHermes": 61, "adoptedNodes": 90} for app in ("react-norrow", "octane-norrow")})

    def test_the_same_pages_are_compared_with_one_picture_for_each_side(self):
        result, pictures = self.run_pairs(said(61), said(61))
        self.assertNotIsInstance(result, str)
        self.assertEqual(pictures, ["start-compare-base", "start-compare-other"])

    def test_other_views_or_nodes_cannot_answer(self):
        for other in (said(60), said(61, 91)):
            self.assertIn("CANNOT ANSWER", str(self.run_pairs(said(61), other)[0]))

    def test_a_side_that_does_not_say_it_ends_the_run(self):
        self.assertIn("does not say", str(self.run_pairs(said(61), said(61).replace("adoptedNodes=90 ", ""))[0]))


class Text(unittest.TestCase):
    """The programs of both sides print these numbers. The second side of prove gets the planted share."""
    def run_mode(self, folder, mode, calls=(40, 40), planted=True, slower=0):
        program = ("import os,sys; k=100+int(os.environ['TEST_RUNNER_GATE_EXTRA_PERCENT'])*int(sys.argv[3])+int(sys.argv[2]); "
                   "print(f'PROOF repaint\\nCALLS repaint={sys.argv[1]}\\nCALLS relayout=80\\nBENCH repaint={k*10} [1 2] relayout={k*100} [1 2] END')")
        sides = {"b": (calls[0], 0), "o": (calls[1], slower)}
        old, check = gate.command, gate.settings.check
        gate.settings.check = lambda *a: (["settings"], True)
        gate.command = lambda kind, out: [sys.executable, "-c", program, str(sides[out][0]), str(sides[out][1]), str(int(planted))]
        try:
            with contextlib.redirect_stdout(io.StringIO()) as text:
                try:
                    result = gate.main("text", mode, "b", "o" if mode == "compare" else "b", folder, 2)
                except SystemExit as stop:
                    result = stop.code
            return result, text.getvalue()
        finally:
            gate.command, gate.settings.check = old, check

    def test_a_comparison_needs_the_planted_work_to_be_seen(self):
        for planted, wanted in ((True, "ok"), (False, "not seen"), (None, "no prove")):
            with self.subTest(planted), tempfile.TemporaryDirectory() as folder:
                self.assertEqual(self.run_mode(folder, "control")[0], 0)
                if planted is not None:
                    self.assertIn("planted 10 %, seen" if planted else "planted 10 %, NOT SEEN", self.run_mode(folder, "prove", planted=planted)[1])
                result, text = self.run_mode(folder, "compare", slower=1)
                self.assertIn(wanted, text if planted else str(result))

    def test_more_host_calls_are_named(self):
        with tempfile.TemporaryDirectory() as folder:
            self.run_mode(folder, "control"); self.run_mode(folder, "prove")
            text = self.run_mode(folder, "compare", calls=(40, 41))[1]
            self.assertIn("repaint: 40 -> 41, MORE: name the call", text)
            self.assertIn("relayout: 80 -> 80\n", text)


class Pages(unittest.TestCase):
    def test_build_and_launch_name_the_same_pages(self):
        script = (pathlib.Path(__file__).parent / "build.sh").read_text()
        built = [sorted(re.findall(r"([\w-]+):", x)) for x in re.findall(r'apps="([^"]*)"', script)]
        self.assertEqual(built, [sorted(gate.APPS[kind][1]) for kind in ("start", "scroll")])


class Sides(unittest.TestCase):
    """What differs between the old and the new commit without being a difference of the gate."""
    def test_perf_runs_the_tests_both_sides_have(self):
        here = pathlib.Path(__file__).parent
        tests = re.findall(r"#\[test\]\nfn (\w+)", (here / "../../native/rust/crates/bake-core/src/doc/perf.rs").read_text())
        self.assertLessEqual(set(gate.PERF), set(tests))
        self.assertIn("doc::perf::sparse_update", gate.command("perf", "x"))
        self.assertIn("--exact", gate.command("perf", "x"))

    def test_only_the_lowest_android_version_may_differ(self):
        script = (pathlib.Path(__file__).parent / "android/scroll.sh").read_text()
        release = re.search(r"(?m)^release\(\).*?; }", script)[0]
        def settings(gradle):
            run = subprocess.run(["bash", "-c", 'git() { cat; }; ' + release + "\nrelease any"], input=gradle, capture_output=True, text=True, check=True)
            return run.stdout
        old = "    minSdk = 29\n    isMinifyEnabled = true\n"
        self.assertEqual(settings(old), settings(old.replace("29", "28")))
        self.assertNotEqual(settings(old), settings(old.replace("true", "false")))


if __name__ == "__main__":
    unittest.main()
