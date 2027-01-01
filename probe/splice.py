# splice.py <head> <parent>: the new tests of the head on the product code of the parent.
import sys,shutil
head,parent=sys.argv[1:]; C='/native/rust/crates/'
shutil.copy(head+C+'bake-text/tests/line_break_work.rs',parent+C+'bake-text/tests/line_break_work.rs')
E=C+'bake-core/src/doc/inline_text/ellipsis.rs'; h=open(head+E).read(); p=open(parent+E).read()
a=h.index('    #[test]\n    fn a_piece_ends_between_two_flags_and_never_in_one'); m='    #[test]\n    fn nothing_after_the_first_item_that_does_not_fit_is_shown'; b=h.index(m,a)
assert p.count(m)==1; open(parent+E,'w').write(p.replace(m,h[a:b]+m))
