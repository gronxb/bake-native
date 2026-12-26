//! CSS Overflow 3 §3: `overflow` clips at the padding edge. The border belongs to the box itself.
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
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

/// The lines of a text run on over its border. What the box cuts there takes no touch.
#[test]
fn a_clipping_text_keeps_the_touch_on_its_border() {
    unsafe {
        for (class, owns_border) in [("line cut", true), ("line", false)] {
            let mut doc = mock_doc();
            mono::install(&mut doc);
            doc.load_stylesheet(
                "body { margin: 0 }
                .line { display: block; font: 16px/24px FixtureMono; width: 100px; height: 40px; white-space: pre;
                        border: 0 solid #000; border-bottom-width: 10px; box-sizing: border-box }
                .cut { overflow: hidden }",
            );
            let root = doc.root;
            let line = div(&mut doc, root, Tag::Text, class);
            let span = div(&mut doc, line, Tag::Text, "");
            doc.set_text(span, "AAAA\nBBBB");
            doc.commit(300., 400.);
            // The second line is 24 to 48 px down, and the border 30 to 40 px.
            assert_eq!(doc.hit_test(10., 28.), span, "{class}: above the border");
            let owed = if owns_border { line } else { span };
            assert_eq!(doc.hit_test(10., 35.), owed, "{class}: on the border");
        }
    }
}

/// The root's `overflow` belongs to the window (CSS Overflow 3 §3.3), so its border cuts nothing.
#[test]
fn the_border_of_the_root_cuts_nothing() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        for (key, value) in [(StyleKey::Overflow, 1.), (StyleKey::BorderWidth, 20.), (StyleKey::BorderStyle, 0.)] {
            doc.set_style(root, key, value, UNIT_POINT);
        }
        let cover = div(&mut doc, root, Tag::View, "cover");
        doc.commit(300., 400.);
        assert_eq!((*root).computed.border_width_top, 20., "the root has the border");
        assert_ne!((*root).computed.overflow_x, 0, "the root clips");
        assert_eq!(doc.hit_test(5., 5.), cover, "the child over the border of the root");
    }
}

/// A box with a border of 10 px, scrolled by one row and then stopped. Its border cuts the rows where they stand now:
/// at the start for `visible` and `clip`, and where the scroll left them for `hidden` (`scroll_shown.rs`).
#[test]
fn the_border_cuts_the_rows_of_a_scrolled_box_that_stopped() {
    unsafe {
        let mut doc = page();
        let root = doc.root;
        let clip = doc.create_node(Tag::View);
        doc.insert_node(root, clip, null_mut());
        let rows: Vec<*mut Node> = (0..5)
            .map(|_| {
                let row = div(&mut doc, clip, Tag::View, "");
                doc.set_attr(row, "style", Some("height:40px;flex-shrink:0"));
                row
            })
            .collect();
        // The padding box is 80 x 40 px at (10, 10), as high as one row.
        let set = |doc: &mut MockDoc, overflow: &str| {
            let style = format!("width:100px;height:60px;border:10px solid #000;overflow:{overflow}");
            doc.set_attr(clip, "style", Some(&style));
            doc.commit(300., 400.);
        };
        set(&mut doc, "auto");
        doc.set_scroll_offset(clip, 0., 40.);
        // On the top border, just inside it, just inside the bottom border, and on that border.
        let taps = |doc: &MockDoc| [5., 11., 49., 55.].map(|y| doc.hit_test(50., y));
        let cut = |row: usize| [clip, rows[row], rows[row], clip];
        assert_eq!(taps(&doc), cut(1), "scrolled");
        for (stopped, expected) in [
            // Without a clip the second row shows over the bottom border and takes the touch there.
            ("visible", [clip, rows[0], rows[0], rows[1]]),
            ("clip", cut(0)),
            ("hidden", cut(1)),
        ] {
            set(&mut doc, stopped);
            assert_eq!(taps(&doc), expected, "{stopped}");
            assert_eq!(doc.hit_test(5., 30.), clip, "{stopped}: the left border");
            set(&mut doc, "auto");
            assert_eq!(taps(&doc), cut(1), "{stopped}, and it scrolls again");
        }
    }
}
