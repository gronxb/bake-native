//! Every change that can give a container another width without the row or grid around it. The widths of the page that had
//! the change after its first commit are those of a page that opens with it.
use super::query_container::is_container;
use crate::{doc::Doc, node::Node, tags::Tag};
use bake_host::MockHostConfig;
use std::{cell::Cell, ptr::null_mut};

type Page = Doc<MockHostConfig>;

const CSS: &str = "#root { display: block } .outer { width: 300px } .row { display: flex } .v { flex-direction: row } .grid { display: grid; grid-template-columns: auto auto auto auto }
    .b { display: block } .c { container-type: inline-size } .wide { width: 200px } .big { font-size: 30px } .spaced { letter-spacing: 3px } .up { text-transform: uppercase } .gone { display: none }
    .pad { padding: 7px } .narrow { width: 120px } .out { position: absolute } .img { display: block } .state:hover { padding: 9px } .state:focus { padding: 11px } .column { flex-direction: column } .pressed:active { padding: 12px }
    @container (min-width: 1px) { .p { color: red } } @container (min-width: 250px) { .inner { padding: 13px } } @media (max-width: 250px) { .text { padding: 5px } }
    .vw { padding-left: 4vw } .rem { padding-left: 1rem } .mono { font-family: Late }
    .fixed { width: 40px; height: 20px } .half { width: 50%; height: 20px } .slot:nth-child(even) .text { padding: 3px } @media (prefers-color-scheme: dark) { .text { padding: 8px } }";

thread_local! { static LATE: Cell<bool> = const { Cell::new(false) }; }

/// One row of boxes, one of texts and one grid. Each has a text, a box with a text, an item with a container and a container.
struct Live {
    doc: Box<Page>,
    outer: *mut Node,
    rows: [*mut Node; 3],
    texts: [*mut Node; 3],
    boxes: [*mut Node; 3],
    parts: [*mut Node; 3],
    images: [*mut Node; 3],
    containers: Vec<*mut Node>,
    size: (f32, f32),
}

unsafe fn add(doc: &mut Page, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    unsafe {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.insert_node(parent, node, null_mut());
        if !text.is_empty() {
            doc.set_text(node, text);
        }
        node
    }
}

/// `texts`: one more class of the texts beside the containers.
unsafe fn open(texts: &str) -> Live {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
            let letter = if families.first().is_some_and(|name| name == "Late") && LATE.get() { 0.9 } else { 0.5 };
            let whole = text.chars().count() as f32 * size * letter;
            Some((whole.min(width), (whole / width.max(1.)).ceil().max(1.) * size * 1.25))
        });
        doc.set_stylesheet("page", CSS);
        let root = doc.root;
        let outer = add(&mut doc, root, Tag::View, "b outer c", "");
        let mut live = Live { doc, outer, rows: [null_mut(); 3], texts: [null_mut(); 3], boxes: [null_mut(); 3], parts: [null_mut(); 3], images: [null_mut(); 3], containers: vec![], size: (320., 480.) };
        for (i, (tag, class)) in [(Tag::View, "row v"), (Tag::Text, "row"), (Tag::View, "grid")].into_iter().enumerate() {
            let doc = &mut live.doc;
            live.rows[i] = add(doc, outer, tag, class, "");
            live.texts[i] = add(doc, live.rows[i], Tag::Text, &format!("b mono text {texts}"), "some words");
            live.boxes[i] = add(doc, live.rows[i], tag, "b inner", "");
            live.parts[i] = add(doc, live.boxes[i], Tag::Text, &format!("b mono {texts}"), "a part");
            let item = add(doc, live.rows[i], tag, "b wide", "");
            let inside = add(doc, item, tag, "b c", "");
            add(doc, inside, Tag::Text, "b p", "in it");
            let container = add(doc, live.rows[i], tag, "b wide c", "");
            add(doc, container, Tag::Text, "b p", "in it");
            live.containers.extend([inside, container]);
        }
        live
    }
}

impl Live {
    unsafe fn commit(&mut self) {
        unsafe { self.doc.commit(self.size.0, self.size.1) };
    }

    unsafe fn widths(&self) -> Vec<Option<(f32, f32)>> {
        unsafe { self.containers.iter().map(|&n| (*n).container_size.filter(|_| is_container(&*n))).collect() }
    }

    unsafe fn class(&mut self, nodes: [*mut Node; 3], class: &str) {
        unsafe {
            for node in nodes {
                let classes = format!("{} {class}", (*node).classes.join(" "));
                self.doc.set_class_list(node, &classes);
            }
        }
    }

    /// Whether the widths of these rows and the grid are kept.
    unsafe fn kept(&self) -> [bool; 3] {
        unsafe { self.rows.map(|row| self.doc.layout.knows_widths_of((*row).layout_id)) }
    }
}

type Change = (&'static str, unsafe fn(&mut Live));

const CHANGES: &[Change] = &[
    ("a text", |l| unsafe { l.texts.into_iter().for_each(|n| l.doc.set_text(n, "a much longer text")); }),
    ("two texts one after the other", |l| unsafe {
        l.texts.into_iter().chain(l.parts).for_each(|n| l.doc.set_text(n, "ab"));
        l.commit();
        l.texts.into_iter().chain(l.parts).for_each(|n| l.doc.set_text(n, "averyverylongword"));
    }),
    ("a text in an item", |l| unsafe { l.parts.into_iter().for_each(|n| l.doc.set_text(n, "some other words")); }),
    ("a style", |l| unsafe { l.class(l.texts, "pad") }),
    ("the font of a box far outside", |l| unsafe { let n = l.outer; l.doc.set_class_list(n, "b outer c big") }),
    ("the letter spacing of a box outside", |l| unsafe { let n = l.outer; l.doc.set_class_list(n, "b outer c spaced") }),
    ("text-transform", |l| unsafe { l.class(l.texts, "up") }),
    ("an inline style", |l| unsafe { l.boxes.into_iter().for_each(|n| l.doc.set_attr(n, "style", Some("min-width: 90px"))); }),
    ("a new item", |l| unsafe { for row in l.rows { add(&mut l.doc, row, Tag::Text, "b", "new"); } }),
    ("a new box in an item", |l| unsafe { for item in l.boxes { add(&mut l.doc, item, Tag::Text, "b", "a long new text"); } }),
    ("an item that goes", |l| unsafe { for i in 0..3 { l.doc.remove_node(l.rows[i], l.texts[i]); } }),
    ("an item that moves into another", |l| unsafe { for i in 0..3 { l.doc.remove_node(l.rows[i], l.texts[i]); l.doc.insert_node(l.boxes[i], l.texts[i], null_mut()); } }),
    ("an item that moves to the end", |l| unsafe { for i in 0..3 { l.doc.remove_node(l.rows[i], l.texts[i]); l.doc.insert_node(l.rows[i], l.texts[i], null_mut()); } }),
    ("a hidden item", |l| unsafe { l.class(l.texts, "gone") }),
    ("a hidden part", |l| unsafe { l.class(l.parts, "gone") }),
    ("another display", |l| unsafe { l.rows.into_iter().for_each(|n| l.doc.set_attr(n, "style", Some("display: block"))); }),
    ("an item out of the flow", |l| unsafe { l.class(l.texts, "out") }),
    ("an item that becomes a container", |l| unsafe { l.class(l.boxes, "c") }),
    ("a container that becomes none", |l| unsafe { for i in [1, 3, 5] { let n = l.containers[i]; l.doc.set_class_list(n, "b wide"); } }),
    ("the width of a box outside", |l| unsafe { let n = l.outer; l.doc.set_class_list(n, "b outer c narrow") }),
    ("the width of the row", |l| unsafe { l.class(l.rows, "narrow") }),
    ("the width of the window", |l| l.size.0 = 240.),
    ("the height of the window", |l| l.size.1 = 300.),
    ("the pixel ratio", |l| unsafe { l.doc.set_environment(false, 2.625, false, "en") }),
    ("the size of all texts", |l| unsafe { l.class(l.texts, "rem"); l.doc.set_font_scale(1.5) }),
    ("a font that comes late", |l| { LATE.set(true); unsafe { l.doc.invalidate_font_metrics() } }),
    ("a size in vw", |l| unsafe { l.class(l.texts, "vw"); l.size.0 = 260. }),
    ("hover", |l| unsafe { l.class(l.boxes, "state"); let n = l.boxes[0]; l.doc.input.set_hover(n) }),
    ("focus", |l| unsafe { l.class(l.boxes, "state"); let n = l.boxes[1]; l.doc.focus_node(n, false); }),
    ("active", |l| unsafe { l.class(l.boxes, "pressed"); let n = l.boxes[2]; l.doc.input.set_active(n) }),
    ("dark", |l| unsafe { l.doc.set_environment(true, 1., false, "en") }),
    ("right to left", |l| unsafe { l.doc.set_environment(false, 1., true, "ar") }),
    ("rows that move to another box and back", |l| unsafe {
        let (root, outer) = (l.doc.root, l.outer);
        l.rows.into_iter().for_each(|n| l.doc.insert_node(root, n, null_mut()));
        l.commit();
        l.rows.into_iter().for_each(|n| l.doc.insert_node(outer, n, null_mut()));
    }),
    ("rows that move to a wider box", |l| unsafe { let root = l.doc.root; l.rows.into_iter().for_each(|n| l.doc.insert_node(root, n, null_mut())); }),
    ("a direction that the layout has already", |l| unsafe { l.class(l.rows, "column") }),
    ("another stylesheet", |l| unsafe { l.doc.set_stylesheet("more", ".text { padding: 6px }") }),
    ("the same stylesheet again", |l| unsafe { l.doc.set_stylesheet("more", ".nothing { padding: 6px }") }),
    ("an image that gets its size", |l| unsafe { l.images.into_iter().for_each(|n| l.doc.set_intrinsic_size(n, 90., 20.)); }),
];

#[test]
fn a_container_has_its_width_on_a_new_page_after_every_change() {
    for (texts, images) in [("", false), ("fixed", false), ("half", false), ("", true)] {
        for (name, change) in CHANGES {
            unsafe {
                let open = || {
                    LATE.set(false);
                    let mut live = open(texts);
                    for i in 0..3 {
                        live.images[i] = add(&mut live.doc, if images { live.rows[i] } else { live.boxes[i] }, Tag::Image, "img", "");
                        if !images {
                            live.doc.set_attr(live.images[i], "style", Some("width: 30px"));
                        }
                    }
                    live
                };
                let case = format!("{name}, texts {texts:?}, images {images}");
                let mut live = open();
                live.commit();
                // An image has no width that the core finds before the layout, so those rows are never kept.
                assert_eq!(live.kept(), [!images; 3], "{case}");
                let before = live.widths();
                change(&mut live);
                live.commit();
                let after = live.widths();
                let mut new = open();
                change(&mut new);
                new.commit();
                let same = |a: &Option<(f32, f32)>, b: &Option<(f32, f32)>| match (a, b) {
                    // A container keeps its size when the new one is less than this away.
                    (Some(a), Some(b)) => (a.0 - b.0).abs() <= 0.011 && (a.1 - b.1).abs() <= 0.011,
                    (a, b) => a == b,
                };
                let now = new.widths();
                assert!(after.iter().zip(&now).all(|(a, b)| same(a, b)), "{case}: {after:?}, on a new page {now:?}; before: {before:?}");
            }
        }
    }
}

/// A `List` gives its slots to other rows.
#[test]
fn a_slot_that_shows_another_row_has_the_widths_of_that_row() {
    let words = ["one", "some more words", "averyverylongword", "x"];
    let open = |shown: [usize; 2]| unsafe {
        let mut live = open("");
        let root = live.doc.root;
        let list = add(&mut live.doc, root, Tag::List, "b outer", "");
        let slots = shown.map(|at| {
            let slot = add(&mut live.doc, list, Tag::View, "b slot", "");
            let row = add(&mut live.doc, slot, Tag::View, "row v", "");
            let text = add(&mut live.doc, row, Tag::Text, "b text", words[at]);
            let container = add(&mut live.doc, row, Tag::View, "b wide c", "");
            add(&mut live.doc, container, Tag::Text, "b p", "in it");
            live.doc.set_list_slot_row(slot, Some(at as u32));
            live.containers.push(container);
            (slot, text)
        });
        live.commit();
        (live, slots)
    };
    unsafe {
        let (mut live, slots) = open([0, 1]);
        for shown in [[2, 1], [2, 3], [0, 0], [1, 2]] {
            for ((slot, text), at) in slots.into_iter().zip(shown) {
                live.doc.set_list_slot_row(slot, None);
                live.doc.set_text(text, words[at]);
                live.doc.set_list_slot_row(slot, Some(at as u32));
            }
            live.commit();
            assert_eq!(live.widths(), open(shown).0.widths(), "{shown:?}");
        }
    }
}

/// The opposite: what changes no width lays nothing out again.
#[test]
fn a_change_far_away_keeps_the_widths() {
    unsafe {
        let mut live = open("");
        let (root, outer) = (live.doc.root, live.outer);
        let other = add(&mut live.doc, root, Tag::Text, "b", "elsewhere");
        live.commit();
        let keeps: [(&str, &dyn Fn(&mut Live)); 6] = [
            ("nothing", &|_| {}),
            ("a text elsewhere", &|l| l.doc.set_text(other, "another text")),
            ("a color", &|l| l.doc.set_attr(l.boxes[0], "style", Some("background-color: blue"))),
            ("the height of the window", &|l| l.size.1 = 300.),
            ("a text in a container", &|l| l.doc.set_text((&(*l.containers[1]).children)[0], "another text in it")),
            ("a stylesheet that says nothing new", &|l| l.doc.set_stylesheet("more", ".nothing { padding: 6px }")),
        ];
        for (name, change) in keeps {
            let before = *live.doc.layout.widths_found();
            change(&mut live);
            live.commit();
            assert_eq!((*live.doc.layout.widths_found() - before, live.kept()), (0, [true; 3]), "{name}");
        }
        let before = *live.doc.layout.widths_found();
        live.doc.set_text(live.texts[1], "one other text");
        live.commit();
        assert_eq!(*live.doc.layout.widths_found() - before, 1, "a text in one row lays out that row");
        live.doc.remove_node(outer, live.rows[1]);
        live.commit();
        assert!(!live.kept()[1], "a row that went gives its part back in the same commit");
    }
}

/// A part of a paragraph has no box in the layout. What changes in a container with such a part counts for nothing beside it.
#[test]
fn a_part_of_the_text_in_a_container_keeps_the_widths_beside_it() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("page", ".row { display: flex } .c { container-type: inline-size; flex: 1 } .p { max-height: 100vh } @container (min-width: 1px) { .p { color: red } }");
        let root = doc.root;
        let row = add(&mut doc, root, Tag::Text, "row", "");
        add(&mut doc, row, Tag::Text, "b", "beside");
        let container = add(&mut doc, row, Tag::Text, "c", "");
        let part = add(&mut doc, container, Tag::Text, "p", "");
        let text = add(&mut doc, part, Tag::Text, "", "some words");
        doc.commit(320., 480.);
        assert_eq!((*part).computed.inherited.color, 0xffff_0000, "SETUP: the answer styles the part");
        assert_eq!(*doc.layout.widths_found(), 1, "the first screen");
        doc.commit(320., 300.);
        assert_eq!(*doc.layout.widths_found(), 1, "the height of the window");
        doc.set_text(text, "other words");
        doc.commit(320., 300.);
        assert_eq!(*doc.layout.widths_found(), 1, "the text of the part");
        doc.set_class_list(container, "c b");
        doc.set_attr(container, "style", Some("padding: 5px"));
        doc.commit(320., 300.);
        assert_eq!(*doc.layout.widths_found(), 2, "the style of the container itself");
    }
}
