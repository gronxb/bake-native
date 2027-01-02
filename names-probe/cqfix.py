"""cqfix.py <layout_queries.rs>: an experiment. After a container query the container and the boxes around it look at their children again, as after every other restyle."""
import sys
p = sys.argv[1]; s = open(p).read()
a = "                        &mut dummy_stats,\n                    );\n                }\n            }\n"
assert s.count(a) == 1, s.count(a)
s = s.replace(a, a + "            let mut around = c;\n            while !around.is_null() && !(*around).is_root {\n                self.sync_layout_box(around, false, vw, vh);\n                around = (*around).parent;\n            }\n")
open(p, "w").write(s)
