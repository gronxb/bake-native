//! An ordinary class change of boxes with a text of their own: how many texts the host gets, and whether it needs them.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, OwnedTextRuns};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

fn texts(d: &MockDoc) -> Vec<OwnedTextRuns> { d.host.views.values().filter_map(|v| v.text_runs.clone()).collect() }
#[test]
fn rv_more_sends() {
    unsafe {
        for (what, before, after) in [
            ("a hidden box shows", "display: none", "display: flex"),
            ("a box hides", "display: flex", "display: none"),
            ("block to grid", "display: block", "display: grid"),
            ("flex to grid", "display: flex", "display: grid"),
            ("block to flex, with spaces that go", "display: block; white-space: pre-line", "display: flex; white-space: pre-line"),
            ("padding", "padding: 1px", "padding: 2px"),
        ] {
            let mut d = mock_doc();
            d.set_stylesheet("app.css", &format!(".h {{ {before} }} .h.n {{ {after} }}"));
            let root = d.root;
            let boxes: Vec<*mut Node> = (0..100).map(|_| {
                let b = d.create_node(Tag::View);
                d.set_class_list(b, "h n");
                let t = d.create_node(Tag::Text);
                d.set_attr(t, "data-bake-text", Some(""));
                d.set_text(t, " words ");
                d.insert_node(b, t, null_mut());
                d.insert_node(root, b, null_mut());
                b
            }).collect();
            // Every text has a view and was sent in both states before the count.
            for class in ["h n", "h", "h n", "h"] { for &b in &boxes { d.set_class_list(b, class); } d.commit(320., 480.); }
            let old = texts(&d);
            d.host.calls.clear();
            for &b in &boxes { d.set_class_list(b, "h n"); }
            d.commit(320., 480.);
            let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
            let now = texts(&d);
            let moved = old.iter().zip(&now).filter(|(a, b)| a != b).count();
            println!("MORE {what}: {sent} texts sent of 100, {moved} of them differ from before, {} host calls", d.host.calls.len());
        }
    }
}
