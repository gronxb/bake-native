//! CSS Flexbox §4: text directly in a flex container is an anonymous item of its own, also when the
//! container is a `<Text>`. The layout dump lists each of these items with its own lines, as the web
//! dump does (`anonymousRuns` in `tests/e2e/parity5/web.ts`).
#![allow(unsafe_op_in_unsafe_fn)]

#[path = "support/mono.rs"]
mod mono;
mod support;

use bake_core::{node::Node, tags::Tag};
use support::{MockDoc, mock_doc};

unsafe fn text(doc: &mut MockDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let node = doc.create_node(Tag::Text);
    doc.set_class_list(node, class);
    if class.is_empty() {
        doc.set_attr(node, "data-bake-text", Some("1"));
    }
    if !text.is_empty() {
        doc.set_text(node, text);
    }
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// `(path, text, lines)` of every node of the dump, in its order.
unsafe fn rows(doc: &MockDoc) -> Vec<(String, String, String)> {
    let dump = doc.layout_dump_json();
    let field = |row: &str, key: &str| {
        let at = row.find(key).unwrap_or_else(|| panic!("no {key} in {row}")) + key.len();
        row[at..].split(['"', ',', '}']).next().unwrap().to_owned()
    };
    dump.split("{\"path\":\"")
        .skip(1)
        .map(|row| (row.split('"').next().unwrap().to_owned(), field(row, "\"text\":\""), field(row, "\"lines\":")))
        .collect()
}

/// `<Text box>first<Text pill>pill</Text>one⏎two</Text>`, alone or after the text `lead` in a block.
unsafe fn page(display: &str, in_a_line: bool) -> Vec<(String, String, String)> {
    let mut doc = mock_doc();
    mono::install(&mut doc);
    // As a host measures it: one line for each part between two line breaks.
    doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
        let widest = text.split('\n').map(|line| line.chars().count()).max()?;
        Some((widest as f32 * size * 0.6, text.split('\n').count() as f32 * size * 1.3))
    });
    doc.load_stylesheet(&format!(
        ".line {{ display:block; font:16px/24px FixtureMono; width:300px; white-space:pre-line }}
         .box {{ display:{display} }} .pill {{ padding:0 4px }}"
    ));
    let root = doc.root;
    let inner = if in_a_line {
        let line = text(&mut doc, root, "line", "");
        text(&mut doc, line, "", "lead ");
        text(&mut doc, line, "box", "")
    } else {
        text(&mut doc, root, "line box", "")
    };
    text(&mut doc, inner, "", "first");
    text(&mut doc, inner, "pill", "pill");
    text(&mut doc, inner, "", "one\ntwo");
    doc.commit(400., 300.);
    rows(&doc)
}

fn row(path: &str, text: &str, lines: &str) -> (String, String, String) {
    (path.into(), text.into(), lines.into())
}

#[test]
fn each_text_run_of_a_flex_text_reports_its_own_lines() {
    let expected = [
        row("0", "", "null"),
        row("0/#0", "first", "1"),
        row("0/0", "pill", "1"),
        row("0/#1", "one\\ntwo", "2"),
    ];
    let wrong: Vec<_> = ["flex", "inline-flex", "grid"]
        .into_iter()
        .map(|display| (display, unsafe { page(display, false) }))
        .filter(|(_, rows)| *rows != expected)
        .collect();
    assert!(wrong.is_empty(), "{wrong:#?}\nnot {expected:#?}");
}

#[test]
fn each_text_run_of_a_flex_box_in_a_line_reports_its_own_lines() {
    assert_eq!(
        unsafe { page("inline-flex", true) },
        [
            row("0", "", "1"),
            row("0/0", "", "null"),
            row("0/0/#0", "first", "1"),
            row("0/0/0", "pill", "1"),
            row("0/0/#1", "one\\ntwo", "2"),
        ]
    );
}

/// Control: in inline text the runs are no boxes. Their lines are those of the element around them.
#[test]
fn the_text_runs_of_an_inline_text_stay_part_of_it() {
    assert_eq!(
        unsafe { page("inline", true) },
        [row("0", "", "2"), row("0/0", "", "2"), row("0/0/0", "pill", "1")]
    );
}
