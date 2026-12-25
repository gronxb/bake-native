import unittest
import row

SLOT = "/usr/bin/python3 /Users/x/.bake-slots/slot "
PROCS = {10: (1, 900, SLOT + "bench -- bash run.sh"), 11: (10, 60, "bash run.sh"), 12: (11, 50, "/usr/bin/python3 row.py"), 13: (12, 40, "/usr/bin/xcodebuild test")}
look = lambda extra={}, changed={}: row.seen({**PROCS, **extra}, 12, [], since=1000, now=1030, changed=changed)


class Row(unittest.TestCase):
    def test_the_row_itself_is_not_seen(self):
        self.assertEqual(look(), [])

    def test_a_process_that_is_not_on_the_list_is_seen(self):
        self.assertEqual(len(look({20: (1, 500, "node build.js")})), 1)

    def test_a_listed_one_is_seen_only_when_it_began_since_the_last_look(self):
        self.assertEqual(look({20: (1, 500, SLOT + "heavy -- x")}), [])
        self.assertEqual(len(look({20: (1, 5, SLOT + "heavy -- x")})), 1)

    def test_a_session_file_is_seen_only_when_it_changed_since_then(self):
        self.assertEqual(look(changed={"a": 999}), [])
        self.assertTrue(look(changed={"a": 1001})[0].startswith("a wrote at "))

    def test_a_look_counts_only_inside_its_pause(self):
        pauses = {1: {"from": 10.0, "to": 15.0}}
        self.assertEqual(row.verdict([], {1: (10.1, 10.3)}, pauses, 1), "nothing of ours was seen beside it")
        for looks in ({}, {1: (14.9, 15.1)}, {1: (9.9, 10.1)}):
            self.assertTrue(row.verdict([], looks, pauses, 1).startswith("NOT KNOWN"))
        self.assertTrue(row.verdict(["a wrote at 1"], {1: (10.1, 10.3)}, pauses, 1).startswith("SEEN BESIDE IT: a wrote"))


if __name__ == "__main__":
    unittest.main()
