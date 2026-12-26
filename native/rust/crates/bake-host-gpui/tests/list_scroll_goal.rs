//! `scrollToIndex` of a desktop List whose rows are higher than their estimate: it ends at its row.

use bake_core::node::Node;
use bake_core::style_keys::{BAKE_LIST_FLAG_DYNAMIC_HEIGHT, HANDLER_SCROLL, StyleKey};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::a11y::DesktopA11yNode;

const ROWS: usize = 41;
const ROW: f32 = 50.0;
const ESTIMATE: f32 = 40.0;
const VIEW: f32 = 120.0;

struct Rest {
    offset: f32,
    /// The content that the list knows, less the viewport.
    end: f32,
    /// The top of the row of the scroll, from the upper edge of the list. `None`: no slot shows it.
    top: Option<f32>,
}

fn page() -> String {
    format!(
        r#"
        var list = __bn.create({tag_list});
        __bn.style(list, {w}, 300, 0);
        __bn.style(list, {h}, {VIEW}, 0);
        __bn.style(list, {count}, {ROWS}, 0);
        __bn.style(list, {item}, {ESTIMATE}, 0);
        __bn.style(list, {flags}, {BAKE_LIST_FLAG_DYNAMIC_HEIGHT}, 0);
        __bn.handlers(list, {HANDLER_SCROLL});
        var listKey = __bn.key(list), labels = [];
        for (var i = 0; i < 12; i++) {{
            var slot = __bn.create({tag_view}), text = __bn.create({tag_text});
            __bn.style(slot, {w}, 300, 0);
            __bn.style(slot, {h}, {ROW}, 0);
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
    )
}

fn find(node: &DesktopA11yNode, name: &str) -> Option<f32> {
    let here = (node.label == name).then_some(node.frame.y);
    here.or_else(|| node.children.iter().find_map(|child| find(child, name)))
}

fn rest(host: &BakeDesktopHost, list: *mut Node, row: usize) -> Rest {
    let list = unsafe { &*list };
    let content = list.list_content_extent.expect("SETUP: the list has a content size").1;
    let tree = host.a11y_tree().expect("SETUP: a11y tree");
    Rest { offset: list.scroll_y, end: content - VIEW, top: find(&tree, &format!("Row {row}")) }
}

/// Where the list rests after the frames that the host asks for, and after ten more that nobody asked for.
fn scroll(row: usize, animated: bool) -> (Rest, Rest) {
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(page().as_bytes(), "list_scroll_goal.js").expect("SETUP: page");
    let _ = host.build_scene(300.0, 200.0, 1.0);
    let list = unsafe { (&(*host.document().root).children)[0] };
    let start = rest(&host, list, 1);
    assert_eq!((start.offset, start.top), (0.0, Some(ROW)), "SETUP: the first rows have their own height");

    let command = format!("1:{row}:{}:0", u8::from(animated));
    unsafe { host.document_mut().set_attr(list, "data-bake-scroll-index", Some(&command)) };
    let _ = host.build_scene(300.0, 200.0, 1.0);
    let mut frames = 0;
    while host.has_pending_rafs() || host.has_active_motion() {
        frames += 1;
        assert!(frames < 1000, "SETUP: the host still asks for frames");
        host.flush_rafs();
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    let first = rest(&host, list, row);
    for _ in 0..10 {
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    (first, rest(&host, list, row))
}

/// The row is at the upper edge, and the last one at the lower edge, where the content ends. The offset depends on
/// what the list knows of the rows between: they keep the estimate until they were on the screen.
#[test]
fn a_scroll_to_a_row_ends_at_that_row_when_rows_are_higher_than_their_estimate() {
    let mut lines = Vec::new();
    let mut red = false;
    for row in [20, ROWS - 1] {
        let last = row == ROWS - 1;
        let place = if last { VIEW - ROW } else { 0.0 };
        for animated in [true, false] {
            let (first, later) = scroll(row, animated);
            for (when, at) in [("at rest", &first), ("ten frames later", &later)] {
                let there = at.top.is_some_and(|top| (top - place).abs() <= 0.5);
                let bad = !there || (last && (at.offset - at.end).abs() > 0.5);
                red |= bad;
                lines.push(format!(
                    "{} row {row}, animated {animated}, {when}: top of the row {:?}, expected {place}; offset {}, end {}",
                    if bad { "WRONG" } else { "ok   " }, at.top, at.offset, at.end,
                ));
            }
        }
    }
    println!("{}", lines.join("\n"));
    assert!(!red, "\n{}", lines.join("\n"));
}
