"""old_growth.py <new bake-core> <bake-core of e9a0a70b4eae>: the count of the commit's walk on the code before its repair."""
import sys
new, old = (open(f"{d}/src/doc/names.rs").read() for d in sys.argv[1:])
a, b = "    /// How many nodes new words in the text", "    #[test]\n    fn once_the_labels_are_asked_again"
test = new[new.index(a):new.index(b)]
i, j = old.index("    /// New words in a label look at the nodes"), old.index(b)
open(f"{sys.argv[2]}/src/doc/names.rs", "w").write(old[:i] + test + old[j:])
p = f"{sys.argv[2]}/src/doc/host_apply.rs"; s = open(p).read(); at = "        let mut dirty = (*node).dirty;\n        let text_width"
assert s.count(at) == 1
open(p, "w").write(s.replace(at, "        #[cfg(test)]\n        super::references::VISITS.set(super::references::VISITS.get() + 1);\n" + at))
