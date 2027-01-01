#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::{collections::{BTreeMap, BTreeSet}, ptr::null_mut};
use support::mock_doc;

// What one added row costs in a box of 100 x 100 that scrolls, with rows of 300 x 20.
#[test]
fn rv_append() {
    unsafe { for tag in [Tag::View, Tag::ScrollView] { for (name, dir, flow, row, first) in [
        ("a rtl, same width, last", "rtl", "column", "width: 300px", false),
        ("b rtl, wider, last", "rtl", "column", "width: 340px", false),
        ("c column-reverse, last child (top)", "ltr", "column-reverse", "width: 300px", false),
        ("c2 column-reverse, first child (bottom)", "ltr", "column-reverse", "width: 300px", true),
        ("d ltr, same width, last", "ltr", "column", "width: 300px", false),
        ("d2 ltr, wider, last", "ltr", "column", "width: 340px", false),
        ("e rtl, no row, a colour changes", "rtl", "column", "", false),
    ] { for count in [10usize, 100] { for scrolled in [false, true] {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow}; overflow: auto }} .r {{ height: 20px; flex-shrink: 0 }}"));
        let (root, node) = (doc.root, doc.create_node(tag));
        doc.set_class_list(node, "b");
        doc.insert_node(root, node, null_mut());
        let mut kids = vec![];
        for _ in 0..count {
            let kid = doc.create_node(Tag::View);
            (doc.set_class_list(kid, "r"), doc.set_attr(kid, "style", Some("width: 300px")));
            doc.insert_node(node, kid, null_mut());
            kids.push(kid);
        }
        doc.commit(390., 844.);
        if scrolled { doc.scroll_to(node, if dir == "rtl" { -60. } else { 60. }, if flow == "column" { 50. } else { -50. }, false); }
        doc.commit(390., 844.);
        doc.take_layout_report();
        let mut state = doc.host.views.clone();
        let before: Vec<_> = kids.iter().map(|&k| doc.host.views[&MockViewId((*k).view as usize)].frame).collect();
        let (read, layouts, ranges) = (doc.scroll_offset(node), doc.layout_runs, doc.host.scroll_ranges.len());
        (doc.host.calls.clear(), doc.host.scroll_events.clear());
        if row.is_empty() { doc.set_attr(kids[0], "style", Some("width: 300px; background-color: red")); } else {
            let new = doc.create_node(Tag::View);
            (doc.set_class_list(new, "r"), doc.set_attr(new, "style", Some(row)));
            doc.insert_node(node, new, if first { kids[0] } else { null_mut() });
        }
        doc.commit(390., 844.);
        let old: BTreeSet<_> = kids.iter().map(|&k| (*k).view as usize).collect();
        let (mut to_old, mut same, mut to_other, mut sent, mut other) = (0, 0, 0, vec![], BTreeMap::<String, u32>::new());
        for call in &doc.host.calls { match call {
            HostCall::SetFrame { view, frame } => {
                if old.contains(&view.0) { to_old += 1 } else { to_other += 1 }
                if let Some(s) = state.get_mut(view) { if s.frame == Some(*frame) { same += 1 } s.frame = Some(*frame); }
            }
            HostCall::SetScrollTo { x, y, .. } => sent.push((*x, *y)),
            call => *other.entry(format!("{call:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_default() += 1,
        } }
        let changed = kids.iter().zip(&before).filter(|&(&k, old)| doc.host.views[&MockViewId((*k).view as usize)].frame != *old).count();
        let told: Vec<_> = doc.host.scroll_ranges[ranges..].iter().map(|r| (r.x, r.y)).collect();
        println!("APPEND {name} | {tag:?} | {count} | {scrolled} | {to_old} | {to_other} | {same} | {changed} | {} {told:?} | {} {sent:?} | {} | {} | {} | {read:?} {:?} | {other:?} | {:?} {:?}", told.len(), sent.len(), doc.layout_runs - layouts, doc.host.scroll_events.len(), doc.take_layout_report(), doc.scroll_offset(node), before[0].map(|f| (f.x, f.y)), doc.host.views[&MockViewId((*kids[0]).view as usize)].frame.map(|f| (f.x, f.y)));
    } } } } }
}
