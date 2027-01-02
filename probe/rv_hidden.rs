//! How many texts go to the host when a class shows 100 hidden boxes, and when it hides them again. No text changes.
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

#[test]
fn rv_hidden() {
    unsafe {
        unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
            unsafe {
                let node = doc.create_node(tag);
                doc.set_class_list(node, class);
                if class.is_empty() { doc.set_attr(node, "data-bake-text", Some("")); }
                if !text.is_empty() { doc.set_text(node, text); }
                doc.insert_node(parent, node, null_mut());
                node
            }
        }
        for kind in ["own element", "no element"] {
            for start in ["page", "page on"] {
                let mut doc = mock_doc();
                doc.set_stylesheet("app.css", ".box { display: none } .on .box { display: flex } .text { color: black }");
                let root = doc.root;
                let page = add(&mut doc, root, Tag::View, start, "");
                for _ in 0..100 {
                    let b = add(&mut doc, page, Tag::View, "box", "");
                    add(&mut doc, b, Tag::Text, if kind == "own element" { "text" } else { "" }, "some words");
                }
                let mut log = vec![];
                for class in [start, "page on", "page", "page on", "page", "page on"] {
                    doc.host.calls.clear();
                    doc.set_class_list(page, class);
                    doc.commit(320., 480.);
                    let sent = doc.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
                    log.push(format!("{}: {sent} texts, {} calls", if class == "page on" { "shown" } else { "hidden" }, doc.host.calls.len()));
                }
                println!("HIDDEN {kind}, starts {}: {}", if start == "page on" { "shown" } else { "hidden" }, log.join(" | "));
            }
        }
    }
}
