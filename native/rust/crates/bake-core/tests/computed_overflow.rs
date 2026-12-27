//! `getComputedStyle(el).overflow`: the values of the two axes, once if they are equal (CSSOM §6.7.2, CSS Overflow 3 §3.1).
//! Chromium answers a box without the property with `visible`, and one that sets one axis with `hidden auto`.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn the_short_form_of_overflow_has_the_values_of_both_axes() {
    let mut doc = mock_doc();
    let mut wrong = Vec::new();
    for (style, x, y, both) in [
        ("", "visible", "visible", "visible"),
        ("overflow: hidden", "hidden", "hidden", "hidden"),
        ("overflow: auto", "auto", "auto", "auto"),
        ("overflow-x: hidden", "hidden", "auto", "hidden auto"),
        ("overflow-y: hidden", "auto", "hidden", "auto hidden"),
        ("overflow: hidden auto", "hidden", "auto", "hidden auto"),
        ("overflow: scroll", "scroll", "scroll", "scroll"),
        ("overflow: clip", "clip", "clip", "clip"),
        ("overflow-x: clip", "clip", "visible", "clip visible"),
        // `clip` beside an axis that scrolls computes to `hidden`.
        ("overflow-x: scroll; overflow-y: clip", "scroll", "hidden", "scroll hidden"),
    ] {
        unsafe {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "style", Some(style));
            doc.insert_node(doc.root, node, null_mut());
            doc.commit(390.0, 844.0);
            let read = ["overflowX", "overflowY", "overflow"].map(|prop| doc.computed_style_prop(node, prop));
            if read != [x, y, both] {
                wrong.push(format!("{style}: {read:?}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// A style object sends a number, which is one for `scroll` and `auto` and one for `clip` and `hidden`. It wins over the
/// stylesheet, so the value of the stylesheet is not the answer then.
#[test]
fn the_value_of_a_stylesheet_is_kept_until_the_element_sets_its_own() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(".box { overflow: clip }");
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "class", Some("box"));
        doc.insert_node(doc.root, node, null_mut());
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(node, "overflow"), "clip");
        doc.set_style(node, StyleKey::OverflowX, 2.0, UNIT_POINT);
        doc.set_style(node, StyleKey::OverflowY, 1.0, UNIT_POINT);
        doc.commit(390.0, 844.0);
        assert_eq!(doc.computed_style_prop(node, "overflow"), "auto hidden");
    }
}

/// `overflow: auto` of the user agent, for the elements that scroll. An axis that the app leaves out scrolls, and `clip`
/// beside it computes to `hidden` (CSS Overflow 3 §3.1).
#[test]
fn an_element_that_scrolls_says_so_without_a_style_for_it() {
    let mut wrong = Vec::new();
    for tag in [Tag::ScrollView, Tag::List] {
        for (style, both) in [
            ("", "auto"),
            ("opacity: 1", "auto"),
            ("overflow-x: hidden", "hidden auto"),
            ("overflow-y: clip", "auto hidden"),
            ("overflow: clip", "clip"),
            ("overflow: visible", "visible"),
        ] {
            let mut doc = mock_doc();
            unsafe {
                let node = doc.create_node(tag);
                doc.set_attr(node, "style", Some(style));
                doc.insert_node(doc.root, node, null_mut());
                doc.commit(390.0, 844.0);
                let read = doc.computed_style_prop(node, "overflow");
                if read != both {
                    wrong.push(format!("{tag:?} {style}: {read}"));
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}
