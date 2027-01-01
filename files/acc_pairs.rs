#![allow(unsafe_op_in_unsafe_fn)]
// Every ordered pair of two-word `overflow` values, in 4 flows, 2 directions, 3 content sizes. `:active` turns the first into the second.
// Steps: 0 scrolled by (60,70) from the start, 1 pressed, 2 scrolled to the far end, 3 released, 4 to the far end, 5 pressed.
mod support;
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::{fmt::Write, ptr::null_mut};
use support::mock_doc;
const W: [&str; 5] = ["visible", "clip", "hidden", "auto", "scroll"];

#[test]
fn acc_pairs() {
    let env = |k: &str| std::env::var(k).unwrap();
    let (part, tag) = (env("ACC_PART").parse::<usize>().unwrap(), if env("ACC_TAG") == "View" { Tag::View } else { Tag::ScrollView });
    let (mut out, mut id) = (String::new(), 0);
    for a in 0..25 { for b in 0..25 { for flow in ["column", "column-reverse", "row", "row-reverse"] { for dir in ["ltr", "rtl"] { for (w, h) in [(300, 250), (300, 50), (50, 250)] {
        id += 1;
        if id % 5 != part { continue; }
        unsafe {
            let (from, to) = ([W[a / 5], W[a % 5]], [W[b / 5], W[b % 5]]);
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow}; overflow: {} }} .b:active {{ overflow: {} }} .c {{ width: {w}px; height: {h}px; flex-shrink: 0 }}", from.join(" "), to.join(" ")));
            let (node, kid) = (doc.create_node(tag), doc.create_node(Tag::View));
            (doc.set_class_list(node, "b"), doc.set_class_list(kid, "c"));
            let root = doc.root;
            (doc.insert_node(root, node, null_mut()), doc.insert_node(node, kid, null_mut()));
            doc.commit(390., 844.);
            let sx = if (dir == "rtl") != (flow == "row-reverse") { -1. } else { 1. };
            let sy = if flow == "column-reverse" { -1. } else { 1. };
            let scrolls = |v: [&str; 2]| v.iter().any(|w| *w == "auto" || *w == "scroll") || v.contains(&"visible") && v.contains(&"hidden");
            for step in 0..6 {
                let now = if matches!(step, 1 | 2 | 5) { to } else { from };
                (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
                let layouts = doc.layout_runs;
                match step {
                    1 | 5 => doc.input.set_active(node),
                    3 => doc.input.set_active(null_mut()),
                    _ => if scrolls(now) { let (x, y) = if step == 0 { (60., 70.) } else { (999., 999.) }; doc.scroll_to(node, x * sx, y * sy, false); }
                }
                doc.commit(390., 844.);
                let (o, r, k) = (doc.scroll_offset(node), doc.node_rect(node), doc.node_rect(kid));
                let count = |f: fn(&HostCall) -> bool| doc.host.calls.iter().filter(|c| f(c)).count();
                writeln!(out, "{id} {step}|{}|{:.1},{:.1}|{}|{:.1},{:.1}|{},{},{},{}", doc.computed_style_prop(node, "overflow"), o.0 + 0., o.1 + 0., doc.host.scroll_events.len(), k.x - r.x, k.y - r.y,
                    doc.host.scroll_ranges.len(), count(|c| matches!(c, HostCall::SetScrollTo { .. })), count(|c| matches!(c, HostCall::SetFrame { .. })), doc.layout_runs - layouts).unwrap();
            }
        }
    } } } } }
    std::fs::write(env("ACC_OUT"), out).unwrap();
}
