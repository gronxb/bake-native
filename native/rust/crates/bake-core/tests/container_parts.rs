//! A text in a text can be a query container (`container-type`). The rules of its `@container` conditions apply as in
//! Chromium, and the texts around the restyled ones reach the host.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT}, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CHROMIUM: &str = include_str!("fixtures/container-parts-chromium.txt");
const WIDE: f32 = 320.;

/// An element: its parent by index, its class and its text. Without a class it is a text with no element of its own.
type Item = (usize, &'static str, &'static str);

struct Live {
    doc: Box<MockDoc>,
    nodes: Vec<*mut Node>,
}

/// `items` stand in a `View` of the class `page`, which is item 0. Those of the class `v` are `View`s too.
unsafe fn open(css: &[&str], items: &[Item], width: f32) -> Live {
    let mut doc = mock_doc();
    // The letters of `Thin` are narrow.
    doc.styled_measure = Some(|_, families, text, size, _, _, _, width, _, _| {
        let letter = if families.iter().any(|family| family == "Thin") { 0.25 } else { 0.5 };
        let all = text.chars().count() as f32 * letter * size;
        Some((all.min(width), (all / width.max(size)).ceil().max(1.) * size * 1.25))
    });
    for (i, css) in css.iter().enumerate() {
        doc.set_stylesheet(&i.to_string(), css);
    }
    let root = doc.root;
    let mut nodes = vec![doc.create_node(Tag::View)];
    doc.set_class_list(nodes[0], "page");
    doc.insert_node(root, nodes[0], null_mut());
    for &(parent, class, text) in items {
        let is_view = class.split(' ').any(|c| c == "v");
        let node = doc.create_node(if is_view { Tag::View } else { Tag::Text });
        doc.set_class_list(node, class);
        if class.is_empty() {
            doc.set_attr(node, "data-bake-text", Some(""));
        }
        if !text.is_empty() {
            doc.set_text(node, text);
        }
        doc.insert_node(nodes[parent], node, null_mut());
        nodes.push(node);
    }
    doc.commit(width, 480.);
    Live { doc, nodes }
}

/// What the host draws: each text with its place and its pieces.
unsafe fn drawn(doc: &MockDoc) -> Vec<String> {
    let mut all = Vec::new();
    let mut stack = vec![(doc.root, String::new())];
    while let Some((node, path)) = stack.pop() {
        let n = &*node;
        if !n.is_root && (!n.view_attached || n.view.is_null()) {
            continue;
        }
        let id = MockViewId(n.view as usize);
        if n.kind == Tag::Text && let Some(view) = doc.host.views.get(&id) {
            let runs = view.text_runs.as_ref().map(|text| (&text.runs, text.max_lines, text.text_overflow));
            all.push(format!("{path} {:?} {runs:?} {:?}", view.frame, doc.host.paint.get(&id)));
        }
        stack.extend(n.children.iter().enumerate().map(|(i, &child)| (child, format!("{path}/{i}"))));
    }
    all.sort();
    all
}

fn sent(doc: &MockDoc) -> usize {
    doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetText { .. })).count()
}

/// Commits `live` as a page that is equal to a new one. The next commits then send no text.
unsafe fn settles(live: &mut Live, width: f32, new: &Live) -> Option<String> {
    live.doc.commit(width, 480.);
    let (now, want) = (drawn(&live.doc), drawn(&new.doc));
    if now != want {
        return Some(format!("\n  host {now:?}\n  new  {want:?}"));
    }
    live.doc.host.calls.clear();
    live.doc.commit(width, 479.);
    live.doc.commit(width, 480.);
    let again = sent(&live.doc);
    (again != 0 || drawn(&live.doc) != want).then(|| format!("{again} texts sent by commits without a change"))
}

fn assert_none(wrong: &[String], all: usize) {
    assert!(wrong.is_empty(), "{} of {all} wrong: {}", wrong.len(), wrong[..wrong.len().min(8)].join("\n"));
}

/// The page of a row of the file: a part per condition, in a text in a text.
struct Row {
    css: String,
    answers: &'static str,
    /// The layout counts the content of this container for its height, and CSS does not.
    content_height: bool,
}

fn rows() -> (Vec<&'static str>, Vec<Row>) {
    let lines: Vec<&str> = CHROMIUM.lines().filter(|line| !line.starts_with("//!")).collect();
    let conditions: Vec<&str> = lines.iter().filter_map(|line| line.strip_prefix("? ")).collect();
    let rules: String =
        conditions.iter().enumerate().map(|(i, c)| format!(" @container {c} {{ .p{i} {{ color: red }} }}")).collect();
    let rows = lines.iter().filter(|line| !line.starts_with("? ")).map(|line| {
        let [page, text, part, answers] = line.split(" | ").collect::<Vec<_>>()[..] else { panic!("{line}") };
        let css = format!(".page {{ {page} }} .line {{ {text} }} .box {{ {part} }}{rules}");
        let has_items = |around: &str| around.contains("grid") || around.contains("flex");
        let sized = |style: &str| style.contains("/ size") && !style.contains("height:") && !style.contains("absolute");
        let text_is_a_line = page.contains("display") && !has_items(page) && text.contains("inline");
        let content_height = sized(part) && has_items(text) || sized(text) && !text_is_a_line;
        Row { css, answers, content_height }
    });
    (conditions, rows.collect())
}

fn parts(count: usize) -> Vec<Item> {
    const CLASSES: [&str; 20] = [
        "p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10", "p11", "p12", "p13", "p14", "p15", "p16",
        "p17", "p18", "p19",
    ];
    let mut items: Vec<Item> = vec![(0, "line", ""), (1, "box", "")];
    for class in &CLASSES[..count] {
        items.extend([(2, *class, ""), (items.len() + 1, "", "w")]);
    }
    items
}

unsafe fn answers(live: &Live, count: usize) -> String {
    let red = |i: &usize| (*live.nodes[3 + 2 * i]).computed.inherited.color == 0xffff_0000;
    (0..count).map(|i| if red(&i) { '1' } else { '0' }).collect()
}

/// Compares every row with Chromium for the first page and two restyles, also when the rule changes the boxes. The answer
/// is how many it compared and the wrong ones. `limit`: only the questions about a height that the rule itself changes,
/// or only the others.
fn wrong_answers(limit: bool) -> (usize, Vec<String>) {
    let (conditions, rows) = rows();
    assert!(rows.len() > 100, "SETUP: {} rows", rows.len());
    let items = parts(conditions.len());
    let (mut all, mut wrong) = (0, Vec::new());
    for row in &rows {
        for more in ["", "; display: grid", "; display: block", "; display: inline-block", "; display: none"] {
            let asked = |condition: &str| {
                let about_height = condition.contains("height") || condition.contains("orientation");
                (row.content_height && about_height && !more.is_empty()) == limit
            };
            if !conditions.iter().any(|condition| asked(condition)) {
                continue;
            }
            let css = row.css.replace("color: red", &format!("color: red{more}"));
            let mut live = unsafe { open(&[&css], &items, WIDE) };
            for commit in ["first", "second", "third"] {
                let now = unsafe { answers(&live, conditions.len()) };
                for (i, condition) in conditions.iter().enumerate().filter(|(_, condition)| asked(condition)) {
                    all += 1;
                    if now.as_bytes()[i] != row.answers.as_bytes()[i] {
                        let page = row.css.split(" @").next().unwrap();
                        wrong.push(format!("{commit}{more}: {condition} is {}: {page}", &now[i..=i]));
                    }
                }
                unsafe {
                    live.doc.set_stylesheet("0", &css);
                    live.doc.commit(WIDE, 480.);
                }
            }
        }
    }
    (all, wrong)
}

/// An inline box cannot contain its size. It is the container, but the size is unknown, and no condition about it holds.
/// The size of a container does not depend on what is in it, so the answers stay when the rule also changes the boxes.
#[test]
fn a_condition_about_a_text_in_a_text_holds_as_in_chromium() {
    let (all, wrong) = wrong_answers(false);
    assert_none(&wrong, all);
}

/// A limit: the layout counts what is in a `container-type: size` for its height, and CSS does not. So a rule that makes
/// it higher than 100px changes its own answer. Smallest page: a grid text, in it a text with `container-type: size`, and
/// `@container (max-height: 100px) { .p { display: grid } }` for the parts in that.
#[test]
fn limit_a_rule_that_makes_its_container_higher_changes_its_own_answer() {
    let (all, wrong) = wrong_answers(true);
    assert_eq!(wrong.len(), 108, "of {all}, so the limit is another one now: {}", wrong[..wrong.len().min(8)].join("\n"));
}

/// The children of a container inherit its inline style and its animated color, also when its own new size restyles them.
#[test]
fn a_container_of_another_size_passes_on_its_inline_style_and_its_animated_color() {
    const LOOK: &str = "@keyframes ink { from { color: red } to { color: blue } }
        .k { container-type: inline-size } .a { animation: ink 100ms linear both }";
    const RULE: &str = "@container (min-width: 150px) { .t { letter-spacing: 1px } }";
    let trees: [(&str, &[Item]); 3] = [
        ("a box", &[(0, "v k", ""), (1, "t", ""), (2, "", "words")]),
        ("a text", &[(0, "k", ""), (1, "t", ""), (2, "", "words")]),
        ("a text in a text", &[(0, "o", ""), (1, "k part", ""), (2, "t", ""), (3, "", "words")]),
    ];
    let animated = |items: &[Item]| items.iter().map(|&(p, c, t)| (p, match c { "v k" => "v k a", "k" => "k a", "k part" => "k part a", c => c }, t)).collect::<Vec<_>>();
    let mut wrong = Vec::new();
    for (name, items) in trees {
        for way in ["inline style", "inline style around it", "animation"] {
            unsafe {
                let items = if way == "animation" { animated(items) } else { items.to_vec() };
                let k = items.iter().position(|item| item.1.contains('k')).unwrap() + 1;
                let page = |css: &[&str], width: f32| {
                    let mut live = open(css, &items, width);
                    if way != "animation" {
                        let node = live.nodes[if way == "inline style" { k } else { items[k - 1].0 }];
                        live.doc.set_style(node, StyleKey::Color, f64::from(0xff00_8000u32), UNIT_POINT);
                        live.doc.set_style(node, StyleKey::FontWeight, 700., UNIT_POINT);
                        live.doc.set_style(live.nodes[k], StyleKey::FontStyle, 1., UNIT_POINT);
                        live.doc.commit(width, 480.);
                    }
                    for time in [0., 50., 200.] {
                        live.doc.tick_motion_and_flush(time);
                    }
                    live
                };
                let part = ".part { display: inline-block; width: 90% }";
                let want = page(&[LOOK, part, ".t { letter-spacing: 1px }"], WIDE);
                let mut live = page(&[LOOK, part, RULE], 120.);
                assert_ne!(drawn(&live.doc), drawn(&want.doc), "SETUP: {name}, {way}: the rule is off");
                if let Some(what) = settles(&mut live, WIDE, &want) {
                    wrong.push(format!("{name}, {way}: {what}"));
                }
            }
        }
    }
    assert_none(&wrong, trees.len() * 3);
}

/// An animated color in a container sends what it sends in any other box, in each frame.
#[test]
fn a_frame_of_an_animation_in_a_container_costs_no_more_calls() {
    let calls = |container: &str| unsafe {
        let look = format!("@keyframes ink {{ from {{ color: red }} to {{ color: blue }} }} .a {{ animation: ink 100ms linear both }} {container} @container (min-width: 150px) {{ .t {{ letter-spacing: 1px }} }}");
        let mut live = open(&[&look], &[(0, "v k a", ""), (1, "t", ""), (2, "", "words"), (1, "t", ""), (4, "", "more")], WIDE);
        [0., 20., 40., 60., 80., 100., 120., 140.].map(|time| {
            live.doc.host.calls.clear();
            live.doc.tick_motion_and_flush(time);
            live.doc.host.calls.len()
        })
    };
    let (with, without) = (calls(".k { container-type: inline-size }"), calls(""));
    assert_eq!(with, without);
    assert!(without[2] > 0 && without[7] == 0, "SETUP: the color moves and ends: {without:?}");
}

/// The same text goes from each kind of box to each other one. The answers are those of a page that starts there.
#[test]
fn a_container_that_becomes_another_box_answers_as_a_new_page() {
    let (conditions, rows) = rows();
    let items = parts(conditions.len());
    let (mut all, mut wrong) = (0, Vec::new());
    for page in rows.chunks(rows.len() / 6) {
        for from in page {
            unsafe {
                let mut live = open(&[&from.css], &items, WIDE);
                for to in page {
                    for next in [to, from] {
                        live.doc.set_stylesheet("0", &next.css);
                        live.doc.commit(WIDE, 480.);
                        all += 1;
                        let now = answers(&live, conditions.len());
                        if now != next.answers {
                            wrong.push(format!("{now}, not {}: {}", next.answers, next.css.split(" @").next().unwrap()));
                        }
                    }
                }
            }
        }
    }
    assert_none(&wrong, all);
}

/// Texts in texts, where an inner one is the container (`k`) and one inside it gets the rule (`t`).
const TREES: [(&str, &[Item]); 6] = [
    ("two", &[(0, "o", ""), (1, "k", ""), (2, "t", ""), (3, "", " some words ")]),
    ("with a tail", &[(0, "o", ""), (1, "k", ""), (2, "t", ""), (3, "", "un"), (1, "", "tail")]),
    ("the run in the container", &[(0, "o", ""), (1, "k", ""), (2, "", "un"), (2, "t", ""), (4, "", "words ")]),
    ("a text between", &[(0, "o", ""), (1, "m", ""), (2, "k", ""), (3, "m", ""), (4, "t", ""), (5, "", " some words ")]),
    ("containers in containers", &[(0, "o k", ""), (1, "k", ""), (2, "k", ""), (3, "t k", ""), (4, "t", ""), (5, "", " some words ")]),
    ("beside an empty line", &[(0, "o k", ""), (1, "m", ""), (2, "", " "), (1, "t k", ""), (4, "", "ends ")]),
];

/// The rule of a part of a part comes after the layout, and the host gets each text around it.
#[test]
fn a_line_follows_a_container_rule_for_a_part_of_a_part() {
    const OUTER: [&str; 5] = ["", ".o { display: grid }", ".o { display: flex }", ".o { display: block }", ".o { display: inline-block; width: 90% }"];
    const INNER: [&str; 6] = [
        "", ".k { display: block }", ".k { display: inline-block; width: 80% }", ".k { display: grid }", ".m { display: grid }",
        ".m, .t { display: block }",
    ];
    const RULES: [&str; 8] = [
        "font-family: Thin", "color: red", "letter-spacing: 1px", "text-transform: uppercase", "display: none", "display: grid",
        "display: block; white-space: pre-line", "display: inline-block",
    ];
    const OWN: &str = ".k { container-type: inline-size }";
    const LATER: &str = ".c { container-type: inline-size }";
    let (mut all, mut seen, mut wrong) = (0, 0, Vec::new());
    for (tree, items) in TREES {
        let containers: Vec<Item> = items.iter().map(|&(parent, class, text)| (parent, with_class(class), text)).collect();
        for look in OUTER.iter().flat_map(|outer| INNER.iter().map(move |inner| format!("{outer} {inner}"))) {
            for rule in RULES {
                let rule = format!("@container (min-width: 150px) {{ .t {{ {rule} }} }}");
                let ways = ["a stylesheet", "the class of the container", "the width"];
                for way in ways {
                    unsafe {
                        let (mut live, new) = match way {
                            "a stylesheet" => (open(&[&look, OWN], items, WIDE), open(&[&look, OWN, &rule], items, WIDE)),
                            "the width" => (open(&[&look, OWN, &rule], items, 120.), open(&[&look, OWN, &rule], items, WIDE)),
                            _ => (open(&[&look, LATER, &rule], items, WIDE), open(&[&look, LATER, &rule], &containers, WIDE)),
                        };
                        let before = drawn(&live.doc);
                        match way {
                            "a stylesheet" => live.doc.set_stylesheet("2", &rule),
                            "the width" => {}
                            _ => {
                                for (&node, (_, class, _)) in live.nodes[1..].iter().zip(&containers) {
                                    live.doc.set_class_list(node, class);
                                }
                            }
                        }
                        all += 1;
                        seen += usize::from(before != drawn(&new.doc));
                        if let Some(what) = settles(&mut live, WIDE, &new) {
                            wrong.push(format!("{tree}, {look}, {rule}, by {way}: {what}"));
                        }
                    }
                }
            }
        }
    }
    assert!(seen > all / 4, "SETUP: {seen} of {all} pages change");
    assert_none(&wrong, all);
}

/// `c` makes a container of each `k`.
fn with_class(class: &'static str) -> &'static str {
    match class {
        "k" => "k c",
        "o k" => "o k c",
        "t k" => "t k c",
        class => class,
    }
}

/// An inner text that becomes a container, or is none any more, changes which one the texts in it ask.
#[test]
fn a_text_asks_another_container_when_one_comes_between() {
    const CSS: &str = ".k { container-type: inline-size } .atom { display: inline-block } @container (min-width: 150px) { .t { color: red } }";
    for look in ["m", "m atom"] {
        let with = if look == "m" { "m k" } else { "m atom k" };
        let items: [Item; 4] = [(0, "k", ""), (1, look, ""), (2, "t", ""), (3, "", "words")];
        unsafe {
            let mut live = open(&[CSS], &items, WIDE);
            for (class, red) in [(look, true), (with, false), (look, true), (with, false)] {
                live.doc.set_class_list(live.nodes[2], class);
                live.doc.commit(WIDE, 480.);
                assert_eq!((*live.nodes[3]).computed.inherited.color == 0xffff_0000, red, "{class}");
            }
        }
    }
}

/// Pages from random changes that were drawn wrong. Each step adds a stylesheet and gives some elements another class.
#[test]
fn texts_in_containers_of_random_pages_are_drawn_as_on_a_new_page() {
    type Step = (&'static str, &'static [(usize, &'static str)]);
    const CASES: [(&str, &[Item], &[Step]); 8] = [
        (
            "a container out of the flow",
            &[(0, "c7", ""), (1, "c7", ""), (2, "", "two\nlines\n"), (2, "c5", ""), (4, "", " ends "), (1, "c5 c2 c4", ""), (6, "", "last")],
            &[
                (".c7, .c2 { container-type: inline-size } .c7 { position: absolute }", &[]),
                ("@container (min-width: 150px) { .c5 { font-style: italic; position: absolute } .c4 { display: flex } }", &[]),
                ("", &[]),
            ],
        ),
        (
            "a container in a grid",
            &[(0, "c1", ""), (1, "c4", ""), (2, "c4 c2", ""), (3, "", " some words ")],
            &[
                (".c1 { display: grid; white-space: pre-line }", &[]),
                (".c4 { container-type: inline-size } @container (min-width: 150px) { .c2 { font-family: Thin } }", &[]),
            ],
        ),
        (
            "another container",
            &[(0, "c2", ""), (1, "i", ""), (2, "c7 c0", ""), (3, "", "two lines")],
            &[
                (".c2 { container-type: inline-size } @container (min-width: 150px) { .c0 { display: grid; color: red } }", &[]),
                (".c7 { display: block }", &[(2, "c2")]),
            ],
        ),
        (
            "a part that becomes the container",
            &[(0, "p", ""), (1, "c1 c2", ""), (2, "c2", ""), (3, "", " two lines ")],
            &[
                (".c4 { container-type: inline-size } @container (min-width: 150px) { .c1 { display: inline-flex; white-space: pre } }", &[]),
                (".c1 { display: grid } @container (min-width: 150px) { .c2 { font-family: Thin } }", &[]),
                ("", &[(2, "c4")]),
            ],
        ),
        (
            "a line that goes",
            &[(0, "c3", ""), (1, "i", ""), (2, "c3", ""), (3, "", " two lines "), (1, "i", ""), (5, "", " ")],
            &[
                ("", &[]),
                (".c3 { container-type: inline-size } @container (min-width: 150px) { .c3 { display: grid; white-space: pre-line } }", &[]),
            ],
        ),        (
            "a change in a hidden container",
            &[(0, "p", ""), (1, "c6 c2", ""), (2, "i", ""), (3, "c6", ""), (4, "c2", ""), (5, "", "words")],
            &[
                (".c6 { display: grid }", &[]),
                (".c2 { container-type: size } @container (min-width: 150px) { .c6 { display: none } }", &[(1, "c2")]),
                ("", &[(4, "i")]),
            ],
        ),
        (
            "an item that becomes a part of a line",
            &[(0, "c5", ""), (1, "", "12 34.5 "), (1, "c4", "")],
            &[(".c5 { display: flex } .c4 { display: inline-flex }", &[]), ("", &[(1, "i")]), ("", &[(1, "c5")])],
        ),
        (
            "a container without a box in a line that ends in a sign",
            &[(0, "c2", ""), (1, "", "12 34.5 "), (1, "c2 c4", ""), (3, "i", ""), (1, "", "two\nlines\n")],
            &[
                (".c2 { container-type: inline-size } .c4 { display: flex } @container not (min-width: 150px) { .c4 { color: red } }", &[]),
                (".c2 { display: contents } .page { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; height: 30px }", &[]),
            ],
        ),
    ];
    let mut wrong = Vec::new();
    for (name, items, steps) in CASES {
        let mut last = items.to_vec();
        let mut css = vec![steps[0].0];
        unsafe {
            let mut live = open(&css, items, WIDE);
            for &(sheet, classes) in &steps[1..] {
                live.doc.set_stylesheet(&css.len().to_string(), sheet);
                css.push(sheet);
                for &(i, class) in classes {
                    live.doc.set_class_list(live.nodes[i], class);
                    last[i - 1].1 = class;
                }
                if let Some(what) = settles(&mut live, WIDE, &open(&css, &last, WIDE)) {
                    wrong.push(format!("{name}, with {sheet}: {what}"));
                }
            }
        }
    }
    assert_none(&wrong, CASES.len());
}

/// The box around the restyled ones can be the container itself. It lays them out in their new order.
#[test]
fn a_container_orders_its_boxes_by_its_own_rule() {
    const BOXES: &str = ".v { container-type: inline-size; flex-direction: column } .a, .b { height: 20px }";
    const RULE: &str = "@container (min-width: 150px) { .a { order: 1 } }";
    let items: [Item; 3] = [(0, "v", ""), (1, "a", "first"), (1, "b", "second")];
    unsafe {
        let new = open(&[BOXES, ".a { order: 1 }"], &items, WIDE);
        let queried = open(&[BOXES, RULE], &items, WIDE);
        assert_eq!(drawn(&queried.doc), drawn(&new.doc), "a new page");
        let mut live = open(&[BOXES, RULE], &items, 120.);
        assert_ne!(drawn(&live.doc), drawn(&new.doc), "SETUP: the order is another one");
        assert_eq!(settles(&mut live, WIDE, &new), None, "a wider page");
    }
}

/// A Modal has a window of its own. The container in it is laid out by the height of that one.
#[test]
fn a_container_in_a_modal_is_laid_out_by_the_window_of_the_modal() {
    const BOX: &str = ".v { width: 300px; container-type: inline-size; display: grid; grid-template-rows: 50vh 20px } .b { height: 20px }";
    const RULE: &str = "@container (min-width: 150px) { .a { height: 30px } }";
    let open = |css: &[&str]| unsafe {
        let mut doc = mock_doc();
        for (i, css) in css.iter().enumerate() {
            doc.set_stylesheet(&i.to_string(), css);
        }
        let root = doc.root;
        let modal = doc.create_node(Tag::Modal);
        doc.insert_node(root, modal, null_mut());
        let around = doc.create_node(Tag::View);
        doc.set_class_list(around, "v");
        doc.insert_node(modal, around, null_mut());
        for class in ["a", "b"] {
            let part = doc.create_node(Tag::View);
            doc.set_class_list(part, class);
            doc.insert_node(around, part, null_mut());
        }
        doc.set_modal_viewport(WIDE, 800., 0., 0., 0., 0.);
        doc.show_modal(modal);
        doc.commit(WIDE, 400.);
        let places = (&(*around).children).iter().map(|&part| (*part).applied.frame.map(|f| (f.y, f.h))).collect::<Vec<_>>();
        (places, doc)
    };
    // The places in Chromium 159.
    assert_eq!(open(&[BOX, RULE]).0, [Some((0., 30.)), Some((400., 20.))]);
    // The Modal can be the container itself. It stays as high as its window.
    let itself = |css: &[&str]| unsafe {
        let mut doc = mock_doc();
        for (i, css) in css.iter().enumerate() {
            doc.set_stylesheet(&i.to_string(), css);
        }
        let root = doc.root;
        let modal = doc.create_node(Tag::Modal);
        doc.set_class_list(modal, "m");
        doc.insert_node(root, modal, null_mut());
        let part = doc.create_node(Tag::View);
        doc.set_class_list(part, "a");
        doc.insert_node(modal, part, null_mut());
        doc.set_modal_viewport(WIDE, 800., 0., 0., 0., 0.);
        doc.show_modal(modal);
        doc.commit(WIDE, 400.);
        [modal, part].map(|node| (*node).applied.frame.map(|f| (f.w, f.h)))
    };
    const MODAL: &str = ".m { container-type: inline-size; width: 300px }";
    let want = itself(&[MODAL, ".a { height: 30px }"]);
    assert_ne!(want, itself(&[MODAL]), "SETUP: the rule shows");
    assert_eq!(itself(&[MODAL, RULE]), want);
    // Without a width the Modal is as wide as its content, and that of a container counts as empty.
    assert_eq!(open(&[BOX, ".v { width: auto }", RULE]).0, [Some((0., 400.)), Some((400., 20.))]);
}

/// A rule holds no longer when its container is an ordinary box again. Chromium shows the child.
#[test]
fn a_hidden_child_shows_when_its_box_stops_being_a_container() {
    const CSS: &str = ".cq { container-type: inline-size } .w2 { width: 300px } .fb { padding: 1px }
        @container (min-width: 200px) { .qg { display: none } }";
    for child in ["qg", "v qg"] {
        let items = |class| [(0, class, ""), (1, child, ""), (2, "", "words")];
        unsafe {
            let mut live = open(&[CSS], &items("v cq w2 fb"), WIDE);
            assert!(!(*live.nodes[2]).view_attached, "SETUP: {child} is hidden");
            live.doc.set_class_list(live.nodes[1], "v fb");
            assert_eq!(settles(&mut live, WIDE, &open(&[CSS], &items("v fb"), WIDE)), None, "{child}");
            assert!((*live.nodes[2]).view_attached, "{child} shows");
            live.doc.set_class_list(live.nodes[1], "v cq w2 fb");
            live.doc.commit(WIDE, 480.);
            assert!(!(*live.nodes[2]).view_attached, "{child} is hidden again");
        }
    }
}
