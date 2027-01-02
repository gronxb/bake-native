//! How wide a container is for its `@container` conditions when it stands in other boxes. What is in the container does not
//! count for them, and what is beside it does (CSS Containment 3 §3.2).
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use std::{cell::Cell, collections::BTreeMap, ptr::null_mut};
use support::{MockDoc, mock_doc};

const CHROMIUM: &str = include_str!("fixtures/container-rooms-chromium.txt");
const WIDTHS: [u32; 4] = [1, 25, 100, 200];
const BOXES: [&str; 4] = ["block", "ib", "flex", "if"];
/// What stands before the container in the second box: a text, or a box with a text.
const TEXTS: [&str; 9] = ["", "ends ", "ends ends ends ends ", "t:ends ends ends ends", "t clip:ends", "t edge:a b", "t half:ends", "t c:ends", "t flex:ends ends"];

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, kind: &str, text: &str) -> *mut Node {
    let (tag, class) = kind.split_once(' ').unwrap_or((kind, ""));
    let node = doc.create_node(if tag == "v" { Tag::View } else { Tag::Text });
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    if !text.is_empty() {
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some(""));
        doc.set_text(run, text);
        doc.insert_node(node, run, null_mut());
    }
    node
}

/// The text stands in the box of `around` with a `*`. For how many of `WIDTHS` a container in `around` is at least that wide: after the first commit, and after two more.
unsafe fn counts(css: &str, around: &[&str], text: &str, container: &str) -> [usize; 2] {
    let mut doc = mock_doc();
    doc.set_stylesheet("page", css);
    let mut node = doc.root;
    for kind in around {
        let (kind, here) = kind.strip_suffix('*').map_or((*kind, false), |kind| (kind, true));
        let (beside, words) = text.split_once(':').unwrap_or(("", text));
        node = add(&mut doc, node, kind, if here && beside.is_empty() { words } else { "" });
        if here && !beside.is_empty() {
            add(&mut doc, node, beside, words);
        }
    }
    node = add(&mut doc, node, &format!("t c {container}"), "");
    let parts = [0, 1, 2, 3].map(|i| add(&mut doc, node, &format!("t p{i}"), "w"));
    [1, 2].map(|commits| {
        for _ in 0..commits {
            doc.set_stylesheet("page", css);
            doc.commit(320., 480.);
        }
        parts.iter().filter(|&&part| (*part).computed.inherited.color == 0xffff_0000).count()
    })
}

/// The answers stay when the rule also changes the boxes in the container.
#[test]
fn a_container_in_other_boxes_is_as_wide_as_in_chromium() {
    let styles = CHROMIUM.lines().nth(1).unwrap().trim_start_matches("//! ");
    let (mut all, mut limits, mut wrong, mut kinds) = (0, 0, Vec::new(), BTreeMap::new());
    for row in CHROMIUM.lines().filter(|line| !line.starts_with("//!")) {
        let [outer, middle, between, answers] = row.split(" | ").collect::<Vec<_>>()[..] else { panic!("{row}") };
        let starred = format!("{middle}*");
        let around: Vec<&str> = outer.split(" + ").chain([&starred[..], between]).filter(|kind| !kind.is_empty()).collect();
        for (text, answers) in TEXTS.into_iter().zip(answers.split(' ')) {
            for (container, answer) in BOXES.into_iter().zip(answers.bytes()) {
                for more in ["", "; display: none", "; display: inline-block"] {
                    let rules = WIDTHS.iter().enumerate().map(|(i, width)| {
                        format!(" @container (min-width: {width}px) {{ .p{i} {{ color: red{more} }} }}")
                    });
                    let css = format!("body {{ margin: 0 }} #root {{ display: flex; flex-direction: column }} {styles}{}", rules.collect::<String>());
                    let now = unsafe { counts(&css, &around, text, container) };
                    all += 1;
                    if now != [usize::from(answer - b'0'); 2] && middle == "t out block" && outer.contains('+') {
                        limits += 1;
                    } else if now != [usize::from(answer - b'0'); 2] {
                        *kinds.entry((outer, middle)).or_insert(0) += 1;
                        wrong.push(format!("{around:?} {text:?} {container}{more}: {now:?}, in Chromium {}", answer - b'0'));
                    }
                }
            }
        }
    }
    assert!(all > 30_000, "SETUP: {all} pages");
    assert_eq!(limits, 24, "the layout fits a box out of the flow to its parent, CSS to its containing block");
    assert!(wrong.is_empty(), "{} of {all} wrong, by the first two boxes: {kinds:#?}\n{:#?}", wrong.len(), &wrong[..wrong.len().min(60)]);
}

/// Five small pages from random ones. The container that the last box asks is an item of a grid without width. Chromium gives
/// it the width of the word beside it, so the rule applies.
#[test]
fn a_container_beside_a_word_in_a_grid_without_width_is_as_wide_as_the_word() {
    let css = ".c { container-type: inline-size } .flex { display: flex } .grid { display: grid } .ib { display: inline-block } .narrow { width: 60px } @container (min-width: 1px) { .p { color: red } }";
    for (page, around) in [
        (830310, &[("t flex", "one two three four"), ("t c grid", " ends"), ("t c flex", "")][..]),
        (831383, &[("t ib", ""), ("t c grid", "ends "), ("t c grid", "")]),
        (849521, &[("t flex narrow", ""), ("t c grid", "\nwords\n"), ("t c flex", "")]),
        (849967, &[("t c flex narrow", ""), ("t c grid", "ends "), ("t c grid", " some words ")]),
        (852706, &[("t flex", ""), ("t c grid", "ends "), ("t c", "")]),
    ] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("page", css);
            let mut node = doc.root;
            for (kind, text) in around.iter().chain(&[("t p", "words")]) {
                node = add(&mut doc, node, kind, text);
            }
            doc.commit(320., 480.);
            assert_eq!((*node).computed.inherited.color, 0xffff_0000, "{page}: {around:?}");
        }
    }
}

/// The containers of one box are asked one after the other. Between them stand a text that makes the box wider, a container
/// in a container and a box without a box. Builds with debug assertions compare each remembered room with a new one.
#[test]
fn containers_in_one_box_have_the_sizes_of_a_new_page_when_the_box_grows() {
    let css = ".c { container-type: inline-size } .size { container-type: size } .grow { flex: 1 } .none { display: contents }
        .block { padding: 3px } .ib { display: inline-block } .flex { display: flex } .if { display: inline-flex } .grid { display: grid }
        .col { display: flex; flex-direction: column } .start { align-items: flex-start } .scroll { overflow: scroll; width: 120px; height: 60px; display: block }
        .abs { position: absolute } @container (min-width: 90px) { .p { padding-left: 40px; color: red } }";
    unsafe fn page(css: &str, around: &str, text: &str) -> (Box<MockDoc>, *mut Node, Vec<*mut Node>) {
        let mut doc = mock_doc();
        doc.set_stylesheet("page", css);
        let root = doc.root;
        let outer = add(&mut doc, root, "v flex start", "");
        let around = add(&mut doc, outer, around, "");
        let words = add(&mut doc, around, "t", text);
        let mut containers = vec![];
        for kind in ["v c", "v c", "v c grow", "t c", "v size"] {
            let container = add(&mut doc, around, kind, "");
            let inner = add(&mut doc, container, "v c", "");
            add(&mut doc, inner, "t p", "some words in it");
            containers.extend([container, inner]);
        }
        let contents = add(&mut doc, around, "v none", "");
        containers.extend([0, 1].map(|_| add(&mut doc, contents, "v c", "")));
        doc.commit(320., 480.);
        (doc, *(&(*words).children).first().unwrap(), containers)
    }
    let sizes = |containers: &[*mut Node]| containers.iter().map(|&c| unsafe { (*c).container_size }).collect::<Vec<_>>();
    let mut grown = 0;
    for around in ["v block", "v ib", "v flex", "v if", "v grid", "v col", "v col start", "v scroll", "v abs", "t ib", "t flex", "v c flex"] {
        unsafe {
            let (mut doc, words, containers) = page(css, around, "a");
            let before = sizes(&containers);
            for text in ["some much longer words", "a"] {
                doc.set_text(words, text);
                doc.commit(320., 480.);
                let (_new, _, fresh) = page(css, around, text);
                assert_eq!(sizes(&containers), sizes(&fresh), "{around} with {text:?}");
                grown += usize::from(sizes(&containers) != before);
            }
            assert_eq!(sizes(&containers), before, "{around}: the first text again");
            assert_eq!(before[0], before[2], "{around}: two containers of the same kind in one box");
        }
    }
    assert!(grown >= 5, "SETUP: the text changes the room in {grown} kinds of boxes");
}

/// The color of a part says whether its container is at least `width` wide.
fn at_least(width: u32) -> String {
    format!(" .c {{ container-type: inline-size }} @container (min-width: {width}px) {{ .p {{ color: red }} }}")
}

/// The margin of `body` and the sides of `#root` are around what is in the page.
#[test]
fn a_page_in_an_inline_box_has_no_more_room_than_body_and_root_leave() {
    for (page, wide) in [("", 304), ("body { margin: 0 }", 320), ("#root { padding: 0 10px }", 284), ("#root { width: 200px; border: 1px solid; box-sizing: border-box }", 198)] {
        for outer in ["inline", "inline-block", "inline-flex", "block", "flex", "grid"] {
            for root in ["block", "flex", "grid"] {
                for (least, holds) in [(wide, true), (wide + 1, false)] {
                    unsafe {
                        let mut doc = mock_doc();
                        doc.set_stylesheet("page", &format!("#root {{ display: {root}; flex-direction: column }} {page} .page {{ display: {outer}; flex-direction: column }}{}", at_least(least)));
                        let node = doc.root;
                        let outer_box = add(&mut doc, node, "v page", "");
                        add(&mut doc, outer_box, "t", "a long text that fills the whole width of the page and goes on below it");
                        let container = add(&mut doc, outer_box, "v c", "");
                        let part = add(&mut doc, container, "t p", "w");
                        doc.commit(320., 480.);
                        assert_eq!((*part).computed.inherited.color == 0xffff_0000, holds, "{page:?}, {outer} in {root}: {:?} for {least} px", (*container).container_size);
                    }
                }
            }
        }
    }
}

/// What the core cannot measure itself does not make the box around it empty. A list, a picture or a field as the container
/// counts as empty, as every container does.
#[test]
fn a_list_a_picture_or_a_field_in_a_box_as_wide_as_its_content_leaves_the_container_its_room() {
    for display in ["inline-flex", "inline-block"] {
        for tag in [Tag::List, Tag::Image, Tag::TextInput] {
            for (is_container, width) in [(false, "auto"), (false, "20px"), (true, "20px")] {
                unsafe {
                    let mut doc = mock_doc();
                    doc.set_stylesheet("page", &format!("#root {{ display: block }} .page {{ display: {display}; flex-direction: column }} .other {{ width: {width}; height: 10px }}{}", at_least(100)));
                    let root = doc.root;
                    let outer = add(&mut doc, root, "v page", "");
                    let words = add(&mut doc, outer, "t", "some words that are beside it");
                    let other = doc.create_node(tag);
                    doc.set_class_list(other, if is_container { "other c" } else { "other" });
                    doc.insert_node(outer, other, null_mut());
                    let container = add(&mut doc, outer, "v c", "");
                    let part = add(&mut doc, container, "t p", "w");
                    doc.commit(320., 480.);
                    // Chromium: as wide as the words, which are 278.453 px, measured with a `<div>` for the `List`, an `<img>` and
                    // an `<input>`. Where the other box has no width, the layout says how
                    // wide the box is.
                    let text = if width == "20px" { 29. * 9.6 } else { (*words).applied.frame.unwrap().w };
                    let case = format!("{tag:?} of {width} in {display}, a container: {is_container}");
                    assert_eq!((*part).computed.inherited.color, 0xffff_0000, "{case}: {:?}", (*container).container_size);
                    let (width, _) = (*container).container_size.unwrap();
                    assert!((width - text).abs() < 1., "{case}: {width}, not {text}");
                }
            }
        }
    }
}

/// What is in a container out of the flow does not count for it. Chromium: 0, 40 with the padding, and 290 px.
#[test]
fn a_container_out_of_the_flow_is_no_wider_than_without_what_is_in_it() {
    for tag in [Tag::View, Tag::Text, Tag::List] {
        for (style, width) in [("", 0.), ("padding: 0 5px; min-width: 40px", 30.), ("left: 10px; right: 20px", 290.)] {
            unsafe {
                let mut doc = mock_doc();
                doc.set_stylesheet("page", &format!("body {{ margin: 0 }} #root {{ display: block }} .out {{ position: absolute; {style} }} .c {{ container-type: inline-size }} @container (min-width: 260px) {{ .p {{ color: red }} }}"));
                let root = doc.root;
                let out = doc.create_node(tag);
                doc.set_class_list(out, "out c");
                doc.insert_node(root, out, null_mut());
                add(&mut doc, out, "t", "some longer words of a text");
                let part = add(&mut doc, out, "t p", "w");
                doc.commit(320., 480.);
                let (now, _) = (*out).container_size.unwrap();
                assert!((now - width).abs() < 0.1, "{tag:?} {style:?}: {now}, not {width}");
                assert_eq!((*part).computed.inherited.color == 0xffff_0000, width > 260., "{tag:?} {style:?}");
            }
        }
    }
}

/// Two pages that an earlier version of the rules for rows got wrong. Chromium: 200 and 0 px.
#[test]
fn a_container_in_a_row_in_a_row_keeps_its_width_and_an_empty_one_has_none() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("page", "#root { display: block } .row { display: flex } .narrow { width: 120px } .ib { display: inline-block; width: 200px; container-type: size } .if { display: inline-flex; width: 20px; white-space: nowrap } .c { container-type: inline-size } @container (min-width: 1px) { .p { color: red } }");
        let root = doc.root;
        let outer = add(&mut doc, root, "t row narrow", "*");
        let inner = add(&mut doc, outer, "t row", "");
        let wide = add(&mut doc, inner, "t ib", "x");
        let line = add(&mut doc, root, "t", "");
        let small = add(&mut doc, line, "t if c", "words");
        let empty = add(&mut doc, small, "t c", "more");
        doc.commit(320., 480.);
        let width = |node: *mut Node| (*node).container_size.map(|(width, _)| width);
        assert_eq!((width(wide), width(small), width(empty)), (Some(200.), Some(20.), Some(0.)));
    }
}

/// The texts of a `<Text>` are one paragraph, also the ones of a container in it. Chromium: 144.031 px for the words beside it.
#[test]
fn the_words_of_a_container_in_a_text_do_not_make_the_item_around_it_wider() {
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("page", &format!("#root {{ display: block }} .row {{ display: flex }} .b {{ display: block }}{}", at_least(100)));
        let root = doc.root;
        let row = add(&mut doc, root, "t row", "");
        let item = add(&mut doc, row, "t b", "wide words here");
        let container = add(&mut doc, item, "t b c", "some");
        doc.commit(320., 480.);
        let (width, _) = (*container).container_size.unwrap();
        assert!((width - 15. * 9.6).abs() < 1., "{width}");
    }
}

/// An item of a row shrinks to fit, and a container shrinks below its words. The widths are those of Chromium, each with what
/// is beside the container.
#[test]
fn a_container_with_a_width_in_a_narrow_row_is_no_wider_than_the_row() {
    let cases = [
        ("width: 200px", "", 100),
        ("width: 200px; min-width: 120px; padding: 5px", "", 110),
        ("width: 200px; flex-shrink: 0", "", 200),
        ("width: 200px; margin-left: 10px; padding: 5px", "", 80),
        ("width: 60px", "", 60),
        ("width: 50%", "", 50),
        ("width: 200px; flex-shrink: 0", "beside", 200),
    ];
    for (own, beside, wide) in cases {
        // A row in the page, and one in a paragraph.
        for (row, tag) in [("v row", "v"), ("t row", "t")] {
            for wrap in ["nowrap", "wrap"] {
                for (least, holds) in [(wide, true), (wide + 1, false)] {
                    unsafe {
                        let mut doc = mock_doc();
                        doc.set_stylesheet("page", &format!("#root {{ display: block }} .row {{ display: flex; flex-direction: row; flex-wrap: {wrap}; width: 100px }} .item {{ display: block; box-sizing: border-box; {own} }}{}", at_least(least)));
                        let root = doc.root;
                        let row = add(&mut doc, root, row, beside);
                        let container = add(&mut doc, row, &format!("{tag} c item"), "");
                        let part = add(&mut doc, container, "t p", "some");
                        doc.commit(320., 480.);
                        assert_eq!((*part).computed.inherited.color == 0xffff_0000, holds, "{own:?} beside {beside:?} in a {wrap} {tag} row: {:?} for {least} px", (*container).container_size);
                    }
                }
            }
        }
    }
    // In a row that is a container and empty, which has no width.
    unsafe {
        let mut doc = mock_doc();
        doc.set_stylesheet("page", &format!("#root {{ display: block }} .row {{ display: inline-flex }} .item {{ display: block; width: 200px }}{}", at_least(1)));
        let root = doc.root;
        let text = add(&mut doc, root, "t", "a line");
        let row = add(&mut doc, text, "t c row", "");
        let container = add(&mut doc, row, "t c item", "");
        let part = add(&mut doc, container, "t p", "some");
        doc.commit(320., 480.);
        assert_ne!((*part).computed.inherited.color, 0xffff_0000, "{:?}", (*container).container_size);
    }
    // A container that fills an item of such a row: the item shrinks as far as its `min-width` lets it.
    for (min_width, holds) in [("50%", false), ("30px", true)] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("page", &format!("#root {{ display: block }} .row {{ display: flex; width: 0 }} .item {{ display: block; width: 200px; min-width: {min_width} }} .fill {{ display: block }}{}", at_least(1)));
            let root = doc.root;
            let row = add(&mut doc, root, "t row", "");
            let item = add(&mut doc, row, "t item", "");
            let container = add(&mut doc, item, "t c fill", "");
            let part = add(&mut doc, container, "t p", "some");
            doc.commit(320., 480.);
            assert_eq!((*part).computed.inherited.color == 0xffff_0000, holds, "min-width {min_width}: {:?}", (*container).container_size);
        }
    }
}

/// The widths in a row are kept while nothing in it changes. After each change they are those of a page that opens with it.
#[test]
fn a_container_in_a_row_follows_every_change_around_it() {
    let css = "#root { display: block } .row { display: flex; width: 100px } .v { flex-direction: row } .b { display: block } .wide { width: 200px; height: 20px } .p { color: black }";
    // The classes of the row, of the text beside, of a box beside with a part, the words of the text and of the part.
    let first = ["row", "b wide", "b", "some words", "part"];
    let changes: [(usize, &str); 9] = [
        (3, "averyveryverylongword"), (3, "x"), (1, "b"), (3, "longer words"), (2, "b c"), (4, "another longer part"), (2, "b"), (4, "w"), (0, "row narrow"),
    ];
    for (tag, direction) in [("v", " v"), ("t", "")] {
        unsafe {
            let open = |state: &[&str; 5]| {
                let mut doc = mock_doc();
                doc.set_stylesheet("page", &format!("{css} .narrow {{ width: 60px }} {}", at_least(1)));
                let root = doc.root;
                let row = add(&mut doc, root, &format!("{tag} {}{direction}", state[0]), "");
                let text = doc.create_node(Tag::Text);
                doc.set_class_list(text, state[1]);
                doc.insert_node(row, text, null_mut());
                doc.set_text(text, state[3]);
                let beside = add(&mut doc, row, &format!("{tag} {}", state[2]), "");
                let part = doc.create_node(Tag::Text);
                doc.set_class_list(part, "b");
                doc.insert_node(beside, part, null_mut());
                doc.set_text(part, state[4]);
                // A container as the item, and one in an item.
                let item = add(&mut doc, row, &format!("{tag} b wide"), "");
                let inside = add(&mut doc, item, &format!("{tag} b c"), "");
                let container = add(&mut doc, row, &format!("{tag} b wide c"), "");
                doc.commit(320., 480.);
                (doc, [row, text, beside, text, part], [inside, container])
            };
            let mut state = first;
            let (mut doc, nodes, containers) = open(&state);
            for (i, to) in changes {
                state[i] = to;
                match i {
                    0 => doc.set_class_list(nodes[0], &format!("{to}{direction}")),
                    1 | 2 => doc.set_class_list(nodes[i], to),
                    _ => doc.set_text(nodes[i], to),
                }
                doc.commit(320., 480.);
                let (_new, _, fresh) = open(&state);
                let sizes = |of: [*mut Node; 2]| of.map(|n| (*n).container_size);
                assert_eq!(sizes(containers), sizes(fresh), "{tag}: {state:?}");
            }
        }
    }
}

/// To measure a text is a call to the host. The layout alone measures four for each of these grids, whenever it runs on a
/// page that is too long for its cache. The widths beside the containers stay known.
#[test]
fn a_change_of_a_color_the_height_or_the_stylesheets_measures_no_text_for_the_containers() {
    let css = "#root { display: block } .grid { display: grid; grid-template-columns: auto auto } .c { container-type: inline-size } @container (min-width: 1px) { .p { color: red } }";
    for grids in [300, 3_000] {
        unsafe {
            let mut doc = mock_doc();
            doc.set_stylesheet("page", css);
            let (root, mut parts) = (doc.root, Vec::new());
            for i in 0..grids {
                let grid = add(&mut doc, root, "v grid", &format!("words {i} beside"));
                let container = add(&mut doc, grid, "v c", "");
                parts.push(add(&mut doc, container, "t p", "w"));
            }
            let mut measured = |change: &dyn Fn(&mut MockDoc), high: f32| {
                doc.host.calls.clear();
                change(&mut doc);
                doc.commit(320., high);
                doc.host.calls.iter().filter(|call| format!("{call:?}").starts_with("MeasureText")).count()
            };
            let first = measured(&|_| (), 480.);
            let after = [measured(&|doc| doc.set_class_list(parts[9], "p q"), 480.), measured(&|_| (), 400.), measured(&|doc| doc.set_stylesheet("more", ".q { color: blue }"), 400.)];
            println!("MEASURED {grids}: first {first}, after {after:?}");
            assert!(grids == 3_000 || first <= 4 * grids + 5, "the first screen of a short page: {first}");
            let layout = if grids == 300 { [0, 0, 1_203] } else { [0, 12_000, 12_003] };
            assert!(after.iter().zip(layout).all(|(all, layout)| *all <= layout), "{grids}: {after:?}, the layout alone {layout:?}");
        }
    }
}

/// A font that the app registers after the first commit, of which no one told the core. The widths that the core keeps for
/// the containers are then those of the old letters, but the layout after the next stylesheet has the last word.
#[test]
fn a_container_beside_a_text_has_the_width_of_a_font_that_came_before_the_stylesheet() {
    thread_local! { static LETTER: Cell<f32> = const { Cell::new(5.) }; }
    unsafe {
        LETTER.set(5.);
        let mut doc = mock_doc();
        doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| Some((text.chars().count() as f32 * LETTER.get(), 20.)));
        doc.set_stylesheet("page", "#root { display: block } .grid { display: grid; width: max-content } .c { container-type: inline-size } @container (min-width: 70px) { .p { color: red } }");
        let root = doc.root;
        let grid = add(&mut doc, root, "v grid", "ten digits");
        let container = add(&mut doc, grid, "v c", "");
        let part = add(&mut doc, container, "t p", "w");
        doc.commit(320., 480.);
        assert_ne!((*part).computed.inherited.color, 0xffff_0000, "SETUP: the text is 50 px wide");
        LETTER.set(10.);
        doc.set_stylesheet("more", ".other { color: blue }");
        doc.commit(320., 480.);
        assert_eq!((*part).computed.inherited.color, 0xffff_0000, "the text is 100 px wide");
    }
}

thread_local! {
    static LETTER: Cell<f32> = const { Cell::new(5.) };
    static MEASURED: Cell<usize> = const { Cell::new(0) };
}

/// Another stylesheet keeps the widths that the core knows for the containers, and a font of the host does not. Whatever
/// changes, the page is as one that is opened with it: each box, each line, each answer.
#[test]
fn a_page_after_another_stylesheet_is_as_one_that_opens_with_it() {
    unsafe fn open(sheet: &str) -> Box<MockDoc> {
        let mut doc = mock_doc();
        doc.styled_measure = Some(|_, _, text, size, weight, _, _, room, _, _| {
            MEASURED.set(MEASURED.get() + 1);
            let letter = |c: char| LETTER.get() * if c.is_uppercase() { 1.5 } else { 1. } * if weight > 400 { 1.25 } else { 1. } * size / 16.;
            let wide = |text: &str| text.chars().map(letter).sum::<f32>();
            // The core adds the letter spacing. Lines break at a space where the next word has no room.
            let (mut lines, mut widest, mut line) = (1., 0_f32, String::new());
            for word in text.split_inclusive(' ') {
                if !line.is_empty() && wide(&line) + wide(word.trim_end()) > room {
                    (lines, widest) = (lines + 1., widest.max(wide(line.trim_end())));
                    line.clear();
                }
                line += word;
            }
            Some((widest.max(wide(&line)), lines * size * 1.25))
        });
        let widths: String = (4..40).map(|i| format!(" @container (min-width: {}px) {{ .p {{ padding-left: {i}px }} }}", i * 5)).collect();
        doc.set_stylesheet("page", &format!("#root {{ display: block }} .grid {{ display: grid; width: max-content }} .row {{ display: flex }} .t {{ width: 90px }} .c {{ container-type: inline-size; flex-grow: 1 }}{widths}"));
        doc.set_stylesheet("more", sheet);
        let root = doc.root;
        for class in ["v grid", "v row"] {
            let outer = add(&mut doc, root, class, "ten digits");
            let container = add(&mut doc, outer, "v c", "");
            add(&mut doc, container, "t p", "some words in a container");
        }
        add(&mut doc, root, "t t", "a text of more than one line");
        doc.commit(320., 480.);
        doc
    }
    unsafe fn boxes(doc: &MockDoc, node: *mut Node, out: &mut Vec<String>) {
        let n = &*node;
        let lines = if n.kind == Tag::Text { doc.text_lines(node) } else { None };
        out.push(format!("{:?} {:?} {:?} lines {}", n.applied.frame, n.container_size, n.computed.padding_left, lines.unwrap_or(0)));
        for &child in &n.children {
            boxes(doc, child, out);
        }
    }
    let all = |doc: &MockDoc| {
        let mut out = Vec::new();
        unsafe { boxes(doc, doc.root, &mut out) };
        out
    };
    let face = |file: &str| format!("@font-face {{ font-family: Own; src: url({file}.ttf) }} #root {{ font-family: Own }}");
    let (one, two) = (face("one"), face("two"));
    let changes: [(&str, &str, &str, f32); 9] = [
        ("another file of a @font-face", &one, &two, 8.),
        ("a new @font-face", "#root { font-family: Own }", &one, 8.),
        ("no @font-face any more", &one, "#root { font-family: Own }", 8.),
        ("font-size", "", "#root { font-size: 24px }", 5.),
        ("font-weight", "", "#root { font-weight: 700 }", 5.),
        ("letter-spacing", "", "#root { letter-spacing: 3px }", 5.),
        ("line-height", "", "#root { line-height: 40px }", 5.),
        ("text-transform", "", "#root { text-transform: uppercase }", 5.),
        ("back to the first size", "#root { font-size: 24px }", "", 5.),
    ];
    // Every change is judged, also after one that is wrong.
    let mut wrong = Vec::new();
    for (what, first, then, letter) in changes {
        unsafe {
            LETTER.set(5.);
            let mut doc = open(first);
            let old = all(&doc);
            LETTER.set(letter);
            MEASURED.set(0);
            doc.set_stylesheet("more", then);
            if letter != 5. {
                // A `@font-face` rule gives the core no font: the host opens the file and says so.
                doc.invalidate_font_metrics();
            }
            doc.commit(320., 480.);
            let measured = MEASURED.get();
            let new = all(&open(then));
            let wrapped = new.iter().filter(|b| !b.ends_with("lines 0") && !b.ends_with("lines 1")).count();
            println!("MEASURED {what}: {measured}, {wrapped} of {} boxes with two lines or more", new.len());
            if wrapped == 0 || old == new {
                wrong.push(format!("SETUP of {what}: the page stays the same, or no text has two lines"));
            }
            let now = all(&doc);
            if now != new {
                let at = now.iter().zip(&new).position(|(now, new)| now != new);
                wrong.push(format!("{what}: box {at:?} is {:?}, on a new page {:?}", at.map(|i| &now[i]), at.map(|i| &new[i])));
            }
        }
    }
    // A font that comes without a stylesheet: the host says so.
    unsafe {
        LETTER.set(5.);
        let mut doc = open("");
        LETTER.set(8.);
        doc.invalidate_font_metrics();
        doc.commit(320., 480.);
        if all(&doc) != all(&open("")) {
            wrong.push("a font that came late".into());
        }
    }
    assert!(wrong.is_empty(), "{} of 10 are wrong:\n{}", wrong.len(), wrong.join("\n"));
}
