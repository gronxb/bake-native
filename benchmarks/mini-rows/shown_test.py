"""python3 shown_test.py : every kind of line the two trials print; no value and no verdict may come through."""
import re
import unittest

from shown import shown

HIDDEN = """  react tab 1 base: T3 Code 26 %, dasd 99 %
react scroll (M, 10 cores) script ms: 99.4 -> 121.7: decides nothing
react scroll (M, 10 cores) moved: 0 -> 0: PASS
react tab (M) control: -0.18 ms, 95 % range -0.36 to -0.01 ms, 1.45 -> 1.40 ms, p95 2.49 -> 2.39 ms: control good
react tab at the seam (M): head 2.07 ms, p95 2.82 ms; went wrong 14 -> 0 of 14: decides nothing
react reorder (M, 10 cores): p95 3.00 -> 3.30 ms: PASS
    'tree, 0 attributes a view': 73.42,
} {
  before: 'T3 Code 17 %, dasd 104 %',
speed of each round (before control after mark; f fast, S slow):
1:ffSf 2:ffff
a line of a kind that nobody has seen yet: 12.5 ms""".split("\n")
SHOWN = """machine: M, macOS 27.0.1
part 1: pairs 1 to 6 of 600 in # minutes
octane reorder: CANNOT ANSWER: 2 of 2 pairs are marked, more than 15 %. To the audit
  {"process":"git","at":"18:43:08","listed":false}
  pair 3: {"lane":"mini","at":"18:43:09"}
#1028 NOT STARTED: own.py
Error: all pairs are there; their result counts""".split("\n")


class Shown(unittest.TestCase):
    def test_no_value_comes_through(self):
        for line in HIDDEN:
            self.assertEqual(list(shown([line], True)), ["(1 lines with values or verdicts, not shown)"], line)

    def test_marks_pairs_and_ends_come_through(self):
        for line in SHOWN:
            self.assertEqual(list(shown([line.replace("#  minutes", "0.5")], True)), [line], line)
        self.assertEqual(list(shown(["part 1: pairs 1 to 6 of 600 in 0.5 minutes"], True)), [SHOWN[1]])

    def test_the_build_before_the_trial_is_untouched(self):
        out = list(shown(["dist 84.41 kB", "one trial round, judges nothing:", *HIDDEN, "BUILT: /x"]))
        self.assertEqual(out, ["dist 84.41 kB", "one trial round, judges nothing:", "BUILT: /x", f"({len(HIDDEN)} lines with values or verdicts, not shown)"])
        self.assertFalse(re.search(r"PASS|ms", "\n".join(out)))


if __name__ == "__main__":
    unittest.main()
