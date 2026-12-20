//! The native View UA rule in AGENTS.md owns three declarations. At Doc::commit
//! the numeric resolver and CSS merge must agree on the other CSS initials,
//! and the host must receive the resulting flex item frames.
//!
//!     doc.commit(320., 480.)  // two 120px items in 200px each occupy 100px
//!                             // an absolute child skips a static wrapper
//!                             // visible raw text occupies a flex item
//!
//! For every sheet mode a bare View has the UA triple and CSS initial values.
//! For every equal pair the items share negative free space unless the author
//! disables shrink (Flexbox §9.7). For every content-sized item its automatic
//! minimum protects the content until explicitly zeroed (§4.5).
//! For every offset wrapper only positioning it makes it the absolute child's
//! containing block (CSS Position §2.1). For every visible raw text run the
//! next item follows its anonymous box (Flexbox §4). Font metrics are host-defined.
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::{
    doc::Doc,
    node::Node,
    sticky::{POSITION_ABSOLUTE, POSITION_RELATIVE, POSITION_STATIC},
    style::Dim,
    style_keys::{StyleKey, UNIT_POINT},
    tags::{DISPLAY_FLEX, Tag},
};
use bake_host::{Frame, HostNodeKind, MockHostConfig, MockViewId};
use std::ptr::null_mut;

type Engine = Doc<MockHostConfig>;

// An empty string can be elided. An empty rule also exercises the actual CSS cascade.
const SHEETS: [Option<&str>; 3] = [None, Some(""), Some("bake-container {}")];

unsafe fn scene(sheet: Option<&str>) -> (Box<Engine>, *mut Node) {
    let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
    if let Some(css) = sheet {
        doc.load_stylesheet(css);
    }
    let root = doc.root;
    let view = append(&mut doc, root, Tag::View);
    (doc, view)
}

unsafe fn append(doc: &mut Engine, parent: *mut Node, tag: Tag) -> *mut Node {
    let node = doc.create_baked_node(tag);
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn frame(doc: &Engine, node: *mut Node) -> Frame {
    doc.host.views[&MockViewId((*node).view as usize)]
        .frame
        .unwrap()
}

fn check_defaults(sheet: Option<&str>) {
    unsafe {
        let (mut doc, view) = scene(sheet);
        doc.commit(320., 480.);
        if sheet == SHEETS[2] {
            assert!((*view).css_computed.is_some());
        }
        let s = &(*view).computed;
        assert_eq!(
            (s.display, s.flex_direction, s.box_sizing),
            (DISPLAY_FLEX, 1, 1)
        );
        assert_eq!(
            (s.min_width, s.min_height, s.flex_basis),
            (Dim::Auto, Dim::Auto, Dim::Auto)
        );
        // Normal stretches items and packs the main axis at the start in a flex container.
        assert_eq!(
            (s.align_items, s.align_content, s.justify_content),
            (0, 0, 0)
        );
        assert_eq!((s.overflow_x, s.overflow_y, s.z_index), (0, 0, 0));
        assert_eq!(
            (s.position, s.flex_shrink, s.flex_grow),
            (POSITION_STATIC, Some(1.), Some(0.))
        );
        assert_eq!(doc.computed_style_prop(view, "position"), "static");
    }
}

#[test]
fn defaults_without_css() {
    check_defaults(None);
}

#[test]
fn defaults_with_empty_sheet() {
    check_defaults(Some(""));
}

#[test]
fn defaults_with_empty_rule() {
    check_defaults(SHEETS[2]);
}

#[test]
fn shrink_shares_the_deficit_until_overridden() {
    unsafe {
        for sheet in SHEETS {
            for height in [200., 180.] {
                let (mut doc, parent) = scene(sheet);
                doc.set_style(parent, StyleKey::Height, f64::from(height), UNIT_POINT);
                let children = [(); 2].map(|_| {
                    let child = append(&mut doc, parent, Tag::View);
                    doc.set_style(child, StyleKey::Height, 120., UNIT_POINT);
                    child
                });
                for (shrink, expected) in [(None, height / 2.), (Some(0.), 120.)] {
                    if let Some(value) = shrink {
                        for child in children {
                            doc.set_style(child, StyleKey::FlexShrink, value, UNIT_POINT);
                        }
                    }
                    doc.commit(320., 480.);
                    assert_eq!(frame(&doc, parent).h, height);
                    for (index, child) in children.into_iter().enumerate() {
                        let f = frame(&doc, child);
                        assert_eq!((f.y, f.h), (index as f32 * expected, expected), "{sheet:?}");
                        assert_eq!(f.w, frame(&doc, parent).w);
                    }
                }
            }
        }
    }
}

#[test]
fn author_css_overrides_initials_and_removing_it_restores_them() {
    unsafe {
        let (mut doc, parent) = scene(Some(
            ".item { flex-shrink: 0; min-height: 0; position: relative; align-content: flex-start }",
        ));
        doc.set_style(parent, StyleKey::Height, 100., UNIT_POINT);
        let item = append(&mut doc, parent, Tag::View);
        doc.set_style(item, StyleKey::Height, 120., UNIT_POINT);
        doc.set_attr(item, "class", Some("item"));
        doc.commit(320., 480.);
        let s = (*item).computed;
        assert_eq!((s.position, s.align_content), (POSITION_RELATIVE, 1));
        assert_eq!((s.flex_shrink, s.min_height), (Some(0.), Dim::Point(0.)));
        assert_eq!(frame(&doc, item).h, 120.);
        doc.set_attr(item, "class", None);
        doc.commit(320., 480.);
        let s = (*item).computed;
        assert_eq!((s.position, s.align_content), (POSITION_STATIC, 0));
        assert_eq!((s.flex_shrink, s.min_height), (Some(1.), Dim::Auto));
        assert_eq!(frame(&doc, item).h, 100.);
    }
}

#[test]
fn inline_flex_shorthand_can_grow_from_the_initial_zero() {
    unsafe {
        for sheet in SHEETS {
            let (mut doc, parent) = scene(sheet);
            doc.set_style(parent, StyleKey::Height, 180., UNIT_POINT);
            let item = append(&mut doc, parent, Tag::View);
            doc.set_style(item, StyleKey::Height, 60., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(frame(&doc, item).h, 60.);
            doc.set_style(item, StyleKey::Flex, 2., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(frame(&doc, item).h, 180.);
        }
    }
}

#[test]
fn automatic_minimum_protects_content_until_zeroed() {
    unsafe {
        for sheet in SHEETS {
            let (mut doc, parent) = scene(sheet);
            doc.set_style(parent, StyleKey::Height, 80., UNIT_POINT);
            let item = append(&mut doc, parent, Tag::View);
            let content = append(&mut doc, item, Tag::View);
            doc.set_style(content, StyleKey::Height, 120., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!(frame(&doc, item).h, 120., "{sheet:?}");
            doc.set_style(item, StyleKey::MinHeight, 0., UNIT_POINT);
            doc.commit(320., 480.);
            assert_eq!((*item).computed.min_height, Dim::Point(0.));
            assert_eq!(frame(&doc, item).h, 80., "{sheet:?}");
        }
    }
}

fn absolute_offsets(sheet: Option<&str>, relative: bool) {
    unsafe {
        for offset in [50., 75.] {
            let (mut doc, parent) = scene(sheet);
            doc.set_style(
                parent,
                StyleKey::Position,
                POSITION_RELATIVE as f64,
                UNIT_POINT,
            );
            doc.set_style(parent, StyleKey::Height, 200., UNIT_POINT);
            let spacer = append(&mut doc, parent, Tag::View);
            doc.set_style(spacer, StyleKey::Height, f64::from(offset), UNIT_POINT);
            let wrapper = append(&mut doc, parent, Tag::View);
            if relative {
                doc.set_style(
                    wrapper,
                    StyleKey::Position,
                    POSITION_RELATIVE as f64,
                    UNIT_POINT,
                );
            }
            let child = append(&mut doc, wrapper, Tag::View);
            doc.set_style(
                child,
                StyleKey::Position,
                POSITION_ABSOLUTE as f64,
                UNIT_POINT,
            );
            doc.set_style(child, StyleKey::Top, 10., UNIT_POINT);
            doc.set_style(child, StyleKey::Left, 20., UNIT_POINT);
            doc.set_style(child, StyleKey::Width, 5., UNIT_POINT);
            doc.set_style(child, StyleKey::Height, 5., UNIT_POINT);
            doc.commit(320., 480.);
            // Applied frames are local to the logical parent, even if paint order lifts a view.
            let w = (*wrapper).applied.frame.unwrap();
            let c = (*child).applied.frame.unwrap();
            assert_eq!(w.y, offset);
            let origin = if relative { offset } else { 0. };
            assert_eq!((w.x + c.x, w.y + c.y), (20., origin + 10.), "{sheet:?}");
        }
    }
}

#[test]
fn unstyled_wrapper_does_not_establish_a_containing_block() {
    for sheet in SHEETS {
        absolute_offsets(sheet, false);
    }
}

#[test]
fn relative_override_establishes_a_containing_block() {
    for sheet in SHEETS {
        absolute_offsets(sheet, true);
    }
}

#[test]
fn raw_text_occupies_an_anonymous_flex_item() {
    unsafe {
        for sheet in SHEETS {
            let (mut doc, parent) = scene(sheet);
            let text = append(&mut doc, parent, Tag::Text);
            doc.set_attr(text, "data-bake-text", Some("1"));
            let next = append(&mut doc, parent, Tag::View);
            doc.set_style(next, StyleKey::Height, 10., UNIT_POINT);
            for content in ["hello", "world"] {
                doc.set_text(text, content);
                doc.commit(320., 480.);
                let state = &doc.host.views[&MockViewId((*text).view as usize)];
                assert_eq!(state.kind, HostNodeKind::Text);
                assert_eq!(state.text_runs.as_ref().unwrap().runs[0].text, content);
                let f = frame(&doc, text);
                assert!(f.w > 0. && f.h > 0., "{sheet:?} {f:?}");
                assert_eq!(frame(&doc, next).y, f.y + f.h);
            }
        }
    }
}
