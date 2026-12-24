//! CSS Overflow 3 §3: a box clips at its padding edge, and only what it contains. A positioned box whose
//! containing block lies outside a clipping box is not cut by it, nor moved by its scrolling.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 }
    .clip { width: 100px; height: 40px; overflow: hidden }
    .wide { width: 200px; height: 100px }
    .on { position: relative }
    .up { z-index: 1 }
    .moved { transform: translateY(1px) }
    .bar { position: absolute; top: 0; left: 0; right: 0; height: 16px }
    .bordered { position: relative; border: 3px solid #000 }
    .unequal { position: relative; border: 0 solid #000; border-bottom-width: 6px }
    .shown { overflow: visible }
    .cover { position: absolute; top: -10px; left: -10px; width: 200px; height: 200px }
    .tall { width: 100px; height: 200px; flex-shrink: 0 }";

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

/// `None` as the host parent is the root.
#[test]
fn a_box_is_clipped_only_between_it_and_its_containing_block() {
    unsafe {
        let cases: [(&[&str], &str, Option<usize>); 10] = [
            // Its containing block is the page, so no box here clips it.
            (&["clip"], "bar", None),
            (&["clip", "clip"], "bar", None),
            (&["clip"], "bar up", None),
            // What it carries goes with it.
            (&["clip", "bar"], "on up", None),
            // The clipping box contains it.
            (&["clip on"], "bar", Some(0)),
            (&["clip moved"], "bar", Some(0)),
            (&["clip"], "on up", Some(0)),
            // It leaves the inner box and stays in the outer one, which contains its containing block.
            (&["clip on wide", "clip"], "bar", Some(0)),
            (&["clip wide", "on wide", "clip"], "bar", Some(1)),
            (&["clip wide", "on wide", "clip"], "bar up", Some(0)),
        ];
        for (around, class, parent) in cases {
            let mut doc = page();
            let mut chain = vec![doc.root];
            for class in around {
                let inside = chain[chain.len() - 1];
                chain.push(div(&mut doc, inside, Tag::View, class));
            }
            let node = div(&mut doc, chain[chain.len() - 1], Tag::View, class);
            doc.commit(300., 400.);
            let what = format!("{class} in {around:?}");
            let child = MockViewId((*node).view as usize);
            let held: Vec<usize> = (0..chain.len())
                .filter(|&i| doc.host.views[&MockViewId((*chain[i]).view as usize)].children.contains(&child))
                .collect();
            assert_eq!(held, [parent.map_or(0, |i| i + 1)], "{what}");
        }
    }
}

/// The orange bar of `tests/rn-parity-suite`: 16 px high, over the whole page.
#[test]
fn a_box_that_no_box_clips_takes_the_touch_outside_its_parent() {
    unsafe {
        for (class, over_the_page) in [("clip", true), ("clip on", false)] {
            let mut doc = page();
            let root = doc.root;
            let clip = div(&mut doc, root, Tag::View, class);
            let bar = div(&mut doc, clip, Tag::View, "bar");
            doc.commit(300., 400.);
            assert_eq!(doc.hit_test(50., 8.), bar, "{class}");
            assert_eq!(doc.hit_test(200., 8.) == bar, over_the_page, "{class}");
        }
    }
}

#[test]
fn a_scroller_that_does_not_contain_a_box_does_not_move_it() {
    unsafe {
        for (class, y) in [("clip", 0.), ("clip on", -30.)] {
            let mut doc = page();
            let root = doc.root;
            let scroll = div(&mut doc, root, Tag::ScrollView, class);
            let bar = div(&mut doc, scroll, Tag::View, "bar");
            div(&mut doc, scroll, Tag::View, "tall");
            doc.commit(300., 400.);
            doc.set_scroll_offset(scroll, 0., 30.);
            doc.commit(300., 400.);
            assert_eq!(bounding_client_rect(bar).y, y, "{class}");
        }
    }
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
