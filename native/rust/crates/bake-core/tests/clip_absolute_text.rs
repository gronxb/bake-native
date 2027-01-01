#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// An absolute text in a card inside a scroll box.
unsafe fn page(dir: &str, flow: &str, from: &str, to: &str, text: &str) -> (Box<MockDoc>, *mut Node, *mut Node, *mut Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!(
        "body {{ margin: 0 }} .box {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow}; overflow: {from} }} .box:active {{ overflow: {to} }}
         .card {{ position: relative; width: 300px; height: 250px; flex-shrink: 0; direction: ltr }}
         .text {{ position: absolute; left: 5px; top: 7px; font-size: 10px; line-height: 12px }}"
    ));
    let (b, c, t) = (doc.create_node(Tag::View), doc.create_node(Tag::View), doc.create_node(Tag::Text));
    doc.set_class_list(b, "box");
    doc.set_class_list(c, "card");
    doc.set_class_list(t, "text");
    doc.set_text(t, text);
    let root = doc.root;
    doc.insert_node(root, b, null_mut());
    doc.insert_node(b, c, null_mut());
    doc.insert_node(c, t, null_mut());
    doc.commit(390., 844.);
    (doc, b, c, t)
}

/// The text changes without a layout, so the layout still has its old width. `hidden` and `clip` move the start of the content
/// around it, also without one. The text keeps the width that it has in a new page, in the core and in the frame of the host.
#[test]
fn an_absolute_text_keeps_its_new_width_when_the_content_start_moves() {
    let mut wrong = Vec::new();
    unsafe {
        for (dir, flow, from, to) in [
            ("ltr", "column", "auto hidden", "auto clip"),
            ("ltr", "column-reverse", "auto hidden", "auto clip"),
            ("ltr", "column-reverse", "auto clip", "auto hidden"),
            ("rtl", "column", "hidden auto", "clip auto"),
            ("rtl", "column", "clip auto", "hidden auto"),
            ("ltr", "column-reverse", "auto hidden", "auto hidden; opacity: 0.5"),
        ] {
            for when in ["same commit", "commit before"] {
                let (mut doc, b, _, t) = page(dir, flow, from, to, "12");
                let layouts = doc.layout_runs;
                doc.set_text(t, "a longer text");
                if when == "commit before" {
                    doc.commit(390., 844.);
                }
                let mid = doc.node_rect(t).w;
                doc.input.set_active(b);
                doc.commit(390., 844.);
                let (w, runs) = (doc.node_rect(t).w, doc.layout_runs - layouts);
                let host = doc.host.views[&bake_host::MockViewId((*t).view as usize)].frame.map(|f| f.w);
                doc.commit(390., 844.);
                let later = doc.node_rect(t).w;
                let (fresh, _, _, same) = page(dir, flow, from, to, "a longer text");
                let new = fresh.node_rect(same).w;
                if (w, host, later) != (new, Some(new), new) {
                    wrong.push(format!("{dir} {flow} [{from}] -> [{to}] {when}: layouts {runs}, width before {mid}, after {w}, host {host:?}, next commit {later}, new page {new}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
