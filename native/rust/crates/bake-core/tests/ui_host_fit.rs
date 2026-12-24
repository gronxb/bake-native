//! `<Host matchContents>` of `@bake-native/<renderer>/ui`: `ui.css` makes the box as wide as its content,
//! in a parent that stretches it, in a row and in a parent narrower than the content. The widths are
//! what CSS Sizing gives a `width: fit-content` box.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc as Doc, mock_doc};

const UI: &str = include_str!("../../../../../packages/core/src/ui/ui.css");
const APP: &str = "
    body { margin: 0 }
    .column { display: flex; flex-direction: column }
    .row { display: flex; flex-direction: row }
    .narrow { width: 100px }
    .chips { display: flex; flex-direction: row; flex-wrap: wrap }
    .chip { flex: none; width: 40px; height: 20px }
    .pad { padding: 0 8px }
    .full { width: 100% }
";
const FIT: &str = "bake-ui-host bake-ui-fit";

unsafe fn view(doc: &mut Doc, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

/// The size of a Host with three chips of 40 x 20 that wrap, in `parent` and a root of `root` px.
fn host_size(host: &str, parent: &str, root: f32) -> (f32, f32) {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(&format!("{UI}{APP}"));
        let top = doc.root;
        let parent = view(&mut doc, top, parent);
        let host = view(&mut doc, parent, host);
        let chips = view(&mut doc, host, "chips");
        for _ in 0..3 {
            view(&mut doc, chips, "chip");
        }
        doc.commit(root, 300.0);
        let rect = doc.node_rect(host);
        (rect.w, rect.h)
    }
}

#[test]
fn a_fitted_host_is_as_wide_as_its_content() {
    for root in [390.0, 200.0] {
        for parent in ["column", "row"] {
            assert_eq!(
                host_size(FIT, parent, root),
                (120.0, 20.0),
                "{parent} in {root}"
            );
        }
    }
    assert_eq!(
        host_size(&format!("{FIT} pad"), "column", 390.0),
        (136.0, 20.0)
    );
}

#[test]
fn a_fitted_host_wraps_its_content_in_a_narrower_parent() {
    assert_eq!(host_size(FIT, "column narrow", 390.0), (100.0, 40.0));
    assert_eq!(host_size(FIT, "row narrow", 390.0), (100.0, 40.0));
    assert_eq!(
        host_size(FIT, "column", 100.0),
        (100.0, 40.0),
        "a root smaller than the content"
    );
}

#[test]
fn only_match_contents_fits_and_a_width_of_the_app_wins() {
    assert_eq!(host_size("bake-ui-host", "column", 390.0).0, 390.0);
    assert_eq!(host_size(&format!("{FIT} full"), "column", 390.0).0, 390.0);
}
