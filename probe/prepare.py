# prepare.py <dir with L P M C>: probes everywhere; M = landed with counters and wrong changes by ACC_MUT, C = parent with counters.
import sys,re,os
T=sys.argv[1]; S=sys.argv[2]; H=os.path.dirname(os.path.abspath(__file__)); rd=lambda f:open(f).read()
def ed(t,f,*ps):
    f=f'{T}/{t}/native/rust/crates/{f}'; s=rd(f)
    for a,b in ps:
        assert s.count(a)==1,(t,f,s.count(a),a); s=s.replace(a,b)
    open(f,'w').write(s)
LIN=rd(H+'/linux_build.txt')
for t in S:
    c=f'{T}/{t}/native/rust/crates/'
    open(c+'bake-core/tests/acc1733.rs','w').write(rd(H+'/probe.rs')+(rd(H+'/work.rs') if t in 'MC' else ''))
    at='    // Apple targets (macOS, iOS, iOS Simulator)\n'; ed(t,'bake-jsi/build.rs',(at,LIN+at))
new=rd(sys.argv[3] if len(sys.argv)>3 else f'{T}/L/native/rust/crates/bake-jsi/tests/native_doc_tests.rs')
for t in [t for t in S if t in 'LMC']: open(f'{T}/{t}/native/rust/crates/bake-jsi/tests/native_doc_tests.rs','w').write(new+rd(H+'/calls.rs'))
ACC='''
/// Of the acceptance check only.
pub mod acc {
    use std::cell::Cell;
    thread_local! { static N: Cell<usize> = const { Cell::new(0) }; }
    pub fn w() { N.set(N.get() + 1) }
    pub fn work() -> usize { N.get() }
    pub fn reset() { N.set(0) }
    pub fn m(k: u32) -> bool { static M: std::sync::OnceLock<u32> = std::sync::OnceLock::new(); *M.get_or_init(|| std::env::var("ACC_MUT").ok().and_then(|v| v.parse().ok()).unwrap_or(0)) == k }
}
'''
for t in [t for t in S if t in 'MC']: ed(t,'bake-core/src/lib.rs',('pub mod doc;\n','pub mod doc;\n'+ACC))
O='bake-core/src/doc/layout_queries/offsets.rs'; P='bake-core/src/doc/inline_text/placement.rs'
if 'C' in S: ed('C',O,('.filter(move |piece| piece.inline_box == index)','.filter(move |piece| { crate::acc::w(); piece.inline_box == index })'),
 ('    for &child in &around.children {\n','    for &child in &around.children {\n        crate::acc::w();\n'))
m=lambda k:f'crate::acc::m({k})'
ed('M',P,('            for piece in &self.layout.boxes {\n','            for piece in &self.layout.boxes {\n                crate::acc::w();\n'),
 ('        p.first_pieces.take();',f'        if !{m(7)} {{ p.first_pieces.take(); }}'),
 ('all.0.get(&node).copied().unwrap_or(0.)',f'if {m(8)} {{ 0. }} else {{ all.0.get(&node).copied().unwrap_or(0.) }}'))
ed('M',O,
 ('unsafe fn holder(&self, node: *const Node, counts: impl Fn(&Node) -> bool)','unsafe fn holder(&self, node: *const Node, stop: bool, counts: impl Fn(&Node) -> bool)'),
 ('            layer = is_layer(c);\n','            layer = is_layer(c) && stop;\n'),
 ('self.holder(cur, |_| true)',f'self.holder(cur, !{m(1)} && !({m(11)} && n.computed.position == POSITION_FIXED && self.overlays.modal_viewport().is_none()), |_| true)'),
 ('self.holder(node, |c| c.computed.display != DISPLAY_CONTENTS)',f'self.holder(node, !{m(2)}, |c| c.computed.display != DISPLAY_CONTENTS || {m(17)})'),
 ('if counts(c) && (c.computed.establishes_fixed_cb() ||',f'if counts(c) && (c.computed.establishes_fixed_cb() && !{m(3)} ||'),
 ('while !around.is_null() && (*around).computed.display == DISPLAY_CONTENTS {',f'while !around.is_null() && (*around).computed.display == DISPLAY_CONTENTS && !{m(4)} {{'),
 ('device = (device.0 + page.0, device.1 + page.1);',f'if !{m(5)} {{ device = (device.0 + page.0, device.1 + page.1); }}'),
 ('                _ => [0.; 4],\n            },\n',f'                _ if {m(6)} => self.page_style.as_ref().map_or([0.; 4], |page| borders(&page.styles[ROOT])),\n                _ => [0.; 4],\n            }},\n'),
 ('css = (css.0 + slot.0 + left, css.1 + slot.1 + top);',f'css = if {m(9)} {{ (css.0 + slot.0, css.1 + slot.1) }} else {{ (css.0 + slot.0 + left, css.1 + slot.1 + top) }};'),
 ('if i == HTML {',f'if i == HTML && !{m(10)} {{'),
 ('from = self.offset_from(end, std::ptr::null());',f'from = if {m(12)} {{ (0., 0.) }} else {{ self.offset_from(end, std::ptr::null()) }};'),
 ('(x + place.0, y + place.1)\n',f'if {m(13)} {{ (x, y) }} else {{ (x + place.0, y + place.1) }}\n'),
 ('let (sticky_x, sticky_y) = sticky_offset_for_node(node);',f'let (sticky_x, sticky_y) = if {m(14)} {{ (0., 0.) }} else {{ sticky_offset_for_node(node) }};'),
 ('let only_window = is_fixed &&',f'let only_window = !{m(15)} && is_fixed &&'),
 ('|| i == ROOT && holds_fixed',f'|| i == ROOT && holds_fixed && !{m(16)}'),
 ('if c.border_is_ring {',f'if c.border_is_ring && !{m(18)} {{'))
print('prepared')
