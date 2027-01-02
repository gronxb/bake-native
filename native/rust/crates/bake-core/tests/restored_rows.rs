//! A row with a container on a page that is restored from a `.baked` file. After any change it shows what a new page shows,
//! and the host gets no more calls for it than on a page that JavaScript made.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{
    baked::{encode_baked_from_doc, load_baked},
    node::Node,
    tags::Tag,
};
use bake_host::{HostCall, MockHostConfig};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 } .row { display: flex } .v { flex-direction: row } .b { container-type: inline-size } .grow { flex: 1 } \
    .half { width: 50% } .small { width: 48px } .red { color: #ff0000 } @container (min-width: 200px) { .p { color: #0000ff } }";
const SIZE: (f32, f32) = (320., 480.);

/// A letter is as wide as one of Liberation Mono.
fn new_doc() -> Box<MockDoc> {
    let mut doc = mock_doc();
    doc.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| {
        let letter = size * 1229. / 2048.;
        let (mut lines, mut at, mut widest) = (1., 0f32, 0f32);
        for word in text.split_inclusive(' ') {
            let ink = word.trim_end().chars().count() as f32 * letter;
            if at > 0. && at + ink > width + 0.02 {
                (lines, at) = (lines + 1., 0.);
            }
            widest = widest.max(at + ink);
            at += word.chars().count() as f32 * letter;
        }
        Some((widest.min(width), lines * size * 1.25))
    });
    doc
}

unsafe fn add(doc: &mut MockDoc, parent: *mut Node, before: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    if class.is_empty() {
        doc.set_attr(node, "data-bake-text", Some(""));
        doc.set_text(node, text);
    } else if !text.is_empty() {
        add(doc, node, null_mut(), Tag::Text, "", text);
    }
    doc.insert_node(parent, node, before);
    node
}

/// Rows with a text, and beside it a container with a text.
unsafe fn fill(doc: &mut MockDoc, tag: Tag, class: &str) {
    for i in 0..3 {
        let root = doc.root;
        let row = add(doc, root, null_mut(), tag, if tag == Tag::View { "row v" } else { "row" }, "");
        add(doc, row, null_mut(), Tag::Text, "t", &format!("some words {i} beside"));
        let container = add(doc, row, null_mut(), tag, class, "");
        add(doc, container, null_mut(), Tag::Text, "p", "some plain words of a text");
    }
}

const CHANGES: [&str; 7] = ["nothing", "the text", "the color", "the width", "one more", "one less", "one in the container"];

unsafe fn change(doc: &mut MockDoc, row: *mut Node, what: &str) {
    let (text, container) = ((&(*row).children)[0], (&(*row).children)[1]);
    match what {
        "the text" => _ = doc.set_text((&(*text).children)[0], "other"),
        "the color" => doc.set_class_list(text, "t red"),
        "the width" => doc.set_class_list(text, "t small"),
        "one more" => _ = add(doc, row, container, Tag::Text, "t", "more"),
        "one less" => doc.remove_node(row, text),
        "one in the container" => _ = add(doc, container, null_mut(), Tag::Text, "p", "more"),
        _ => {}
    }
}

/// The texts in the views that the host has on the screen, with their colors and the frame of the view.
fn screen(doc: &MockDoc) -> Vec<String> {
    let (mut all, mut stack) = (Vec::new(), vec![MockHostConfig::ROOT_ID]);
    while let Some(view) = stack.pop().and_then(|id| doc.host.views.get(&id)) {
        if let Some(text) = &view.text_runs {
            let runs: Vec<_> = text.runs.iter().filter(|run| !run.text.is_empty()).map(|run| format!("{} {:x}", run.text, run.argb)).collect();
            all.push(format!("{runs:?} {:?}", view.frame));
        }
        stack.extend(view.children.iter().rev());
    }
    all
}

/// The width of the container of the row that changed, and the color of the text in it.
unsafe fn answer(doc: &MockDoc) -> (f32, u32) {
    let container = *(&(*(&(*doc.root).children)[1]).children).last().unwrap();
    let part = (&(*container).children)[0];
    ((*container).container_size.unwrap().0, (*part).computed.inherited.color)
}

fn calls(doc: &MockDoc) -> (usize, usize) {
    let sent = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count();
    (doc.host.calls.len(), sent)
}

/// For every kind of row, container and change: the screen of the restored page is that of a page that is new after the
/// change, and the answer is the one of Chromium 153 for the same elements, whose letters are 9.6015625 px wide.
#[test]
fn a_restored_row_changes_as_a_new_one() {
    // The width of the container after each change. It is the same for both kinds of row.
    let chromium = [
        ("b grow", [137.5625, 271.984375, 137.5625, 272., 99.15625, 320., 137.5625]),
        ("b half", [149.515625, 160., 149.515625, 160., 131.578125, 160., 149.515625]),
        ("b", [0.; 7]),
    ];
    let (mut wrong, mut cases) = (Vec::new(), 0);
    for tag in [Tag::View, Tag::Text] {
        for (class, widths) in chromium {
            for (name, want) in CHANGES.into_iter().zip(widths) {
                unsafe {
                    let open = |restored: bool, before: bool| {
                        let mut doc = new_doc();
                        if restored {
                            let mut source = new_doc();
                            fill(&mut source, tag, class);
                            let file = encode_baked_from_doc(&source, CSS, 0, 0, SIZE.0, SIZE.1);
                            load_baked(&mut doc, &file, None).unwrap();
                        } else {
                            doc.set_stylesheet("app.css", CSS);
                            fill(&mut doc, tag, class);
                        }
                        let row = (&(*doc.root).children)[1];
                        if !before {
                            doc.commit(SIZE.0, SIZE.1);
                            doc.commit(SIZE.0, SIZE.1);
                            doc.host.calls.clear();
                        }
                        change(&mut doc, row, name);
                        doc.commit(SIZE.0, SIZE.1);
                        doc
                    };
                    let (restored, script, new) = (open(true, false), open(false, false), open(false, true));
                    let case = format!("{tag:?} row, {class:?}, {name}");
                    let color = if want >= 200. { 0xff00_00ff } else { 0xff00_0000 };
                    let now = answer(&restored);
                    if (now.0 - want).abs() > 0.05 || now.1 != color {
                        wrong.push(format!("{case}: {now:x?}, in Chromium {want} and {color:x}"));
                    }
                    if screen(&restored) != screen(&new) {
                        wrong.push(format!("{case}: the screen is {:#?}, that of a new page {:#?}", screen(&restored), screen(&new)));
                    }
                    let (now, most) = (calls(&restored), calls(&script));
                    if now.0 > most.0 || now.1 > most.1 {
                        wrong.push(format!("{case}: {now:?} calls and texts, {most:?} on a page that JavaScript made"));
                    }
                    cases += 1;
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} wrong in {cases} cases\n{}", wrong.len(), wrong.join("\n"));
}
