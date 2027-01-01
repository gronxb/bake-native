//! How far each page of PAGES scrolls, as the host reads it. SIDE comes from the workflow.
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
use bake_core::{events::bounding_client_rect, node::Node, tags::{DISPLAY_CONTENTS, Tag}};
use std::ptr::null_mut;
use support::MockDoc;

/// The widest view in the view of the page, as iOS asks UIKit.
unsafe fn widest(children: &[*mut Node]) -> f32 {
    children.iter().fold(0., |right, &c| {
        if (*c).computed.display == DISPLAY_CONTENTS { return right.max(widest(&(*c).children)); }
        if (*c).computed.is_hidden() { return right; }
        let f = bounding_client_rect(c);
        right.max(f.x + f.w)
    })
}
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}
#[test]
fn pages() {
    for (i, line) in include_str!("pages.txt").lines().enumerate() {
        let f: Vec<&str> = line.split('|').collect();
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(f[0]);
            let root = doc.root;
            for kid in f[1].split(" / ") {
                let (outer, inner) = kid.split_once('>').map_or((kid, None), |(a, b)| (a, Some(b)));
                let node = add(&mut doc, root, outer);
                if let Some(inner) = inner { add(&mut doc, node, inner); }
            }
            doc.commit(280., 160.);
            let (w, h, finger) = size(&doc);
            let start = (*root).scroll_x;
            let rtl = f[0].contains("rtl");
            let free = !doc.root_scroll_locked();
            let past = |end: f32, window: f32| if free { (end - window).max(0.) } else { 0. };
            // A right-to-left page is right when it starts at its end.
            let way = (w - 280.).max(0.);
            let way = if rtl && (way - start).abs() > 1. || !rtl && start != 0. { -99. } else { way };
            println!("G|{i}|{}|{}|{}", if free && finger { way } else { 0. }, past(h, 160.), way);
        }
    }
}
