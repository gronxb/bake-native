//! A button, a link or a heading is named by the text inside it, at any depth. Each change of that
//! text renames it, and nothing else is told.
//!
//! Found by the random screens of #1164: 61 of 1,000 histories.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::node::Node;
use bake_core::sticky::POSITION_ABSOLUTE;
use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::{DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_INLINE_BLOCK, Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn node(doc: &mut MockDoc, parent: *mut Node, tag: Tag, text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

struct Button {
    doc: Box<MockDoc>,
    outer: *mut Node,
    inner: *mut Node,
    text: *mut Node,
}

impl Button {
    /// `<Pressable><View><Text>a</Text></View></Pressable>`
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(".loud { text-transform: uppercase }");
        let root = doc.root;
        let outer = node(&mut doc, root, Tag::View, "");
        doc.set_handlers(outer, HANDLER_PRESS);
        let inner = node(&mut doc, outer, Tag::View, "");
        let text = node(&mut doc, inner, Tag::Text, "a");
        let mut button = Self { doc, outer, inner, text };
        button.commit();
        button
    }

    /// The number of views that were told something about accessibility.
    unsafe fn commit(&mut self) -> usize {
        self.doc.host.calls.clear();
        self.doc.commit(400., 800.);
        self.doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetA11y { .. })).count()
    }

    unsafe fn name(&self) -> String {
        let view = &self.doc.host.views[&MockViewId((*self.outer).view as usize)];
        view.a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default()
    }
}

type Edit = unsafe fn(&mut Button);

#[test]
fn a_button_is_renamed_by_every_change_of_its_content_and_back() {
    unsafe {
        let edits: [(&str, Edit, &str, Edit); 9] = [
            ("text", |b| b.doc.set_text(b.text, "b"), "b", |b| b.doc.set_text(b.text, "a")),
            ("aria-label", |b| b.doc.set_attr(b.text, "aria-label", Some("Close")), "Close",
                |b| b.doc.set_attr(b.text, "aria-label", None)),
            ("aria-label between", |b| b.doc.set_attr(b.inner, "aria-label", Some("Close")), "Close",
                |b| b.doc.set_attr(b.inner, "aria-label", None)),
            ("aria-hidden", |b| b.doc.set_attr(b.text, "aria-hidden", Some("true")), "",
                |b| b.doc.set_attr(b.text, "aria-hidden", None)),
            ("a new text", |b| { node(&mut b.doc, b.inner, Tag::Text, "more"); }, "a more",
                |b| b.doc.remove_node(b.inner, *(&(*b.inner).children).last().unwrap())),
            ("a new picture", |b| {
                let image = node(&mut b.doc, b.inner, Tag::Image, "");
                b.doc.set_attr(image, "alt", Some("star"));
            }, "a star", |b| b.doc.remove_node(b.inner, *(&(*b.inner).children).last().unwrap())),
            ("display: none", |b| b.doc.set_attr(b.text, "style", Some("display: none")), "",
                |b| b.doc.set_attr(b.text, "style", None)),
            ("visibility above the text", |b| b.doc.set_attr(b.inner, "style", Some("visibility: hidden")), "",
                |b| b.doc.set_attr(b.inner, "style", None)),
            ("text-transform", |b| b.doc.set_attr(b.text, "class", Some("loud")), "A",
                |b| b.doc.set_attr(b.text, "class", None)),
        ];
        let mut wrong = Vec::new();
        for (what, edit, expected, back) in edits {
            let mut button = Button::new();
            assert_eq!(button.name(), "a");
            for (edit, expected) in [(edit, expected), (back, "a")] {
                edit(&mut button);
                button.commit();
                if button.name() != expected {
                    wrong.push((what, expected, button.name()));
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

#[test]
fn a_button_is_renamed_when_its_content_goes_comes_from_elsewhere_or_changes_its_order() {
    unsafe {
        let mut button = Button::new();
        let root = button.doc.root;
        button.doc.insert_node(root, button.text, null_mut());
        button.commit();
        assert_eq!(button.name(), "", "moved out");
        button.doc.insert_node(button.inner, button.text, null_mut());
        let second = node(&mut button.doc, button.inner, Tag::Text, "b");
        button.commit();
        assert_eq!(button.name(), "a b");
        button.doc.insert_node(button.inner, second, button.text);
        button.commit();
        assert_eq!(button.name(), "b a");
        button.doc.clear_children(button.inner);
        button.commit();
        assert_eq!(button.name(), "");
    }
}

/// A name in between hides what is inside it from the button.
#[test]
fn a_commit_that_changes_no_name_tells_nobody() {
    unsafe {
        let mut button = Button::new();
        button.doc.set_attr(button.text, "style", Some("color: red"));
        assert_eq!(button.commit(), 0, "a color");
        let empty = node(&mut button.doc, button.inner, Tag::View, "");
        assert_eq!(button.commit(), 0, "an empty box");
        button.doc.remove_node(button.inner, empty);
        assert_eq!(button.commit(), 0, "and without it");
        button.doc.set_attr(button.inner, "aria-label", Some("Close"));
        button.commit();
        assert_eq!(button.name(), "Close");
        button.doc.set_attr(button.text, "aria-hidden", Some("true"));
        assert_eq!(button.commit(), 1, "only the text itself");
        assert_eq!(button.commit(), 0, "and once");
    }
}

/// `clear_children` did not say so to the labels.
#[test]
fn a_control_loses_the_name_of_a_label_that_is_cleared_away() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let control = node(&mut doc, root, Tag::Switch, "");
        doc.set_attr(control, "id", Some("wifi"));
        let row = node(&mut doc, root, Tag::View, "");
        let label = node(&mut doc, row, Tag::Text, "Wi-Fi");
        doc.set_attr(label, "for", Some("wifi"));
        doc.commit(400., 800.);
        let name = |doc: &MockDoc| {
            doc.host.views[&MockViewId((*control).view as usize)].a11y.as_ref().map(|a| a.label.clone())
        };
        assert_eq!(name(&doc).as_deref(), Some("Wi-Fi"));
        doc.clear_children(row);
        doc.commit(400., 800.);
        assert_eq!(name(&doc).as_deref(), Some(""));
    }
}

/// A piece of a screen: its tag, its attributes, and its own text or what is inside it.
struct Piece(Tag, &'static [(&'static str, &'static str)], Inside);

enum Inside {
    Words(&'static str),
    Pieces(Vec<Piece>),
}
use Inside::{Pieces, Words};

fn t(words: &'static str) -> Piece {
    Piece(Tag::Text, &[], Words(words))
}

fn with(attrs: &'static [(&'static str, &'static str)], words: &'static str) -> Piece {
    Piece(Tag::Text, attrs, Words(words))
}

fn text(pieces: Vec<Piece>) -> Piece {
    Piece(Tag::Text, &[], Pieces(pieces))
}

fn view(pieces: Vec<Piece>) -> Piece {
    Piece(Tag::View, &[], Pieces(pieces))
}

unsafe fn build(doc: &mut MockDoc, parent: *mut Node, piece: &Piece) -> *mut Node {
    let Piece(tag, attrs, inside) = piece;
    let made = node(doc, parent, *tag, if let Words(words) = inside { words } else { "" });
    for (name, value) in *attrs {
        doc.set_attr(made, name, Some(value));
    }
    if let Pieces(pieces) = inside {
        for piece in pieces {
            build(doc, made, piece);
        }
    }
    made
}

/// The name the host got for `node`, and its name in the snapshot.
unsafe fn both_names(doc: &MockDoc, node: *mut Node) -> [String; 2] {
    fn find(tree: &bake_core::a11y::AxNodeSnapshot, key: u64) -> Option<String> {
        if tree.node_key == key {
            return Some(tree.label.clone());
        }
        tree.children.iter().find_map(|child| find(child, key))
    }
    let host = doc.host.views[&MockViewId((*node).view as usize)].a11y.as_ref().map(|a| a.label.clone());
    let key = node as usize as u64 & 0x0000_FFFF_FFFF_FFFF;
    let snapshot = find(&doc.a11y_snapshot().unwrap(), key);
    [host, snapshot].map(|name| name.unwrap_or_else(|| "<none>".into()))
}

/// The names of Chromium 159 (`Accessibility.getFullAXTree`) for a `<div role=button>` and a `<div role=heading>`
/// around the same content, with `<div>` for a box and `<span>` for a text inside a text.
fn chromium_names() -> Vec<(&'static str, Piece, &'static str)> {
    const BOLD: &[(&str, &str)] = &[("style", "font-weight: bold")];
    vec![
        // The texts of one line keep the spaces of the source.
        ("a part of a word", text(vec![t("un"), with(BOLD, "believ"), t("able")]), "unbelievable"),
        ("a part of a part", text(vec![t("un"), text(vec![t("be"), with(BOLD, "li"), t("ev")]), t("able")]), "unbelievable"),
        ("spaces outside the part", text(vec![t("Save "), with(BOLD, "now"), t(" please")]), "Save now please"),
        ("spaces inside the part", text(vec![t("Save"), with(BOLD, " now "), t("please")]), "Save now please"),
        ("spaces on both sides of an edge", text(vec![t("Save "), with(BOLD, " now")]), "Save now"),
        ("a part that is a space", text(vec![t("a"), t(" "), t("b")]), "a b"),
        ("spaces at the ends", text(vec![t("  a"), t("b  ")]), "ab"),
        ("a line break", text(vec![t("a\n  "), t("b")]), "a b"),
        ("many spaces", text(vec![t("a   b"), t("c")]), "a bc"),
        ("an empty part", text(vec![t("a"), t(""), t("b")]), "ab"),
        ("a part in capitals", text(vec![t("un"), with(&[("style", "text-transform: uppercase")], "believ"), t("able")]), "unBELIEVable"),
        ("a moved part", text(vec![t("a"), with(&[("style", "position: relative")], "b"), t("c")]), "abc"),
        ("a link", text(vec![t("a"), with(&[("role", "link")], "b"), t("c")]), "abc"),
        ("an empty aria-label", text(vec![t("a"), with(&[("aria-label", "")], "b"), t("c")]), "abc"),
        ("aria-hidden", text(vec![t("un"), with(&[("aria-hidden", "true")], "x"), t("able")]), "unable"),
        ("display: none", text(vec![t("un"), with(&[("style", "display: none")], "x"), t("able")]), "unable"),
        ("visibility: hidden", text(vec![t("un"), with(&[("style", "visibility: hidden")], "x"), t("able")]), "unable"),
        // Each other box stands apart.
        ("two boxes", view(vec![t("a"), t("b")]), "a b"),
        ("boxes in a row", Piece(Tag::View, &[("style", "flex-direction: row")], Pieces(vec![t("a"), t("b")])), "a b"),
        ("boxes in boxes", view(vec![view(vec![t("a")]), view(vec![text(vec![t("b"), t("c")])])]), "a bc"),
        ("a divided word, then a box", view(vec![text(vec![t("un"), t("do")]), t("now")]), "undo now"),
        ("an empty box between", view(vec![t("a"), view(vec![]), t("b")]), "a b"),
        ("a hidden box between", view(vec![t("a"), with(&[("style", "display: none")], "x"), t("b")]), "a b"),
        ("display: block", text(vec![t("a"), with(&[("style", "display: block")], "b"), t("c")]), "a b c"),
        ("display: block, deeper", text(vec![t("a"), text(vec![with(&[("style", "display: block")], "b")]), t("c")]), "a b c"),
        ("display: inline-block", text(vec![t("a"), with(&[("style", "display: inline-block")], "b"), t("c")]), "a b c"),
        ("display: inline-flex", text(vec![t("a"), Piece(Tag::Text, &[("style", "display: inline-flex")], Pieces(vec![t("b"), t("c")])), t("d")]), "a b c d"),
        ("display: contents", text(vec![t("a"), with(&[("style", "display: contents")], "b"), t("c")]), "a b c"),
        ("a text that is a flex container", Piece(Tag::Text, &[("style", "display: flex")], Pieces(vec![t("a"), t("b"), t("c")])), "a b c"),
        ("position: absolute", text(vec![t("a"), with(&[("style", "position: absolute")], "b"), t("c")]), "a b c"),
        ("a box in a text", text(vec![t("a"), view(vec![t("b")]), t("c")]), "a b c"),
        ("a picture", text(vec![t("a"), Piece(Tag::Image, &[("alt", "star")], Words("")), t("b")]), "a star b"),
        ("an aria-label", text(vec![t("un"), with(&[("aria-label", " believ ")], "x"), t("able")]), "un believ able"),
        ("an aria-label, deeper", text(vec![t("a"), text(vec![with(&[("aria-label", "b")], "x")]), t("c")]), "a b c"),
    ]
}

#[test]
fn a_name_has_the_spaces_that_chromium_gives_it() {
    unsafe {
        let mut wrong = Vec::new();
        // A stylesheet sends the styles through the cascade, which computes another `display` for a text.
        for css in ["", ".other { color: red }"] {
            for role in ["button", "heading"] {
                for (what, piece, expected) in chromium_names() {
                    let mut doc = mock_doc();
                    if !css.is_empty() {
                        doc.load_stylesheet(css);
                    }
                    let root = doc.root;
                    let named = node(&mut doc, root, Tag::View, "");
                    doc.set_attr(named, "role", Some(role));
                    build(&mut doc, named, &piece);
                    doc.commit(400., 800.);
                    let names = both_names(&doc, named);
                    if names != [expected, expected] {
                        wrong.push((css, role, what, expected, names));
                    }
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

/// Chromium 159 names each of these from its content, whether that is its own text or boxes inside it.
#[test]
fn every_role_named_by_its_content_has_one_name_for_the_host_and_in_the_snapshot() {
    unsafe {
        let mut wrong = Vec::new();
        for role in [
            "button", "link", "heading", "tab", "option", "tooltip", "menuitem", "menuitemcheckbox", "menuitemradio",
            "checkbox", "radio", "switch", "cell", "gridcell", "columnheader",
        ] {
            let word = || vec![t("un"), t("believ"), t("able")];
            for (tag, pieces, expected) in [
                (Tag::Text, word(), "unbelievable"),
                (Tag::View, vec![text(word())], "unbelievable"),
                (Tag::View, vec![view(vec![t("a")]), view(vec![t("b")])], "a b"),
            ] {
                let mut doc = mock_doc();
                let root = doc.root;
                let named = build(&mut doc, root, &Piece(tag, &[], Pieces(pieces)));
                doc.set_attr(named, "role", Some(role));
                doc.commit(400., 800.);
                let names = both_names(&doc, named);
                if names != [expected, expected] {
                    wrong.push((role, expected, names));
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

/// The space between two texts depends on the box of each, so a new `display` or `position` renames what they name:
/// the element around them, the text itself, and the control of a label.
#[test]
fn a_new_box_of_a_text_renames_what_it_names_and_back() {
    unsafe {
        let mut wrong = Vec::new();
        for css in ["", ".other { color: red }"] {
            for (named_is, tag) in [("around", Tag::View), ("the text", Tag::Text), ("labelled", Tag::Text)] {
                for (on, style) in [
                    ("part", "display: inline-block"),
                    ("part", "display: block"),
                    ("part", "position: absolute"),
                    ("line", "display: flex"),
                ] {
                    let mut doc = mock_doc();
                    if !css.is_empty() {
                        doc.load_stylesheet(css);
                    }
                    let root = doc.root;
                    let outer = node(&mut doc, root, tag, "");
                    let line = if named_is == "around" { node(&mut doc, outer, Tag::Text, "") } else { outer };
                    node(&mut doc, line, Tag::Text, "a");
                    let part = node(&mut doc, line, Tag::Text, "b");
                    let named = if named_is == "labelled" {
                        doc.set_attr(outer, "for", Some("field"));
                        let field = node(&mut doc, root, Tag::TextInput, "");
                        doc.set_attr(field, "id", Some("field"));
                        field
                    } else {
                        doc.set_attr(outer, "role", Some("button"));
                        outer
                    };
                    doc.commit(400., 800.);
                    let changed = if on == "part" { part } else { line };
                    let number = match style {
                        "display: inline-block" => (StyleKey::Display, DISPLAY_INLINE_BLOCK),
                        "display: block" => (StyleKey::Display, DISPLAY_BLOCK),
                        "display: flex" => (StyleKey::Display, DISPLAY_FLEX),
                        _ => (StyleKey::Position, POSITION_ABSOLUTE),
                    };
                    // As a string and back, then as a number and back.
                    for (style, by_number, expected) in
                        [(None, false, "ab"), (Some(style), false, "a b"), (None, false, "ab"), (Some(style), true, "a b"), (None, true, "ab")]
                    {
                        if by_number {
                            let (key, value) = number;
                            let unit = if style.is_some() { UNIT_POINT } else { UNIT_UNSET };
                            doc.set_style(changed, key, f64::from(value), unit);
                        } else {
                            doc.set_attr(changed, "style", style);
                        }
                        doc.commit(400., 800.);
                        let names = both_names(&doc, named);
                        if names != [expected, expected] {
                            wrong.push((css, named_is, on, style, by_number, expected, names));
                        }
                    }
                }
            }
        }
        assert_eq!(wrong, []);
    }
}

#[test]
fn a_tooltip_is_renamed_when_a_text_inside_it_changes() {
    unsafe {
        for role in ["option", "tooltip", "menuitemcheckbox", "menuitemradio"] {
            let mut doc = mock_doc();
            let root = doc.root;
            let named = node(&mut doc, root, Tag::View, "");
            doc.set_attr(named, "role", Some(role));
            let line = node(&mut doc, named, Tag::Text, "");
            node(&mut doc, line, Tag::Text, "un");
            let part = node(&mut doc, line, Tag::Text, "do");
            doc.commit(400., 800.);
            assert_eq!(both_names(&doc, named), ["undo", "undo"], "{role}");
            doc.set_text(part, "pack");
            doc.commit(400., 800.);
            assert_eq!(both_names(&doc, named), ["unpack", "unpack"], "{role}");
        }
    }
}
