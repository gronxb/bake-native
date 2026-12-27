//! A desktop List on the baked first screen gives its slots other rows before JavaScript runs. JavaScript draws row `i`
//! in slot `i` until it hears something else, so it hears of each other row when it starts.

use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
use bake_core::doc::Doc;
use bake_core::node::ListSlotBinding;
use bake_core::style_keys::{
    BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey,
};
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::a11y::DesktopA11yNode;
use bake_host_gpui::native_host::GpuiNativeHost;
use std::collections::HashMap;

const SLOTS: usize = 12;
const VIEW: f32 = 120.0;
const ESTIMATE: f32 = 40.0;
/// The rows of the first screen are higher than the others in a list with dynamic heights.
const FIRST: f32 = 50.0;
const OTHER: f32 = 30.0;

/// JavaScript adopts the first screen, and draws a row in a slot when it hears of it.
const PAGE: &str = r#"
    var list = __bn.takeHydrationTree().children[0], slots = list.children;
    var listKey = __bn.key(list.h);
    globalThis.__bnDispatch = function(key, type, payload) {
        if (key !== listKey) return false;
        if (type === "unbind") console.log("free:" + payload);
        if (type !== "bind") return false;
        var slot = Math.floor(payload / 16777216), row = payload % 16777216;
        if (slot >= slots.length) return console.log("asked:" + slot + ":" + row), false;
        console.log("heard:" + slot + ":" + row);
        __bn.text(slots[slot].children[0].h, "Row " + row);
        __bn.style(slots[slot].h, HEIGHT_KEY, height(row), 0);
        return true;
    };
    __bn.commit();
"#;

fn page(flags: u32) -> String {
    let height = if flags & BAKE_LIST_FLAG_DYNAMIC_HEIGHT != 0 {
        format!("row < {SLOTS} ? {FIRST} : {OTHER}")
    } else {
        format!("{ESTIMATE}")
    };
    let page = PAGE.replace("HEIGHT_KEY", &(StyleKey::Height as u32).to_string());
    format!("function height(row) {{ return {height}; }}\n{page}")
}

fn first_screen(rows: usize, slots: usize, flags: u32, page: &str) -> Vec<u8> {
    let slot_height = if flags & BAKE_LIST_FLAG_DYNAMIC_HEIGHT != 0 { FIRST } else { ESTIMATE };
    unsafe {
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        let list = doc.create_node(Tag::List);
        doc.set_style(list, StyleKey::Width, 300.0, 0);
        doc.set_style(list, StyleKey::Height, f64::from(VIEW), 0);
        doc.set_style(list, StyleKey::ListItemCount, rows as f64, 0);
        doc.set_style(list, StyleKey::ListItemHeight, f64::from(ESTIMATE), 0);
        doc.set_style(list, StyleKey::ListFlags, f64::from(flags), 0);
        for i in 0..slots {
            let slot = doc.create_node(Tag::View);
            let text = doc.create_node(Tag::Text);
            doc.set_style(slot, StyleKey::Width, 300.0, 0);
            doc.set_style(slot, StyleKey::Height, f64::from(slot_height), 0);
            doc.set_text(text, &format!("Row {i}"));
            doc.insert_node(slot, text, std::ptr::null_mut());
            doc.insert_node(list, slot, std::ptr::null_mut());
        }
        let root = doc.root;
        doc.insert_node(root, list, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "", 0, compute_hbc_identity(page.as_bytes()), 300.0, 200.0)
    }
}

/// The list after the frames of the first screen and the start of JavaScript.
fn start(rows: usize, flags: u32) -> BakeDesktopHost {
    start_with(SLOTS, rows, flags)
}

fn start_with(slots: usize, rows: usize, flags: u32) -> BakeDesktopHost {
    let page = page(flags);
    let mut host = BakeDesktopHost::new(300.0, 200.0, 1.0);
    host.load_baked_first_frame(&first_screen(rows, slots, flags, &page), Some(page.as_bytes()))
        .expect("SETUP: first screen");
    let _ = host.build_scene(300.0, 200.0, 1.0);
    host.boot_hermes_and_eval(page.as_bytes(), "list_first_screen.js").expect("SETUP: page");
    host
}

/// The rows that JavaScript heard of: slot and row.
fn heard(host: &BakeDesktopHost) -> Vec<(usize, usize)> {
    told(host, "heard:")
}

fn told(host: &BakeDesktopHost, what: &str) -> Vec<(usize, usize)> {
    host.logs()
        .iter()
        .filter_map(|(_, line)| line.strip_prefix(what)?.split_once(':'))
        .map(|(slot, row)| (slot.parse().unwrap(), row.parse().unwrap()))
        .collect()
}

/// The slots that JavaScript heard have no row.
fn free(host: &BakeDesktopHost) -> Vec<usize> {
    host.logs().iter().filter_map(|(_, line)| line.strip_prefix("free:")?.parse().ok()).collect()
}

fn labels(node: &DesktopA11yNode, out: &mut Vec<(usize, f32)>) {
    if let Some(row) = node.label.strip_prefix("Row ").and_then(|row| row.parse().ok()) {
        out.push((row, node.frame.y));
    }
    for child in &node.children {
        labels(child, out);
    }
}

/// The rows on the screen from top to bottom, with their upper edges.
fn on_screen(host: &BakeDesktopHost) -> Vec<(usize, f32)> {
    let mut rows = Vec::new();
    labels(&host.a11y_tree().expect("SETUP: a11y tree"), &mut rows);
    rows.retain(|&(_, top)| (0.0..VIEW).contains(&top));
    rows.sort_by(|a, b| a.1.total_cmp(&b.1));
    rows.dedup();
    rows
}

/// Each slot shows the row that the list has there: the last one that JavaScript heard of, or the one with its number.
fn slots_show_their_rows(host: &BakeDesktopHost, rows: &[(usize, usize)]) {
    let list = unsafe { (&(*host.document().root).children)[0] };
    let last: HashMap<usize, usize> = rows.iter().copied().collect();
    let slots = unsafe { (*list).children.clone() };
    for (slot, node) in slots.into_iter().enumerate() {
        let ListSlotBinding::Bound { row, .. } = (unsafe { (*node).list_slot_binding }) else { continue };
        let shows = last.get(&slot).copied().unwrap_or(slot);
        assert_eq!(shows, row as usize, "slot {slot} shows another row than the list has there: {rows:?}");
    }
}

/// A chat stands at its end on the first screen.
#[test]
fn a_list_that_starts_at_its_end_has_its_last_rows_when_javascript_starts() {
    // With 14 rows some of the last ones keep the slot that they have on the first screen.
    for rows in [14, 100] {
        let mut host = start(rows, BAKE_LIST_FLAG_STICKY_BOTTOM);
        let told = heard(&host);
        slots_show_their_rows(&host, &told);
        let _ = host.build_scene(300.0, 200.0, 1.0);
        assert_eq!(on_screen(&host), [(rows - 3, 0.0), (rows - 2, 40.0), (rows - 1, 80.0)], "{rows} rows");
        let mut slots: Vec<usize> = told.iter().map(|&(slot, _)| slot).collect();
        slots.sort_unstable();
        slots.dedup();
        assert_eq!(slots.len(), told.len(), "each slot is told once: {told:?}");
    }
}

/// The last rows are lower than the ones in the slots of the first screen.
#[test]
fn a_list_of_rows_with_their_own_heights_ends_at_its_last_row_when_javascript_starts() {
    let mut host = start(100, BAKE_LIST_FLAG_STICKY_BOTTOM | BAKE_LIST_FLAG_DYNAMIC_HEIGHT);
    for _ in 0..10 {
        let _ = host.build_scene(300.0, 200.0, 1.0);
    }
    let told = heard(&host);
    slots_show_their_rows(&host, &told);
    assert_eq!(on_screen(&host), [(96, 0.0), (97, 30.0), (98, 60.0), (99, 90.0)]);
    let list = unsafe { (&(*host.document().root).children)[0] };
    let content = unsafe { (*list).list_content_extent }.expect("SETUP: the list has a content size").1;
    let mut drawn: Vec<usize> = told.iter().map(|&(_, row)| row).filter(|&row| row >= SLOTS).collect();
    drawn.sort_unstable();
    drawn.dedup();
    let others = 100 - SLOTS - drawn.len();
    let expected = SLOTS as f32 * FIRST + drawn.len() as f32 * OTHER + others as f32 * ESTIMATE;
    assert_eq!(content, expected, "{} rows were drawn: {drawn:?}", drawn.len());
}

/// The first screen has 2 slots for the 3 rows in view. JavaScript hears which rows these two have, and is asked for the
/// others, once. It makes none here.
#[test]
fn a_first_screen_with_fewer_slots_than_rows_in_view_asks_when_javascript_starts() {
    for (flags, in_view) in [(0, 0..3), (BAKE_LIST_FLAG_STICKY_BOTTOM, 97..100)] {
        let mut host = start_with(2, 100, flags);
        for _ in 0..3 {
            let _ = host.build_scene(300.0, 200.0, 1.0);
        }
        slots_show_their_rows(&host, &heard(&host));
        let asked = told(&host, "asked:");
        assert!(!asked.is_empty(), "flags {flags}: no ask");
        let slots: Vec<usize> = asked.iter().map(|&(slot, _)| slot).collect();
        assert_eq!(slots, (2..2 + asked.len()).rev().collect::<Vec<_>>(), "flags {flags}: one ask, the last slot first");
        let mut rows: HashMap<usize, usize> = (0..2).map(|i| (i, i)).collect();
        rows.extend(heard(&host).into_iter().chain(asked));
        for row in in_view {
            assert!(rows.values().any(|&other| other == row), "flags {flags}: row {row} has no slot: {rows:?}");
        }
    }
}

/// The slots that have no row are told once, and the rows stay on the screen.
#[test]
fn a_list_with_fewer_rows_than_slots_tells_its_free_slots_once() {
    for flags in [0, BAKE_LIST_FLAG_STICKY_BOTTOM] {
        let mut host = start(5, flags);
        let first = if flags == 0 { 0 } else { 2 };
        let rows: Vec<_> = (0..3).map(|i| (first + i, i as f32 * ESTIMATE)).collect();
        for _ in 0..3 {
            let _ = host.build_scene(300.0, 200.0, 1.0);
            assert_eq!(on_screen(&host), rows, "flags {flags}");
            assert_eq!(free(&host), (5..SLOTS).collect::<Vec<_>>(), "flags {flags}");
        }
        slots_show_their_rows(&host, &heard(&host));
        assert!(heard(&host).is_empty(), "flags {flags}: {:?}", heard(&host));
    }
}

/// The control: each slot shows its own row, and JavaScript hears nothing.
#[test]
fn a_list_that_starts_at_its_start_tells_nothing() {
    for flags in [0, BAKE_LIST_FLAG_INVERTED] {
        let mut host = start(100, flags);
        let _ = host.build_scene(300.0, 200.0, 1.0);
        let rows = if flags == 0 { [(0, 0.0), (1, 40.0), (2, 80.0)] } else { [(2, 0.0), (1, 40.0), (0, 80.0)] };
        assert_eq!(on_screen(&host), rows, "flags {flags}");
        slots_show_their_rows(&host, &heard(&host));
        assert!(heard(&host).is_empty(), "flags {flags}: {:?}", heard(&host));
    }
}
