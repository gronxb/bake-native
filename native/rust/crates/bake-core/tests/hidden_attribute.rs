//! `hidden` as in HTML: `[hidden] { display: none }` of the browser's sheet. The element takes no room, no
//! screen reader and no Tab reaches it, it comes and goes with the attribute, and a baked frame keeps it.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::a11y::AxNodeSnapshot;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::sticky::POSITION_ABSOLUTE;
use bake_core::style_keys::{StyleKey, UNIT_POINT};
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = ".button { width: 40px; height: 20px } .shown { display: flex }";

unsafe fn button(doc: &mut MockDoc, name: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, "button");
    doc.set_attr(node, "role", Some("button"));
    doc.set_attr(node, "tabindex", Some("0"));
    doc.set_attr(node, "aria-label", Some(name));
    let root = doc.root;
    doc.insert_node(root, node, null_mut());
    node
}

/// Three buttons in a column: "first", "second" and "third".
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    doc.load_stylesheet(CSS);
    let nodes = ["first", "second", "third"].map(|name| button(&mut doc, name));
    (doc, nodes)
}

/// The names in the tree of a screen reader.
unsafe fn names(doc: &MockDoc) -> Vec<String> {
    fn walk(n: &AxNodeSnapshot, out: &mut Vec<String>) {
        if !n.label.is_empty() {
            out.push(n.label.clone());
        }
        n.children.iter().for_each(|c| walk(c, out));
    }
    let mut out = Vec::new();
    walk(&doc.a11y_snapshot().expect("a tree"), &mut out);
    out
}

/// The names that Tab goes through, once around.
unsafe fn tabbed(doc: &mut MockDoc) -> Vec<String> {
    let mut out = Vec::new();
    for _ in 0..8 {
        let node = doc.focus_next(false);
        let name = (*node).a11y.label.as_deref().unwrap_or("").to_owned();
        if out.contains(&name) {
            break;
        }
        out.push(name);
    }
    doc.focus_node(null_mut(), false);
    out
}

unsafe fn y(node: *mut Node) -> f32 {
    (*node).applied.frame.expect("a frame").y
}

#[test]
fn a_hidden_view_takes_no_room_and_is_not_reached_and_it_toggles() {
    unsafe {
        let (mut doc, [first, second, third]) = page();
        for (value, shown) in [(None, true), (Some("true"), false), (None, true), (Some(""), false), (None, true)] {
            doc.set_attr(second, "hidden", value);
            doc.commit(320., 400.);
            assert_eq!(y(third) - y(first), if shown { 40. } else { 20. }, "{value:?}");
            let expected: &[&str] = if shown { &["first", "second", "third"] } else { &["first", "third"] };
            assert_eq!(names(&doc), expected, "the tree, {value:?}");
            assert_eq!(tabbed(&mut doc), expected, "Tab, {value:?}");
        }
    }
}

#[test]
fn hiding_the_focused_view_takes_the_focus_away() {
    unsafe {
        let (mut doc, [_, second, _]) = page();
        doc.commit(320., 400.);
        doc.focus_node(second, false);
        doc.commit(320., 400.);
        assert_eq!(doc.input.focused, second);
        doc.set_attr(second, "hidden", Some("true"));
        doc.commit(320., 400.);
        assert!(doc.input.focused.is_null());
    }
}

#[test]
fn a_display_of_the_app_wins_over_hidden() {
    unsafe {
        let (mut doc, [first, second, third]) = page();
        doc.set_attr(second, "hidden", Some("true"));
        doc.set_class_list(second, "button shown");
        doc.commit(320., 400.);
        assert_eq!(y(third) - y(first), 40.);
    }
}

#[test]
fn a_baked_frame_keeps_hidden_and_the_view_comes_after_it() {
    unsafe {
        let (mut source, [_, second, _]) = page();
        source.set_attr(second, "hidden", Some("true"));
        source.commit(320., 400.);
        let bytes = encode_baked_from_doc(&source, CSS, 0, 0, 320., 400.);
        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, None).expect("load_baked");
        doc.commit(320., 400.);
        let [first, second, third] = <[*mut Node; 3]>::try_from((*doc.root).children.to_vec()).expect("three buttons");
        assert_eq!(names(&doc), ["first", "third"]);
        assert_eq!(y(third) - y(first), 20.);
        doc.set_attr(second, "hidden", None);
        doc.commit(320., 400.);
        assert_eq!(names(&doc), ["first", "second", "third"]);
        assert_eq!(y(third) - y(first), 40.);
    }
}

/// The text that the host draws for `node`.
unsafe fn drawn(doc: &MockDoc, node: *mut Node) -> String {
    let view = &doc.host.views[&MockViewId((*node).view as usize)];
    view.text_runs.as_ref().expect("a text").runs.iter().map(|run| run.text.as_str()).collect()
}

/// An app can have no stylesheet at all. The browser's own rules count there too.
const SHEETS: [Option<&str>; 2] = [Some("body { margin: 0 }"), None];

#[test]
fn a_hidden_text_in_a_text_is_not_part_of_the_line() {
    unsafe {
        let mut wrong = Vec::new();
        for sheet in SHEETS {
            let mut doc = mock_doc();
            if let Some(css) = sheet {
                doc.load_stylesheet(css);
            }
            let line = doc.create_node(Tag::Text);
            // As wide as its words.
            doc.set_style(line, StyleKey::Position, f64::from(POSITION_ABSOLUTE), UNIT_POINT);
            let [_, two] = ["one", " two"].map(|text| {
                let node = doc.create_node(Tag::Text);
                doc.set_text(node, text);
                doc.insert_node(line, node, null_mut());
                node
            });
            let root = doc.root;
            doc.insert_node(root, line, null_mut());
            doc.commit(320., 400.);
            // The mock host gives each letter the same width.
            let letter = (*line).applied.frame.expect("a frame").w / 7.;
            assert!(letter > 1., "SETUP: the line has a width");
            for (hidden, expected) in [(None, "one two"), (Some("true"), "one"), (None, "one two")] {
                doc.set_attr(two, "hidden", hidden);
                doc.commit(320., 400.);
                let letters = ((*line).applied.frame.expect("a frame").w / letter).round() as usize;
                let got = (names(&doc).concat(), drawn(&doc, line), letters);
                if got != (expected.to_owned(), expected.to_owned(), expected.len()) {
                    wrong.push(format!("sheet {sheet:?}, hidden {hidden:?}: (name, drawn, letters wide) = {got:?}"));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}

#[test]
fn a_hidden_view_takes_no_room_with_and_without_a_stylesheet() {
    unsafe {
        let mut wrong = Vec::new();
        for sheet in SHEETS {
            let mut doc = mock_doc();
            if let Some(css) = sheet {
                doc.load_stylesheet(css);
            }
            let [first, second, third] = [(); 3].map(|()| {
                let node = doc.create_node(Tag::View);
                doc.set_style(node, StyleKey::Height, 20., UNIT_POINT);
                let root = doc.root;
                doc.insert_node(root, node, null_mut());
                node
            });
            for (hidden, room) in [(None, 40.), (Some("true"), 20.), (None, 40.)] {
                doc.set_attr(second, "hidden", hidden);
                doc.commit(320., 400.);
                let got = y(third) - y(first);
                if got != room {
                    wrong.push(format!("sheet {sheet:?}, hidden {hidden:?}: {got} instead of {room}"));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }
}

/// Three views, 20 px high each through the style alone, so the height does not go with a stylesheet.
unsafe fn plain_page() -> (Box<MockDoc>, [*mut Node; 3]) {
    let mut doc = mock_doc();
    let nodes = [(); 3].map(|()| {
        let node = doc.create_node(Tag::View);
        doc.set_style(node, StyleKey::Height, 20., UNIT_POINT);
        let root = doc.root;
        doc.insert_node(root, node, null_mut());
        node
    });
    (doc, nodes)
}

/// The room of the first two views after a commit: 40, or 20 when the second one is hidden.
unsafe fn room(doc: &mut MockDoc, [first, _, third]: [*mut Node; 3]) -> f32 {
    doc.commit(320., 400.);
    y(third) - y(first)
}

#[test]
fn a_hidden_view_stays_hidden_when_the_last_stylesheet_goes() {
    unsafe {
        // Hidden while a sheet is there, which says nothing about this view.
        let (mut doc, nodes) = plain_page();
        doc.set_stylesheet("one", "body { margin: 0 }");
        doc.set_attr(nodes[1], "hidden", Some("true"));
        assert_eq!(room(&mut doc, nodes), 20., "with the sheet");
        doc.set_stylesheet("one", "");
        assert_eq!(room(&mut doc, nodes), 20., "without a sheet");
        doc.set_attr(nodes[1], "hidden", None);
        assert_eq!(room(&mut doc, nodes), 40., "shown again");

        // The only sheet shows the view. Without it, `hidden` counts.
        let (mut doc, nodes) = plain_page();
        doc.set_stylesheet("one", ".shown { display: flex }");
        doc.set_class_list(nodes[1], "shown");
        doc.set_attr(nodes[1], "hidden", Some("true"));
        assert_eq!(room(&mut doc, nodes), 40., "the class wins");
        doc.set_stylesheet("one", "");
        assert_eq!(room(&mut doc, nodes), 20., "the class is gone");
    }
}

#[test]
fn an_inline_display_wins_over_hidden_while_it_is_there() {
    unsafe {
        for sheet in SHEETS {
            let (mut doc, nodes) = plain_page();
            doc.set_stylesheet("one", sheet.unwrap_or(""));
            doc.set_attr(nodes[1], "hidden", Some("true"));
            for (style, expected) in [(None, 20.), (Some("display: flex"), 40.), (None, 20.)] {
                doc.set_attr(nodes[1], "style", style);
                assert_eq!(room(&mut doc, nodes), expected, "sheet {sheet:?}, style {style:?}");
            }
        }
    }
}

#[test]
fn a_media_rule_wins_over_hidden_while_it_matches() {
    unsafe {
        let (mut doc, nodes) = plain_page();
        doc.set_stylesheet("one", "@media (min-width: 600px) { .wide { display: flex } }");
        doc.set_class_list(nodes[1], "wide");
        doc.set_attr(nodes[1], "hidden", Some("true"));
        for (width, expected) in [(320., 20.), (700., 40.), (320., 20.)] {
            doc.commit(width, 400.);
            assert_eq!(y(nodes[2]) - y(nodes[0]), expected, "{width} px wide");
        }
    }
}
