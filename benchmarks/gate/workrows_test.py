import json, unittest
from workrows import summary

def runs(base, other):
    return [json.dumps({"side": s, "output": f"WORK flex instructions/commit {n} cycles/commit 50\nBENCH"}) for s, l in (("base", base), ("other", other)) for n in l]

class Answer(unittest.TestCase):
    def test_the_fixed_limits(self):
        for other, want in ((10400, "yes"), (10399, "open: between 2 and 4 %"), (10200, "open: between 2 and 4 %"), (10199, "no"), (9000, "no")):
            self.assertEqual(summary(runs([10000] * 5, [other] * 5))[-1].split("instructions: ")[1], want)
    def test_runs_that_differ_too_much(self):
        self.assertTrue(summary(runs([10000, 10000, 10101], [10500] * 3))[-1].endswith("cannot answer"))
        self.assertTrue(summary(runs([10000, 10000, 10100], [10500] * 3))[-1].endswith("yes"))
    def test_nothing_read(self):
        self.assertTrue(summary([])[-1].endswith("no WORK lines"))

if __name__ == "__main__":
    unittest.main()
