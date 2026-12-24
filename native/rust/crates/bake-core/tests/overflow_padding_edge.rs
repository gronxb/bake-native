//! CSS Overflow 3 §3: `overflow` clips at the padding edge. The border belongs to the box itself.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 }
    .clip { width: 100px; height: 40px; overflow: hidden }
    .bordered { position: relative; border: 3px solid #000 }
    .unequal { position: relative; border: 0 solid #000; border-bottom-width: 6px }
    .shown { overflow: visible }
    .cover { position: absolute; top: -10px; left: -10px; width: 200px; height: 200px }";

unsafe fn div(doc: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    doc
}

/// Desktop pointers come through this hit test. The child covers the whole box and its border.
#[test]
fn a_clipping_box_keeps_the_touch_on_its_border() {
    unsafe {
        type Points = &'static [(f32, f32)];
        let cases: [(&str, Tag, Points, Points); 4] = [
            ("clip bordered", Tag::View, &[(50., 1.), (50., 38.), (1., 20.), (98., 20.)], &[(50., 4.), (4., 20.)]),
            ("clip bordered", Tag::ScrollView, &[(50., 1.), (50., 38.)], &[(50., 20.)]),
            ("clip unequal", Tag::View, &[(50., 36.)], &[(50., 1.), (1., 20.), (50., 32.)]),
            // Without a clip the child shows over the border and takes the touch there.
            ("clip bordered shown", Tag::View, &[], &[(50., 1.), (1., 20.)]),
        ];
        for (class, tag, border, inside) in cases {
            let mut doc = page();
            let root = doc.root;
            let clip = div(&mut doc, root, tag, class);
            let cover = div(&mut doc, clip, Tag::View, "cover");
            doc.commit(300., 400.);
            for &(x, y) in border {
                assert_eq!(doc.hit_test(x, y), clip, "{class} {tag:?}: the border at {x}, {y}");
            }
            for &(x, y) in inside {
                assert_eq!(doc.hit_test(x, y), cover, "{class} {tag:?}: the child at {x}, {y}");
            }
        }
    }
}
