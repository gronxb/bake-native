//! `scrollToIndex` and `scrollToEnd` of a desktop List whose rows are higher than their estimate: they end at the row,
//! and at the end.

use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, HANDLER_SCROLL, StyleKey};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::a11y::DesktopA11yNode;

const ROWS: usize = 41;
const ROW: f32 = 50.0;
const ESTIMATE: f32 = 40.0;
const VIEW: f32 = 120.0;

#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Plain,
    Horizontal,
    Inverted,
}

/// When the command of the scroll comes.
#[derive(Clone, Copy, PartialEq)]
enum When {
    AfterTheFirstRows,
    InTheFirstCommit,
    /// The list is 0 long in the first commit, and gets its length later.
    BeforeTheListHasASize,
}

struct Rest {
    offset: f32,
    /// The content that the list knows, less the viewport.
    end: f32,
    /// The start of the row of the scroll, from the start of the list on the screen. `None`: no slot shows it.
    top: Option<f32>,
}

/// `command`: a `scrollToIndex` that is there in the first commit.
fn page(kind: Kind, command: &str, view: f32) -> String {
    let horizontal = kind == Kind::Horizontal;
    let (list_w, list_h) = if horizontal { (view, 100.0) } else { (300.0, view) };
    let (row_w, row_h) = if horizontal { (ROW, 100.0) } else { (300.0, ROW) };
    let inverted = if kind == Kind::Inverted { BAKE_LIST_FLAG_INVERTED } else { 0 };
    format!(
        r#"
        var list = __bn.create({tag_list});
        __bn.style(list, {w}, {list_w}, 0);
        __bn.style(list, {h}, {list_h}, 0);
        __bn.style(list, {sideways}, {horizontal}, 0);
        __bn.style(list, {count}, {ROWS}, 0);
        __bn.style(list, {item}, {ESTIMATE}, 0);
        __bn.style(list, {flags}, {flag_bits}, 0);
        __bn.handlers(list, {HANDLER_SCROLL});
        var listKey = __bn.key(list), labels = [];
        for (var i = 0; i < 12; i++) {{
            var slot = __bn.create({tag_view}), text = __bn.create({tag_text});
            __bn.style(slot, {w}, {row_w}, 0);
            __bn.style(slot, {h}, {row_h}, 0);
            __bn.text(text, "Row " + i);
            __bn.insert(slot, text, null);
            __bn.insert(list, slot, null);
            labels.push(text);
        }}
        globalThis.__bnDispatch = function(key, type, payload) {{
            if (key !== listKey || type !== "bind") return false;
            __bn.text(labels[Math.floor(payload / 16777216)], "Row " + payload % 16777216);
            return true;
        }};
        if ("{command}") __bn.attr(list, "data-bake-scroll-index", "{command}");
        __bn.insert(__bn.root(), list, null);
        __bn.commit();
        "#,
        tag_list = Tag::List as u32,
        tag_view = Tag::View as u32,
        tag_text = Tag::Text as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
        count = StyleKey::ListItemCount as u32,
        item = StyleKey::ListItemHeight as u32,
        flags = StyleKey::ListFlags as u32,
        flag_bits = BAKE_LIST_FLAG_DYNAMIC_HEIGHT | inverted,
        sideways = StyleKey::ListHorizontal as u32,
        horizontal = u32::from(horizontal),
    )
}

fn find(node: &DesktopA11yNode, name: &str, horizontal: bool) -> Option<f32> {
    let here = (node.label == name).then_some(if horizontal { node.frame.x } else { node.frame.y });
    here.or_else(|| node.children.iter().find_map(|child| find(child, name, horizontal)))
}

fn rest(host: &BakeDesktopHost, list: *mut Node, row: usize, kind: Kind) -> Rest {
    let list = unsafe { &*list };
    let horizontal = kind == Kind::Horizontal;
    let content = list.list_content_extent.expect("SETUP: the list has a content size");
    let (offset, content) = if horizontal { (list.scroll_x, content.0) } else { (list.scroll_y, content.1) };
    let tree = host.a11y_tree().expect("SETUP: a11y tree");
    Rest { offset, end: content - VIEW, top: find(&tree, &format!("Row {row}"), horizontal) }
}

/// Where the list rests after the frames that the host asks for, and after ten more that nobody asked for.
fn scroll(kind: Kind, row: usize, animated: bool, comes: When) -> (Rest, Rest) {
    scroll_to(&row.to_string(), kind, row, animated, comes)
}

/// `to`: the row or `end`. `row` is the one to look at.
fn scroll_to(to: &str, kind: Kind, row: usize, animated: bool, comes: When) -> (Rest, Rest) {
    let command = format!("1:{to}:{}:0", u8::from(animated));
    let at_once = if comes == When::AfterTheFirstRows { "" } else { &command };
    let page = page(kind, at_once, if comes == When::BeforeTheListHasASize { 0.0 } else { VIEW });
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(page.as_bytes(), "list_scroll_goal.js").expect("SETUP: page");
    let _ = host.build_scene(300.0, 200.0, 1.0);
    let list = unsafe { (&(*host.document().root).children)[0] };
    if comes == When::BeforeTheListHasASize {
        let along = if kind == Kind::Horizontal { StyleKey::Width } else { StyleKey::Height };
        unsafe { host.document_mut().set_style(list, along, f64::from(VIEW), 0) };
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    if comes == When::AfterTheFirstRows {
        let start = rest(&host, list, 1, kind);
        let expected =
            if kind == Kind::Inverted { (start.end, Some(VIEW - 2.0 * ROW)) } else { (0.0, Some(ROW)) };
        assert_eq!((start.offset, start.top), expected, "SETUP: the first rows have their own height");
        unsafe { host.document_mut().set_attr(list, "data-bake-scroll-index", Some(&command)) };
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    let mut frames = 0;
    while host.has_pending_rafs() || host.has_active_motion() {
        frames += 1;
        assert!(frames < 1000, "SETUP: the host still asks for frames");
        host.flush_rafs();
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    let first = rest(&host, list, row, kind);
    for _ in 0..10 {
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    (first, rest(&host, list, row, kind))
}

/// The row is at the edge where the list starts, and the last two are at the other end of the content. The offset
/// depends on what the list knows of the rows between: they keep the estimate until they were on the screen.
fn ends_at_its_row(kind: Kind, comes: When) {
    let mut lines = Vec::new();
    let mut red = false;
    for row in [20, ROWS - 2, ROWS - 1] {
        let at_end = row >= ROWS - 2;
        let from_start = if at_end { VIEW - (ROWS - row) as f32 * ROW } else { 0.0 };
        let place = if kind == Kind::Inverted { VIEW - ROW - from_start } else { from_start };
        for animated in [true, false] {
            let (first, later) = scroll(kind, row, animated, comes);
            for (when, at) in [("at rest", &first), ("ten frames later", &later)] {
                let there = at.top.is_some_and(|top| (top - place).abs() <= 0.5);
                let end = if kind == Kind::Inverted { 0.0 } else { at.end };
                let bad = !there || (at_end && (at.offset - end).abs() > 0.5);
                red |= bad;
                lines.push(format!(
                    "{} row {row}, animated {animated}, {when}: the row is at {:?}, expected {place}; offset {}, end {}",
                    if bad { "WRONG" } else { "ok   " }, at.top, at.offset, at.end,
                ));
            }
        }
    }
    assert!(!red, "\n{}", lines.join("\n"));
}

#[test]
fn a_scroll_to_a_row_ends_at_that_row_when_rows_are_higher_than_their_estimate() {
    ends_at_its_row(Kind::Plain, When::AfterTheFirstRows);
}

#[test]
fn a_scroll_to_a_row_of_a_horizontal_list_ends_at_that_row() {
    ends_at_its_row(Kind::Horizontal, When::AfterTheFirstRows);
}

#[test]
fn a_scroll_to_a_row_of_an_inverted_list_ends_at_that_row() {
    ends_at_its_row(Kind::Inverted, When::AfterTheFirstRows);
}

/// A chat that opens at its last message.
#[test]
fn a_scroll_in_the_first_commit_ends_at_its_row() {
    ends_at_its_row(Kind::Plain, When::InTheFirstCommit);
}

#[test]
fn a_scroll_in_the_first_commit_of_an_inverted_list_ends_at_its_row() {
    ends_at_its_row(Kind::Inverted, When::InTheFirstCommit);
}

#[test]
fn a_scroll_before_the_list_has_a_size_ends_at_its_row() {
    ends_at_its_row(Kind::Plain, When::BeforeTheListHasASize);
}

#[test]
fn a_scroll_before_an_inverted_list_has_a_size_ends_at_its_row() {
    ends_at_its_row(Kind::Inverted, When::BeforeTheListHasASize);
}

/// The heights arrive after the scroll, and the end goes away from it.
#[test]
fn a_scroll_to_the_end_ends_at_the_end() {
    for comes in [When::AfterTheFirstRows, When::InTheFirstCommit, When::BeforeTheListHasASize] {
        for (kind, last) in [(Kind::Plain, ROWS - 1), (Kind::Horizontal, ROWS - 1), (Kind::Inverted, 0)] {
            let (first, later) = scroll_to("end", kind, last, false, comes);
            for at in [first, later] {
                assert_eq!(at.offset, at.end, "row {last}");
                assert_eq!(at.top, Some(VIEW - ROW), "row {last}");
            }
        }
    }
}

/// The list is below and beside other content. The reader turns the wheel, and the offset of the app comes after a row
/// that an earlier commit asked for.
#[test]
fn the_reader_and_a_later_offset_end_the_goal_of_a_list_inside_a_page() {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    let page = page(Kind::Plain, "1:20:0:0", VIEW);
    host.boot_hermes_and_eval(page.as_bytes(), "list_scroll_goal.js").expect("SETUP: page");
    let list = unsafe { (&(*host.document().root).children)[0] };
    unsafe {
        host.document_mut().set_style(list, StyleKey::MarginLeft, 40.0, 0);
        host.document_mut().set_style(list, StyleKey::MarginTop, 60.0, 0);
    }
    let _ = host.build_scene(300.0, 200.0, 1.0);
    let there = rest(&host, list, 20, Kind::Plain);
    assert_eq!(there.top, Some(60.0), "SETUP: row 20 is at the upper edge of the list");

    host.handle_scroll(100.0, 100.0, 0.0, 30.0);
    let _ = host.build_scene(300.0, 200.0, 1.0);
    assert_eq!(rest(&host, list, 20, Kind::Plain).top, Some(30.0), "the reader has moved it by 30");

    unsafe {
        host.document_mut().set_attr(list, "data-bake-scroll-index", Some("2:30:0:0"));
        host.document_mut().commit(300.0, 200.0);
        host.document_mut().scroll_to(list, 0.0, 0.0, false);
    }
    for _ in 0..3 {
        let _ = host.build_scene(300.0, 200.0, 1.0);
        assert_eq!(unsafe { (*list).scroll_y }, 0.0, "the offset came last");
    }
}
