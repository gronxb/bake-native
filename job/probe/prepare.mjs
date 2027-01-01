// node prepare.mjs <tree> linux | probe | graft <head tree> | wrong. Each change must fit exactly once.
import { readFileSync as r, writeFileSync as w } from 'node:fs';
const [,, T, what, H] = process.argv, q = f => r(new URL(f, import.meta.url), 'utf8'), C = T + '/native/rust/crates/';
const edit = (f, ...pairs) => { let s = r(C + f, 'utf8'); for (const [a, b] of pairs) { if (s.split(a).length !== 2) throw Error(`${f}: ${s.split(a).length - 1} times: ${a}`); s = s.replace(a, () => b); } w(C + f, s); };
const OFF = 'bake-core/src/doc/layout_queries/offsets.rs', PL = 'bake-core/src/doc/inline_text/placement.rs', NDT = 'bake-jsi/tests/native_doc_tests.rs';
if (what === 'linux') { const at = '    // Apple targets (macOS, iOS, iOS Simulator)\n'; edit('bake-jsi/build.rs', [at, q('linux_build.txt') + at]); }
if (what === 'probe') {
  w(C + 'bake-core/tests/rv1733.rs', q('rv1733.rs'));
  edit('bake-core/src/doc/layout_queries.rs', ['mod offsets;\n', `mod offsets;
thread_local! { static RV: std::cell::Cell<usize> = const { std::cell::Cell::new(0) }; }
pub(in crate::doc) fn rv_hit() { RV.with(|c| c.set(c.get() + 1)); }
impl DocCore {
    pub fn rv_work(&self) -> usize { RV.with(std::cell::Cell::get) }
    pub fn rv_page(&self) -> [[f64; 4]; 3] {
        let g = self.layout.grid();
        std::array::from_fn(|i| {
            let (x, y) = self.layout.page_box_origin(i);
            let Some(id) = self.layout.page_box_id(i) else { return [f64::NAN; 4] };
            let (f, p) = self.layout.placed(id);
            [f64::from(g.exact(x + p.0) as f32), f64::from(g.exact(y + p.1) as f32), f64::from(f.w), f64::from(f.h)]
        })
    }
}
`]);
  if (r(C + PL, 'utf8').includes('fn first_piece')) edit(PL, ['                #[cfg(test)]\n                PIECES_READ.with(', '                crate::doc::layout_queries::rv_hit();\n                #[cfg(test)]\n                PIECES_READ.with(']);
  else edit(OFF, ['paragraph.layout.boxes.iter().filter(move |piece|', 'paragraph.layout.boxes.iter().inspect(|_| super::rv_hit()).filter(move |piece|'], ['    for &child in &around.children {\n', '    for &child in &around.children {\n        super::rv_hit();\n']);
}
if (what === 'graft') { // the tests of the head over the product code of the parent
  const from = f => r(H + '/native/rust/crates/' + f, 'utf8'), cut = '#[cfg(test)]\nmod tests {';
  let t = from(OFF).split(cut)[1]; const a = t.indexOf('    /// The spans are read one after another'), b = t.indexOf('    /// What was read before a change must not'); if (a < 0 || b < a) throw Error('unit test moved');
  t = (t.slice(0, a) + t.slice(b)).replace('    use crate::doc::inline_text::ParagraphState;\n', '');
  w(C + OFF, r(C + OFF, 'utf8').split(cut)[0] + cut + t); w(C + NDT, from(NDT));
}
if (what === 'calls' ) w(C + NDT, r(C + NDT, 'utf8') + q('calls.rs'));
if (what === 'wrong') {
  const M = 'crate::doc::layout_queries::rv_wrong';
  edit('bake-core/src/doc/layout_queries.rs', ['thread_local! { static RV:', `pub(in crate::doc) fn rv_wrong(k: u32) -> bool { static M: std::sync::OnceLock<u32> = std::sync::OnceLock::new(); *M.get_or_init(|| std::env::var("MUT").ok().and_then(|v| v.parse().ok()).unwrap_or(0)) == k }
thread_local! { static RV:`]);
  const m = k => `${M}(${k})`;
  edit(OFF,
    ['            layer = is_layer(c);', `            layer = is_layer(c) && !${m(1)};`],
    ['let mut layer = is_layer(&*node);', `let mut layer = is_layer(&*node) && !${m(2)};`],
    ['let in_flow = !is_layer(n) && !is_out_of_flow(n);', `let in_flow = (!is_layer(n) || ${m(3)}) && (!is_out_of_flow(n) || ${m(19)});`],
    ['!is_fixed && (layer || c.computed.position', `!is_fixed && (layer && !${m(4)} || c.computed.position`],
    ['has_box && (c.computed.establishes_fixed_cb() ||', `has_box && (c.computed.establishes_fixed_cb() && !(is_fixed && ${m(5)}) && !(!is_fixed && ${m(7)}) ||`],
    ['let held = !is_fixed || self.page_holder(true).is_some();', `let held = !is_fixed || self.page_holder(true).is_some() && !${m(6)};`],
    ['let has_box = c.computed.display != DISPLAY_CONTENTS;', `let has_box = c.computed.display != DISPLAY_CONTENTS || ${m(8)};`],
    ['style.display != DISPLAY_CONTENTS)', `style.display != DISPLAY_CONTENTS || ${m(9)})`],
    ['let (flow, corner) = (self.layout.page_offset(PlacedFrom::Flow), self.page_corner());', `let (mut flow, mut corner) = (self.layout.page_offset(PlacedFrom::Flow), self.page_corner()); if ${m(10)} || ${m(12)} { flow = (0., 0.); } if ${m(11)} || ${m(12)} { corner = (0., 0.); }`],
    ['Some((ROOT, style)) => borders(style),', `Some((i, style)) if i == ROOT && !${m(13)} || i == BODY && ${m(14)} => borders(style),`],
    ['match self.page_holder(n.computed.position == POSITION_FIXED)', `match self.page_holder(n.computed.position == POSITION_FIXED && !${m(15)})`],
    ['parent.as_ref().map_or(0., |parent| first_piece(parent))', `parent.as_ref().map_or(0., |parent| if ${m(16)} { 0. } else { first_piece(parent) })`],
    ['css = (css.0 + slot.0 + left, css.1 + slot.1 + top);', `css = if ${m(20)} { (css.0 + slot.0, css.1 + slot.1) } else { (css.0 + slot.0 + left, css.1 + slot.1 + top) };`],
    ['|| i == ROOT && holds_fixed', `|| (i == ROOT || ${m(21)}) && holds_fixed && !(i == ROOT && ${m(22)})`],
    ['while !around.is_null() && (*around).computed.display == DISPLAY_CONTENTS', `while !around.is_null() && (*around).computed.display == DISPLAY_CONTENTS && !${m(23)}`],
    ['w: (frame.w - left - right).max(0.), h: (frame.h - top - bottom).max(0.)', `w: (frame.w - left - right).max(if ${m(24)} { -99. } else { 0. }), h: (frame.h - top - bottom).max(if ${m(24)} { -99. } else { 0. })`],
    ['Some(parent) if !is_piece_of_a_line(parent) =>', `Some(parent) if !is_piece_of_a_line(parent) || ${m(25)} =>`],
    ['let Some(around) = around.as_ref() else { return false };\n    if matches!(', `let Some(around) = around.as_ref() else { return false };\n    if !${m(27)} && matches!(`],
    ['|| is_out_of_flow(n) {\n        return false;', `|| is_out_of_flow(n) && !${m(28)} {\n        return false;`],
    ['(x + place.0, y + place.1)\n', `if ${m(29)} { (x, y) } else if ${m(30)} { place } else { (x + place.0, y + place.1) }\n`],
    ['let (sticky_x, sticky_y) = sticky_offset_for_node(node);', `let (sticky_x, sticky_y) = if ${m(31)} { (0., 0.) } else { sticky_offset_for_node(node) };`],
    ['    if c.border_is_ring {', `    if c.border_is_ring && !${m(32)} {`],
    ['n.kind == Tag::Text && !says_display && is_in_text(around)', `n.kind == Tag::Text && (!says_display || ${m(33)}) && is_in_text(around)`]);
  edit(PL, ['        p.first_pieces.take();', `        if !${m(18)} { p.first_pieces.take(); }`], ['first.get_or_insert(piece.x);', `if ${m(26)} { *first = Some(piece.x); } first.get_or_insert(piece.x);`],
    ['all.0.get(&node).copied().unwrap_or(0.)', `if ${m(17)} { 0. } else { all.0.get(&node).copied().unwrap_or(0.) }`]);
}
if (what === 'fix') { // the experiment of the review: follow the box that the layout placed from
  let s = r(C + OFF, 'utf8'); const a = s.indexOf('    /// Where `node` is from the corner of `end`'), b = s.indexOf('    /// The nearest box that would hold an absolutely'), k = s.indexOf('fn is_out_of_flow(');
  if (a < 0 || b < a || k < b) throw Error('offset_from moved');
  w(C + OFF, s.slice(0, a) + q('fix.rs.txt') + '\n' + s.slice(b, k) + q('fix2.rs.txt') + s.slice(k));
}
