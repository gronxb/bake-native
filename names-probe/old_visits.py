"""old_visits.py <new bake-core> <old bake-core>: the test of the visited nodes, with the same counters in the old walks."""
import sys
new, old = (open(f"{d}/src/doc/names.rs").read() for d in sys.argv[1:])
test = new[new.index("    /// New words in a label look at the nodes"):new.index("    #[test]\n    fn once_the_labels_are_asked_again")]
drop = '                assert_eq!(first.1, 1, "the first new word looks up the fields of all labels");\n'
assert drop in test; test = test.replace(drop, "")  # the old code has no such lookup
count = "crate::doc::VISITS.set(crate::doc::VISITS.get() + 1);"
def put(path, text, pairs):
    for a, b in pairs:
        assert text.count(a) == 1, a
        text = text.replace(a, b)
    open(path, "w").write(text)
d = sys.argv[2]
at = old.index("unsafe fn mark_labelled("); old = old[:at] + old[at:].replace("    if named_by_another", f"    {count}\n    if named_by_another", 1)
put(f"{d}/src/doc/names.rs", old, [("    #[test]\n    fn once_the_labels_are_asked_again", "    use crate::doc::VISITS;\n" + test + "    #[test]\n    fn once_the_labels_are_asked_again")])
put(f"{d}/src/a11y/name.rs", open(f"{d}/src/a11y/name.rs").read(), [("    if names_another(&*cur) {\n        out.push(cur);", f"    {count}\n    if names_another(&*cur) {{\n        out.push(cur);")])
put(f"{d}/src/doc.rs", open(f"{d}/src/doc.rs").read(), [("mod names;\n", "mod names;\nthread_local! { pub(crate) static VISITS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) }; }\n")])
