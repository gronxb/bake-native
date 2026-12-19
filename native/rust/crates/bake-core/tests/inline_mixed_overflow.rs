#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

unsafe fn doc_with(css: &str) -> Box<Doc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let n = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(n, class);
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

unsafe fn rect_in(n: *mut Node, ancestor: *mut Node) -> [f32; 4] {
    let f = (*n).applied.frame.expect("node frame");
    let (mut x, mut y) = (f.x, f.y);
    let mut p = (*n).parent;
    while p != ancestor {
        let pf = (*p).applied.frame.expect("ancestor frame");
        x += pf.x;
        y += pf.y;
        p = (*p).parent;
    }
    [x, y, f.w, f.h]
}

/// Regression: `display: contents` inside a `display: flex` (row) parent must preserve horizontal
/// flex-row layout (and gap) instead of stacking children vertically like a block box.
#[test]
fn display_contents_inside_flex_row_parent_lays_out_children_horizontally() {
    unsafe {
        let mut doc = doc_with(
            "body { margin: 0 }
             .flex-row { display: flex; flex-direction: row; gap: 8px; width: 300px; }
             .contents { display: contents; }
             .item { width: 40px; height: 20px; }",
        );
        let root = doc.root;
        let row = el(&mut doc, root, Tag::View, "flex-row");
        let wrap = el(&mut doc, row, Tag::View, "contents");
        let a = el(&mut doc, wrap, Tag::View, "item");
        let b = el(&mut doc, wrap, Tag::View, "item");

        doc.commit(390.0, 844.0);
        let ra = rect_in(a, row);
        let rb = rect_in(b, row);
        assert!(
            (ra[0] - 0.0).abs() < 0.5 && (rb[0] - 48.0).abs() < 0.5,
            "display:contents children inside flex row (gap: 8px) must sit side-by-side at x=0 and x=48: a={ra:?} b={rb:?}"
        );
        assert!(
            (ra[1] - rb[1]).abs() < 0.5,
            "display:contents children inside flex row must share the same y: a={ra:?} b={rb:?}"
        );
    }
}
