#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::mock_doc;
const W: [&str; 5] = ["visible", "clip", "hidden", "auto", "scroll"];
fn scrolls(w: &str) -> bool { !["visible", "clip"].contains(&w) }
// A box with a CSS class and one value of the element's style object. from -> to -> from, with and without a layout.
#[test]
fn rv_mix() {
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] { for dir in ["ltr", "rtl"] { for layout in [false, true] {
            for (own, key, num, word) in [("none", StyleKey::Overflow, 0., ""), ("x", StyleKey::OverflowX, 0., "visible"), ("x", StyleKey::OverflowX, 1., "hidden"), ("x", StyleKey::OverflowX, 2., "auto"),
                ("y", StyleKey::OverflowY, 0., "visible"), ("y", StyleKey::OverflowY, 1., "hidden"), ("y", StyleKey::OverflowY, 2., "auto"), ("both", StyleKey::Overflow, 0., "visible"), ("both", StyleKey::Overflow, 1., "hidden"), ("both", StyleKey::Overflow, 2., "auto")] {
                for a in 0..25 { for b in 0..25 { if a == b { continue; }
                    let css = |i: usize| (W[i / 5], W[i % 5]);
                    let words = |i: usize| { let (mut x, mut y) = css(i); if own == "x" || own == "both" { x = word; } if own == "y" || own == "both" { y = word; } let (p, q) = (scrolls(x), scrolls(y)); if x == "visible" && q { x = "auto"; } if y == "visible" && p { y = "auto"; } (x, y) };
                    let s = if dir == "rtl" { -1. } else { 1. };
                    let mut doc = mock_doc();
                    let (f, t) = (css(a), css(b));
                    doc.load_stylesheet(&format!(".b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir} }} .a {{ overflow: auto }} .p {{ overflow: {} {} }} .q {{ overflow: {} {} }}", f.0, f.1, t.0, t.1));
                    let (node, content, side) = (doc.create_node(tag), doc.create_node(Tag::View), doc.create_node(Tag::View));
                    let root = doc.root;
                    doc.insert_node(root, node, null_mut()); doc.insert_node(root, side, null_mut()); doc.insert_node(node, content, null_mut());
                    doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
                    doc.set_class_list(node, "b a"); doc.commit(390., 844.);
                    doc.scroll_to(node, 60. * s, 70., false); doc.commit(390., 844.);
                    if own != "none" { doc.set_style(node, key, num, UNIT_POINT); }
                    let (mut kept, mut line) = ((60. * s, 70.), String::new());
                    for (k, i) in [a, b, a].into_iter().enumerate() {
                        (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
                        doc.set_class_list(node, if i == a { "b p" } else { "b q" });
                        if layout { doc.set_attr(side, "style", Some(&format!("width: {}px; height: 9px", 10 + k))); }
                        doc.commit(390., 844.);
                        let w = words(i); let some = scrolls(w.0) || scrolls(w.1);
                        if some { kept = (if w.0 == "clip" { 0. } else { kept.0 }, if w.1 == "clip" { 0. } else { kept.1 }); }
                        let want = if some || tag == Tag::ScrollView { kept } else { (0., 0.) };
                        let o = doc.scroll_offset(node);
                        let told = doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetScrollTo { .. })).count();
                        line += &format!(" ; {} {} {}", if (o.0 - want.0).abs() < 0.01 && (o.1 - want.1).abs() < 0.01 { "ok".into() } else { format!("({},{})!=({},{})", o.0, o.1, want.0, want.1) }, w.0.to_owned() + "/" + w.1, format!("e{} s{} r{} k{}", doc.host.scroll_events.len(), told, doc.host.scroll_ranges.len(), (*node).effective_view_kind()));
                    }
                    println!("MIX {tag:?} {dir} layout={layout} own {own}:{word} | {} {} > {} {}{line}", f.0, f.1, t.0, t.1);
                } }
            }
        } } }
    }
}
