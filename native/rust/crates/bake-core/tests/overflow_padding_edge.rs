//! CSS Overflow 3 §3: `overflow` clips at the padding edge. The border belongs to the box itself.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 }
    .clip { width: 100px; height: 40px; overflow: hidden }
    .bordered { position: relative; border: 3px solid #000 }
    .unequal { position: relative; border: 0 solid #000; border-bottom-width: 6px }
    .loose { border: 3px solid #000 }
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

/// The box is not `position: relative`, so it does not contain the child and does not cut it (Overflow 3
/// §3). `document.elementFromPoint` in Chromium 159 gives the child at each of these points.
#[test]
fn a_child_that_the_box_does_not_contain_takes_the_touch_over_its_border() {
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] {
            let mut doc = page();
            let root = doc.root;
            let clip = div(&mut doc, root, tag, "clip loose");
            let cover = div(&mut doc, clip, Tag::View, "cover");
            doc.commit(300., 400.);
            let view = |node: *mut Node| MockViewId((*node).view as usize);
            assert!(doc.host.views[&view(root)].children.contains(&view(cover)), "{tag:?}: the box does not cut it");
            for (x, y) in [(50., 1.), (50., 38.), (1., 20.), (98., 20.), (50., 20.), (150., 100.)] {
                assert_eq!(doc.hit_test(x, y), cover, "{tag:?}: at {x}, {y}");
            }
        }
    }
}
