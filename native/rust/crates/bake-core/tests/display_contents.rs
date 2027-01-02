//! A box with `display: contents` is not there (CSS Display 3 §2.5): no size, no edges, no place, and nothing is placed from it. Values from Chromium 159.0.8154.6 in a window of 280 x 160.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// A page with one box in another, and the inmost one.
unsafe fn page(css: &str, chain: &[&str]) -> (Box<MockDoc>, Vec<*mut Node>) {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} {css}"));
    let (mut nodes, mut parent) = (vec![], doc.root);
    for style in chain {
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(parent, node, null_mut());
        nodes.push(node);
        parent = node;
    }
    doc.commit(280., 160.);
    (doc, nodes)
}

unsafe fn place(node: *mut Node) -> (f32, f32, f32, f32) {
    let r = bounding_client_rect(node);
    (r.x, r.y, r.w, r.h)
}

const TALL: &str = "width: 300px; height: 400px; flex-shrink: 0";
const LOW: &str = "position: absolute; bottom: 10px; right: 20px; width: 30px; height: 40px";

#[test]
fn what_a_box_with_display_contents_says_about_itself_changes_nothing() {
    let cases: [(&str, &[&str], (f32, f32, f32, f32), (f32, f32)); 12] = [
        ("", &["display: contents; margin: 30px 40px; padding: 5px; border: 2px solid; width: 500px; height: 600px", TALL], (0., 0., 300., 400.), (20., 240.)),
        ("", &["display: contents; width: 500px; height: 600px; min-width: 700px; min-height: 800px", "width: 30px; height: 40px"], (0., 0., 30., 40.), (0., 0.)),
        ("", &["display: contents; max-height: 10px; max-width: 10px; overflow: hidden", TALL], (0., 0., 300., 400.), (20., 240.)),
        ("", &["display: contents; position: absolute; top: 50px; left: 60px", TALL], (0., 0., 300., 400.), (20., 240.)),
        ("", &["display: contents; position: relative; top: 50px; left: 60px; height: 20px", "position: absolute; top: 10px; left: 20px; width: 300px; height: 400px"], (20., 10., 300., 400.), (40., 250.)),
        ("", &["display: contents; position: fixed; bottom: 5px; right: 5px; height: 20px", LOW], (230., 110., 30., 40.), (0., 0.)),
        ("", &["display: contents; transform: translateX(0); height: 20px", LOW], (230., 110., 30., 40.), (0., 0.)),
        ("", &["display: contents; backdrop-filter: blur(4px); height: 20px", LOW], (230., 110., 30., 40.), (0., 0.)),
        ("", &["display: contents; transform: translateX(0); height: 20px", "position: fixed; bottom: 10px; right: 20px; width: 30px; height: 40px"], (230., 110., 30., 40.), (0., 0.)),
        ("#root { position: relative; height: 90px }", &["display: contents; position: relative; height: 20px", LOW], (230., 40., 30., 40.), (0., 0.)),
        ("#root { display: flex; flex-direction: row }", &["display: contents; width: 200px; flex-grow: 1; margin-left: 30px", "width: 40px; height: 40px"], (0., 0., 40., 40.), (0., 0.)),
        ("", &["position: relative; width: 100px; height: 100px", "display: contents; position: absolute; top: 0; left: 50px; width: 400px; height: 300px", "width: 20px; height: 20px"], (0., 0., 20., 20.), (0., 0.)),
    ];
    unsafe {
        for (css, chain, at, range) in cases {
            let (doc, nodes) = page(css, chain);
            let extent = doc.page_extent();
            assert_eq!(place(*nodes.last().unwrap()), at, "{css} {chain:?}");
            assert_eq!(((extent.width - 280.).max(0.), (extent.height - 160.).max(0.)), range, "{css} {chain:?}");
        }
    }
}

/// What was said about it is still there to read, and counts again when the box is back.
#[test]
fn a_box_that_comes_back_has_all_that_was_said_about_it() {
    unsafe {
        let (mut doc, nodes) = page("", &["display: contents; position: relative; margin: 30px; height: 90px", LOW]);
        assert_eq!(doc.computed_style_prop(nodes[0], "position"), "relative");
        assert_eq!(place(nodes[1]), (230., 110., 30., 40.));
        doc.set_attr(nodes[0], "style", Some("display: block; position: relative; margin: 30px; height: 90px"));
        doc.commit(280., 160.);
        assert_eq!(doc.computed_style_prop(nodes[0], "position"), "relative");
        assert_eq!(place(nodes[1]), (200., 70., 30., 40.));
        doc.load_stylesheet("body { margin: 0 } .gone { display: contents; position: sticky }");
        doc.set_attr(nodes[0], "style", None);
        doc.set_class_list(nodes[0], "gone");
        doc.commit(280., 160.);
        assert_eq!(doc.computed_style_prop(nodes[0], "position"), "sticky");
    }
}

/// An open modal is in the top layer, where `display: contents` is `block` (CSS Positioned Layout 4 §3.1).
#[test]
fn an_open_modal_with_display_contents_has_a_box() {
    unsafe {
        let (mut doc, nodes) = page("", &["display: contents; width: 100px; height: 50px", "height: 20px"]);
        assert_eq!(doc.computed_style_prop(nodes[0], "display"), "contents");
        doc.show_modal(nodes[0]);
        doc.commit(280., 160.);
        assert_eq!(doc.computed_style_prop(nodes[0], "display"), "block");
        let (_, _, w, h) = place(nodes[0]);
        assert_eq!((w, h), (100., 50.));
        doc.hide_overlay(nodes[0]);
        doc.commit(280., 160.);
        assert_eq!(doc.computed_style_prop(nodes[0], "display"), "contents");
    }
}

/// It has no box, but it is still an element: a press in it is its own, what is in it inherits from it and gets the focus,
/// and a screen reader finds its name.
#[test]
fn a_box_with_display_contents_is_still_an_element() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet("body { margin: 0 } .card { display: contents; color: #010203; font-size: 30px } .card:active .in { width: 70px }
            .in { width: 50px; height: 40px }");
        let (card, inner, text) = (doc.create_node(Tag::View), doc.create_node(Tag::View), doc.create_node(Tag::Text));
        for (node, name, value) in [(card, "class", "card"), (card, "role", "group"), (card, "aria-label", "Card"), (inner, "class", "in"), (inner, "tabindex", "0"), (inner, "role", "button")] {
            if name == "class" { doc.set_class_list(node, value) } else { doc.set_attr(node, name, Some(value)) }
        }
        doc.set_text(text, "Go");
        doc.insert_node(inner, text, null_mut());
        doc.insert_node(card, inner, null_mut());
        doc.insert_node(doc.root, card, null_mut());
        doc.commit(280., 160.);
        assert_eq!(place(inner), (0., 0., 50., 40.));
        let hit = doc.hit_test(45., 35.);
        assert_eq!((hit, (*inner).parent), (text, card));
        for prop in ["color", "font-size"] {
            assert_eq!(doc.computed_style_prop(text, prop), if prop == "color" { "rgb(1, 2, 3)" } else { "30px" });
        }
        assert_eq!(doc.focus_next(false), inner);
        let json = doc.a11y_json();
        assert!(json.contains("Card") && json.contains("Go"), "{json}");
        doc.input.set_active(hit);
        doc.commit(280., 160.);
        assert_eq!(place(inner), (0., 0., 70., 40.));
    }
}

/// A sticky box in it stays in the box around it, which here is the page.
#[test]
fn a_sticky_box_in_a_box_with_display_contents_sticks() {
    unsafe {
        let (mut doc, nodes) = page("", &["display: contents", "position: sticky; top: 10px; width: 50px; height: 20px; flex-shrink: 0; margin-top: 30px"]);
        let tall = doc.create_node(Tag::View);
        doc.set_attr(tall, "style", Some("width: 50px; height: 300px; flex-shrink: 0"));
        doc.insert_node(doc.root, tall, null_mut());
        doc.commit(280., 160.);
        doc.scroll_to(doc.root, 0., 40., false);
        assert_eq!((place(nodes[1]).1, place(tall).1), (10., 10.));
        doc.scroll_to(doc.root, 0., 190., false);
        assert_eq!((place(nodes[1]).1, place(tall).1), (10., -140.));
    }
}
