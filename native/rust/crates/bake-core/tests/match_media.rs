//! `matchMedia`: the answers are those of `@media`, and a report is due only while JavaScript listens.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::baked::{BAKED_FLAG_LIGHT_ONLY, BakedError, encode_baked_from_doc, load_baked};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const DARK: &str = "(prefers-color-scheme: dark)";
const LIGHT: &str = "(prefers-color-scheme: light)";

fn page() -> Box<MockDoc> {
    let mut doc = mock_doc();
    unsafe { doc.commit(400., 300.) };
    doc.take_layout_report();
    doc
}

unsafe fn set_scheme(doc: &mut MockDoc, dark: bool) {
    let dpr = doc.dpr;
    doc.set_environment(dark, dpr, false, "en");
    doc.commit(400., 300.);
}

#[test]
fn the_answers_are_those_of_the_style_rules() {
    let mut doc = page();
    let queries = [DARK, LIGHT, "(min-width: 500px)", "(min-resolution: 2dppx)", "print", "(no-such-thing)", ""];
    let sheet: String = (0..).zip(queries).map(|(i, q)| format!("@media {q} {{ .q{i} {{ width: 7px }} }}")).collect();
    unsafe {
        doc.load_stylesheet(&sheet);
        let nodes = queries.map(|_| doc.create_node(Tag::View));
        for (i, node) in nodes.into_iter().enumerate() {
            doc.set_class_list(node, &format!("q{i}"));
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
        }
        for (dark, dpr, width) in [(false, 1., 400.), (true, 1., 400.), (true, 2., 400.), (false, 2., 600.)] {
            doc.set_environment(dark, dpr, false, "en");
            doc.commit(width, 300.);
            for (query, node) in queries.into_iter().zip(nodes) {
                let styled = (*node).applied.frame.unwrap().w == 7.;
                assert_eq!(doc.media_matches(query), styled, "{query:?} at dark {dark}, {dpr}x, {width}px");
            }
        }
    }
}

#[test]
fn a_report_is_due_once_and_only_while_somebody_listens() {
    let mut doc = page();
    unsafe {
        set_scheme(&mut doc, true);
        assert!(!doc.has_layout_report() && !doc.take_media_report(), "nobody listens");

        doc.watch_media(true);
        assert!(!doc.has_layout_report(), "what changed before is no news");
        set_scheme(&mut doc, true);
        assert!(!doc.has_layout_report(), "nothing changed");

        set_scheme(&mut doc, false);
        assert!(doc.has_layout_report());
        // A commit of JavaScript takes the news about boxes with it, not this one.
        assert!(doc.take_layout_report() && doc.take_layout_report());
        assert!(doc.take_media_report(), "the runtime takes it");
        assert!(!doc.take_media_report() && !doc.has_layout_report(), "once");

        doc.set_font_scale(1.5);
        doc.commit(400., 300.);
        assert!(doc.take_media_report(), "`em` in a query follows the text size");
        doc.commit(500., 300.);
        assert!(doc.take_media_report(), "a new size");

        doc.watch_media(false);
        set_scheme(&mut doc, true);
        assert!(!doc.has_layout_report(), "nobody listens any more");
    }
}

#[test]
fn a_dark_document_refuses_a_first_screen_that_was_drawn_for_light() {
    let bytes = |flags| {
        let mut doc = mock_doc();
        unsafe {
            let node = doc.create_node(Tag::View);
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
        }
        encode_baked_from_doc(&doc, "", flags, 42, 390., 844.)
    };
    for (flags, dark, refused) in [
        (BAKED_FLAG_LIGHT_ONLY, true, true),
        (BAKED_FLAG_LIGHT_ONLY, false, false),
        (0, true, false),
    ] {
        let mut doc = mock_doc();
        unsafe { doc.set_environment(dark, 1., false, "en") };
        let live = doc.live_nodes;
        let result = load_baked(&mut doc, &bytes(flags), Some(42)).map(|_| ());
        assert_eq!(result.err(), refused.then_some(BakedError::LightOnly), "flags {flags}, dark {dark}");
        assert_eq!(doc.live_nodes == live, refused, "a refused file leaves the document as it was");
    }
}
