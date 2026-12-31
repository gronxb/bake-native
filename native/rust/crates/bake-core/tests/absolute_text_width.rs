//! The core gives an absolutely positioned text that changes its new width without a layout where it can (`absolute_text_width`).
//! The box must be the one that a layout gives, also when a size of the text is a keyword. Each character is 6px wide.
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Each sizing keyword in each size that the layout supports it in, and none.
const SIZES: [&str; 11] = [
    "",
    "width: min-content",
    "width: max-content",
    "width: fit-content",
    "height: min-content",
    "height: max-content",
    "height: fit-content",
    "min-width: min-content",
    "min-width: max-content",
    "max-width: min-content",
    "max-width: max-content",
];
/// One word, more words that fit beside each other in the parent, and words that do not.
const TEXTS: [&str; 4] = ["12", "34 5", "123 4567", "a text that is wider than its parent"];

/// A text in a parent of 100px that is not at the corner of the page, after its first layout.
fn page(size: &str, text: &str) -> (Box<MockDoc>, *mut Node) {
    let mut doc = mock_doc();
    // SAFETY: the nodes belong to this document and are used only here.
    unsafe {
        doc.load_stylesheet(&format!(
            "body {{ margin: 0 }} .parent {{ position: absolute; left: 24px; top: 120px; width: 100px; height: 200px }}
             .text {{ position: absolute; left: 5px; top: 7px; padding: 3px; font-size: 10px; line-height: 12px; {size} }}"
        ));
        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "parent");
        doc.insert_node(doc.root, parent, null_mut());
        let node = doc.create_node(Tag::Text);
        doc.set_class_list(node, "text");
        doc.set_text(node, text);
        doc.insert_node(parent, node, null_mut());
        doc.commit(300., 400.);
        (doc, node)
    }
}

fn frame(doc: &MockDoc, node: *mut Node) -> [f32; 4] {
    // SAFETY: the node belongs to this document.
    let f = unsafe { doc.node_rect(node) };
    [f.x, f.y, f.w, f.h]
}

#[test]
fn a_text_that_changes_has_the_box_of_a_new_text() {
    let mut wrong = Vec::new();
    for size in SIZES {
        for old in TEXTS {
            for new in TEXTS.into_iter().filter(|new| *new != old) {
                let (mut doc, node) = page(size, old);
                // SAFETY: the node belongs to this document.
                unsafe {
                    doc.set_text(node, new);
                    doc.commit(300., 400.);
                }
                let (fresh, same) = page(size, new);
                let (found, expected) = (frame(&doc, node), frame(&fresh, same));
                if found != expected {
                    wrong.push(format!("{size:?}, {old:?} to {new:?}: {found:?}, not {expected:?}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{}:\n{}", wrong.len(), wrong.join("\n"));
}

/// The sizes that are as wide as the whole text need no layout for a text of the same height.
#[test]
fn a_text_as_wide_as_its_line_changes_without_a_layout() {
    for size in SIZES.into_iter().filter(|size| !size.contains("-width") && *size != "width: min-content") {
        let (mut doc, node) = page(size, "12");
        let (runs, before) = (doc.layout_runs, frame(&doc, node));
        // SAFETY: the node belongs to this document.
        unsafe {
            doc.set_text(node, "34 5");
            doc.commit(300., 400.);
        }
        assert_eq!(doc.layout_runs, runs, "{size:?}: a layout");
        assert_eq!((before[2], frame(&doc, node)[2]), (18., 30.), "{size:?}: the width");
    }
}
