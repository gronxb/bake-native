#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::gesture::{Gesture, Phase, Recognizers};
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}
unsafe fn at(doc: &MockDoc, n: *mut Node, p: *mut Node) -> String {
    let (a, b) = (doc.node_rect(n), doc.node_rect(p));
    format!("{},{}", a.x - b.x, a.y - b.y)
}

#[test]
fn rv_values() {
    const V: [&str; 5] = ["visible", "hidden", "clip", "scroll", "auto"];
    unsafe {
        for tag in [Tag::View, Tag::ScrollView, Tag::List, Tag::TextInput] { for x in V { for y in V { for dir in ["ltr", "rtl"] {
            let mut doc = mock_doc();
            let root = doc.root;
            let a = add(&mut doc, root, tag, &format!("overflow-x: {x}; overflow-y: {y}; direction: {dir}; width: 100px; height: 100px; flex-shrink: 0"));
            if tag != Tag::TextInput { add(&mut doc, a, Tag::View, "width: 300px; height: 250px; flex-shrink: 0"); }
            if tag == Tag::List { (*a).list_content_extent = Some((300., 250.)); }
            let row = add(&mut doc, root, Tag::View, "flex-direction: row; width: 100px");
            let f = add(&mut doc, row, tag, &format!("overflow-x: {x}; overflow-y: {y}"));
            if tag != Tag::TextInput { add(&mut doc, f, Tag::View, "width: 300px; height: 20px; flex-shrink: 0"); }
            let col = add(&mut doc, root, Tag::View, "height: 100px; flex-shrink: 0");
            let c = add(&mut doc, col, tag, &format!("overflow-x: {x}; overflow-y: {y}"));
            if tag != Tag::TextInput { add(&mut doc, c, Tag::View, "width: 30px; height: 250px; flex-shrink: 0"); }
            doc.commit(390., 844.);
            let ((sw, sh), range) = doc.node_scroll_metrics(a);
            let s = if dir == "rtl" { -1. } else { 1. };
            let r = doc.node_rect(a);
            let drags: Vec<_> = [(-40. * s, 0.), (0., -40.)].map(|(dx, dy)| {
                let from = (r.x + 50., r.y + 50.);
                doc.gesture_down(7, from, 1, Recognizers { slop: 5., long_press_ms: None, pan: true, pinch: false });
                let moved = doc.gesture_event(7, Phase::Move, (from.0 + dx, from.1 + dy), 2);
                doc.gesture_event(7, Phase::Up, (from.0 + dx, from.1 + dy), 3);
                moved.is_some_and(|(_, g)| g == Some(Gesture::Scroll))
            }).to_vec();
            doc.scroll_to(a, 999. * s, 999., false);
            doc.commit(390., 844.);
            let to = doc.scroll_offset(a);
            println!("VALUE {tag:?} {x} {y} | {dir} | {} {} | {} | {} | {sw} | {sh} | {} | {} | script {to:?} drag {drags:?}", doc.computed_style_prop(a, "overflow-x"), doc.computed_style_prop(a, "overflow-y"),
                range.0 * s + 0., range.1, doc.node_rect(f).w, doc.node_rect(c).h);
        } } } }
        for flow in ["column-reverse", "row-reverse"] { for ov in ["auto auto", "auto hidden", "auto clip", "clip auto", "clip clip", "hidden clip"] { for dir in ["ltr", "rtl"] { for tag in [Tag::View, Tag::ScrollView] {
            let mut doc = mock_doc();
            let root = doc.root;
            let a = add(&mut doc, root, tag, &format!("flex-direction: {flow}; overflow: {ov}; direction: {dir}; width: 100px; height: 100px; flex-shrink: 0"));
            let c = add(&mut doc, a, Tag::View, "width: 300px; height: 250px; flex-shrink: 0");
            doc.commit(390., 844.);
            let first = at(&doc, c, a);
            doc.scroll_to(a, 999., 999., false); doc.commit(390., 844.);
            let p = doc.scroll_offset(a);
            doc.scroll_to(a, -999., -999., false); doc.commit(390., 844.);
            let m = doc.scroll_offset(a);
            println!("REV {tag:?} {flow} {ov} {dir}: at {first}, max {},{}, min {},{}", p.0, p.1, m.0, m.1);
        } } } }
        for ov in ["auto hidden", "auto clip", "clip auto", "hidden clip", "clip clip", "auto auto"] {
            let mut doc = mock_doc();
            let root = doc.root;
            let o = add(&mut doc, root, Tag::View, "overflow: auto; width: 200px; height: 200px; flex-shrink: 0");
            add(&mut doc, o, Tag::View, "height: 50px; flex-shrink: 0");
            let a = add(&mut doc, o, Tag::View, &format!("overflow: {ov}; width: 100px; height: 400px; flex-shrink: 0"));
            add(&mut doc, a, Tag::View, "height: 30px; width: 300px; flex-shrink: 0");
            let s = add(&mut doc, a, Tag::View, "position: sticky; top: 5px; left: 7px; width: 20px; height: 20px; flex-shrink: 0");
            add(&mut doc, a, Tag::View, "width: 300px; height: 900px; flex-shrink: 0");
            add(&mut doc, o, Tag::View, "height: 500px; flex-shrink: 0");
            doc.commit(390., 844.);
            doc.scroll_to(o, 0., 120., false); doc.scroll_to(a, 60., 80., false); doc.commit(390., 844.);
            println!("STICKY {ov}: in box {}, in outer {}, a {:?}, o {:?}", at(&doc, s, a), at(&doc, s, o), doc.scroll_offset(a), doc.scroll_offset(o));
        }
        for ov in ["visible", "clip", "auto clip", "clip auto", "hidden clip", "clip hidden"] {
            let mut doc = mock_doc();
            doc.load_stylesheet(&format!("body {{ margin: 0 }} html {{ overflow: {ov} }}"));
            let root = doc.root;
            add(&mut doc, root, Tag::View, "width: 900px; height: 3000px; flex-shrink: 0");
            doc.commit(390., 844.);
            doc.scroll_to(root, 999., 999., false); doc.commit(390., 844.);
            println!("ROOT {ov}: {:?} range {:?}", doc.scroll_offset(root), doc.node_scroll_metrics(root).1);
        }
        // The style object: 1 is what `hidden` and `clip` both become.
        for (how, key) in [("css clip, own 1", 1.), ("css clip, own 2", 2.)] {
            let mut doc = mock_doc();
            doc.load_stylesheet(".a { overflow: auto clip; width: 100px; height: 100px; flex-shrink: 0 }");
            let root = doc.root;
            let a = add(&mut doc, root, Tag::View, "");
            doc.set_class_list(a, "a");
            add(&mut doc, a, Tag::View, "width: 300px; height: 250px; flex-shrink: 0");
            doc.commit(390., 844.);
            let before = doc.host.scroll_ranges.clone();
            doc.set_style(a, bake_core::style_keys::StyleKey::OverflowY, key, bake_core::style_keys::UNIT_POINT);
            doc.commit(390., 844.);
            println!("OWN {how}: {} range {:?}, host {:?} then {:?}", doc.computed_style_prop(a, "overflow"), doc.node_scroll_metrics(a).1, before.last().map(|r| (r.x, r.y)), doc.host.scroll_ranges.last().map(|r| (r.x, r.y)));
        }
    }
}
