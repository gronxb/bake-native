#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::{io::Write, ptr::null_mut};
use support::mock_doc;

// Every pair of 256 states: a CSS class with 4 x 4 words, and the style object with no word, visible, hidden or auto on each axis.
// Scrolled under `auto`, then the first state, then the second. RV_PART: 0 to 3, the element and the direction.
const W: [&str; 4] = ["visible", "clip", "hidden", "auto"];
fn scrolls(w: &str) -> bool { !["visible", "clip"].contains(&w) }
fn words(s: usize) -> (&'static str, &'static str) {
    let (cx, cy, ox, oy) = (s & 3, s >> 2 & 3, s >> 4 & 3, s >> 6 & 3);
    let pick = |css: usize, own: usize| if own == 0 { W[css] } else { ["visible", "hidden", "auto"][own - 1] };
    let (mut x, mut y) = (pick(cx, ox), pick(cy, oy));
    let (p, q) = (scrolls(x), scrolls(y));
    if x == "visible" && q { x = "auto"; }
    if y == "visible" && p { y = "auto"; }
    (x, y)
}
#[test]
fn rv_full() {
    let part: usize = std::env::var("RV_PART").unwrap().parse().unwrap();
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("RV_OUT").unwrap()).unwrap());
    let tag = [Tag::View, Tag::ScrollView][part & 1];
    let dir = ["ltr", "rtl"][part >> 1];
    let s = if dir == "rtl" { -1. } else { 1. };
    let mut css = format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir} }} .a {{ overflow: auto }} ");
    for x in 0..4 { for y in 0..4 { css += &format!(".c{} {{ overflow: {} {} }} ", x + 4 * y, W[x], W[y]); } }
    unsafe {
        for a in 0..256 { for b in 0..256 {
            if a == b { continue; }
            let mut doc = mock_doc();
            doc.load_stylesheet(&css);
            let (node, content) = (doc.create_node(tag), doc.create_node(Tag::View));
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
            doc.insert_node(node, content, null_mut());
            doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
            doc.set_class_list(node, "b a");
            doc.commit(390., 844.);
            doc.scroll_to(node, 60. * s, 70., false);
            doc.commit(390., 844.);
            let mut kept = (60. * s, 70.);
            let mut line = format!("{tag:?} {dir} {a} {b}");
            for st in [a, b] {
                (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
                doc.set_class_list(node, &format!("b c{}", st & 15));
                for (key, own) in [(StyleKey::OverflowX, st >> 4 & 3), (StyleKey::OverflowY, st >> 6 & 3)] {
                    doc.set_style(node, key, (own as i32 - 1).max(0) as f64, if own == 0 { UNIT_UNSET } else { UNIT_POINT });
                }
                doc.commit(390., 844.);
                let w = words(st);
                let some = scrolls(w.0) || scrolls(w.1);
                if some { kept = (if w.0 == "clip" { 0. } else { kept.0 }, if w.1 == "clip" { 0. } else { kept.1 }); }
                let want = if some { kept } else { (0., 0.) };
                let o = doc.scroll_offset(node);
                let (r, c) = (doc.node_rect(node), doc.node_rect(content));
                let value = doc.computed_style_prop(node, "overflow");
                let mut h = DefaultHasher::new();
                let (mut sends, mut frames, mut other) = (0, 0, 0);
                for call in &doc.host.calls { match call { HostCall::SetScrollTo { .. } => sends += 1, HostCall::SetFrame { .. } => frames += 1, _ => other += 1 } format!("{call:?}").hash(&mut h); }
                format!("{:?}", doc.host.scroll_ranges.iter().map(|r| (r.x, r.y)).collect::<Vec<_>>()).hash(&mut h);
                let m = doc.node_scroll_metrics(node);
                line += &format!(" | {}/{} {} {} | {},{} {},{} | {},{} | e{} s{} r{} f{} o{} | {:?} {:?} k{} {:016x}", w.0, w.1, value.replace(' ', "/"), u8::from(some), o.0, o.1, want.0, want.1, c.x - r.x, c.y - r.y, doc.host.scroll_events.len(), sends, doc.host.scroll_ranges.len(), frames, other,
                    m.0, m.1, (*node).effective_view_kind(), h.finish());
            }
            writeln!(out, "{}", line.replace("-0 ", "0 ").replace("-0,", "0,")).unwrap();
        } }
    }
}
