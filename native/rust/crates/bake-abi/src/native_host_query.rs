//! UIKit document query entry points. Node handles must come from the native API.
#![allow(unsafe_op_in_unsafe_fn)]
use bake_core::list_goal::{self, Goal, Request};
use bake_core::list_place::RowEdit;
use bake_core::list_slot_need::{LaidOutRow, SlotNeed};
use bake_core::style::Frame;
use bake_core::text_extras::{DecorationLines, decoration_lines};
use bake_core::{doc::{NativeDoc, PageLook}, node::Node};
use std::cell::RefCell;
use std::ffi::c_char;
use std::ffi::c_void;

use super::c_str_slice;

#[repr(C)]
pub struct StickyOffset {
    pub x: f32,
    pub y: f32,
}

#[unsafe(no_mangle)]
pub extern "C" fn bake_native_sticky_offset(
    constraint: bake_host::StickyConstraint,
    scroll_x: f32,
    scroll_y: f32,
    width: f32,
    height: f32,
) -> StickyOffset {
    let (x, y) = constraint.offset_for_scroll(scroll_x, scroll_y, width, height);
    StickyOffset { x, y }
}

/// Where the lines of `text-decoration` go, in device px. The host gives the baseline of a line it broke itself and the
/// ascent that placed it. `underline_offset` is CSS px, and `NAN` for `auto`.
#[unsafe(no_mangle)]
pub extern "C" fn bake_native_decoration_lines(
    baseline: f32,
    font_size: f32,
    ascent: f32,
    underline_offset: f32,
    scale: f32,
) -> DecorationLines {
    decoration_lines(baseline, font_size, ascent, Some(underline_offset).filter(|offset| offset.is_finite()), scale)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_live_node_count(doc: *const NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).core.live_nodes
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_view_by_id(
    doc: *const NativeDoc,
    id_utf8: *const c_char,
    id_len: usize,
) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let Some(id) = c_str_slice(id_utf8, id_len) else {
        return std::ptr::null_mut();
    };
    (*doc).view_by_id(id)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_hit_test(
    doc: *const NativeDoc,
    x: f32,
    y: f32,
) -> *mut Node {
    doc.as_ref()
        .map_or(std::ptr::null_mut(), |d| d.hit_test(x, y))
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_has_active_motion(doc: *const NativeDoc) -> u8 {
    u8::from(doc.as_ref().is_some_and(|d| !d.motion.is_empty()))
}

/// Whether a commit changed a box JS observes since the last call. The host then sends `layout`.
///
/// # Safety
/// Use a live native document or null on its thread, without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_take_layout_report(doc: *mut NativeDoc) -> u8 {
    u8::from(doc.as_mut().is_some_and(|d| d.take_layout_report()))
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_root_bg_argb(doc: *const NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).root_bg_argb()
}

/// # Safety
/// Use a live native document or null, serialized without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_canvas_argb(doc: *const NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    let doc = &*doc;
    doc.css.canvas_color_argb()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_page_look(
    doc: *const NativeDoc,
    page: *const Node,
    bar_argb: u32,
    window_argb: u32,
) -> PageLook {
    if doc.is_null() {
        return PageLook::default();
    }
    (*doc).page_look(page, bar_argb, window_argb)
}

/// # Safety
/// Use a live native document or null. The pointer is valid until the document is freed.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_page_look_version(doc: *const NativeDoc) -> *const u64 {
    if doc.is_null() {
        return std::ptr::null();
    }
    (*doc).page_background_changes_ptr()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_root_scroll_locked(doc: *const NativeDoc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).root_scroll_locked())
}

/// Return the bound view and its options in a single lookup. A zero interval leaves paging in control.
/// # Safety
/// The node must be live or null. Each output must be writable. Use on the document thread.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_scroll_view(
    node: *const Node,
    interval: *mut f32,
    paging: *mut bool,
    horizontal: *mut bool,
    drag_events: *mut bool,
) -> *mut c_void {
    let scroll = node.as_ref().filter(|n| !n.removed);
    let attr = |name: &str| scroll.and_then(|n| n.get_attr(name));
    *interval = scroll.map_or(0., Node::scroll_snap_interval);
    *paging = attr("data-bake-paging") == Some("true");
    *horizontal = attr("data-bake-scroll-horizontal") == Some("true");
    *drag_events = attr("data-bake-scroll-drag") == Some("true");
    bake_native_node_view(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_overlay_backdrop_argb(doc: *const NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).overlay_backdrop_argb()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_top_overlay_view(doc: *const NativeDoc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_overlay_view()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_has_modal(doc: *const NativeDoc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).has_modal())
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_top_modal_view(doc: *const NativeDoc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).top_modal_view()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_top_overlay_is_modal(doc: *const NativeDoc) -> u8 {
    if doc.is_null() {
        return 0;
    }
    u8::from((*doc).top_overlay_is_modal())
}

/// # Safety
/// Use a live native document or null, serialized without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_overlay_count(doc: *const NativeDoc) -> u32 {
    if doc.is_null() {
        return 0;
    }
    (*doc).overlay_count() as u32
}

/// # Safety
/// Use a live native document and a writable `out` pointer, serialized without reentry.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_overlay_at(
    doc: *const NativeDoc,
    index: u32,
    out: *mut bake_core::doc::HostOverlayEntry,
) -> u8 {
    if doc.is_null() || out.is_null() {
        return 0;
    }
    let Some(entry) = (*doc).overlay_entry(index as usize) else {
        return 0;
    };
    *out = entry;
    1
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_light_dismiss_target(
    _doc: *const NativeDoc,
    _hit: *const Node,
) -> *mut Node {
    std::ptr::null_mut()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_open_sheet_view(doc: *const NativeDoc) -> *mut c_void {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    (*doc).open_sheet_view()
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_content_height(doc: *const NativeDoc) -> f32 {
    if doc.is_null() {
        return 0.0;
    }
    (*doc).content_height()
}

/// What the page scrolls over, `bake_core::doc::PageExtent`.
#[repr(C)]
#[derive(Clone, Copy, Default)]
pub struct PageExtent {
    pub width: f32,
    pub height: f32,
    pub scrolls_sideways: bool,
}

/// # Safety
/// Use a live native document or null, on the document thread.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_page_extent(doc: *const NativeDoc) -> PageExtent {
    if doc.is_null() {
        return PageExtent::default();
    }
    let bake_core::doc::PageExtent { width, height, scrolls_sideways } = (*doc).page_extent();
    PageExtent { width, height, scrolls_sideways }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_flags(node: *const Node) -> u32 {
    if node.is_null() || (*node).doc.is_null() {
        return 0;
    }
    (*(*node).doc.cast::<NativeDoc>()).list_flags(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_get_rect(node: *const Node, out: *mut Frame) {
    if node.is_null() || out.is_null() || (*node).doc.is_null() {
        return;
    }
    *out = (*(*node).doc.cast::<NativeDoc>()).node_rect(node);
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_layout_dump_json(doc: *mut NativeDoc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    let json = (*doc).layout_dump_json();
    match std::ffi::CString::new(json) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_a11y_json(doc: *const NativeDoc) -> *mut c_char {
    if doc.is_null() {
        return std::ptr::null_mut();
    }
    match std::ffi::CString::new((*doc).a11y_json()) {
        Ok(cs) => cs.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_a11y_error_message(node: *const Node) -> *mut c_char {
    bake_core::ffi::bake_node_a11y_error_message(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_view(node: *const Node) -> *mut c_void {
    bake_core::ffi::bake_node_view(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_first_child(node: *const Node) -> *mut Node {
    bake_core::ffi::bake_node_first_child(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_next_sibling(node: *const Node) -> *mut Node {
    bake_core::ffi::bake_node_next_sibling(node)
}

/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_doc_node_view(
    doc: *const NativeDoc,
    node_ptr: usize,
) -> *mut c_void {
    let Some(doc_ref) = doc.as_ref() else {
        return std::ptr::null_mut();
    };
    if node_ptr == 0 || doc_ref.root.is_null() {
        return std::ptr::null_mut();
    }
    unsafe fn find_view(cur: *const Node, target: usize) -> *mut c_void {
        if cur.is_null() {
            return std::ptr::null_mut();
        }
        let n = &*cur;
        if n.removed {
            return std::ptr::null_mut();
        }
        // Compare live handles only. JSI passes a numeric event key, never dereference it.
        if cur as usize == target {
            return n.view;
        }
        for &child in &n.children {
            let found = find_view(child, target);
            if !found.is_null() {
                return found;
            }
        }
        std::ptr::null_mut()
    }
    find_view(doc_ref.root, node_ptr)
}

/// Returns the required capacity. An undersized buffer is left untouched.
/// # Safety
/// The list must be null or live and out must be writable for capacity entries.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_full_width_rows(
    list: *const Node,
    out: *mut i32,
    capacity: usize,
) -> usize {
    if list.is_null() || (*list).removed { return 0 }
    let rows = bake_core::list_place::full_width_rows(&*list);
    if !out.is_null() && rows.len() <= capacity {
        std::ptr::copy_nonoverlapping(rows.as_ptr(), out, rows.len());
    }
    rows.len()
}

/// The rows of a `<bake-list>` that came or went since the command `last_seq`. Writes the number of the
/// newest command, which is where a new view starts (it asks with `UINT32_MAX`), the old and the new index
/// of the row that keeps its place (-1 for none, -2 when the list stays at its start), and
/// `[at, removed, added]` for each run. Returns how many numbers the runs have, or -1 when nothing changed.
/// With too little room the runs are not written; call again with enough.
/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. `out_edits` must be writable for `capacity` numbers and the other outputs for one.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_rows(
    list: *const Node,
    last_seq: u32,
    out_seq: *mut u32,
    out_old_row: *mut i32,
    out_new_row: *mut i32,
    out_edits: *mut u32,
    capacity: usize,
) -> i32 {
    if list.is_null() || (*list).removed {
        return -1;
    }
    *out_seq = bake_core::list_place::newest_rows_seq(list);
    let Some(rows) = bake_core::list_place::list_rows_command(list, last_seq) else { return -1 };
    let numbers = rows.edits.iter().flat_map(|edit| [edit.at, edit.removed, edit.added]);
    let count = rows.edits.len() * 3;
    if count <= capacity {
        (*out_old_row, *out_new_row) = rows.keep.as_pair();
        for (i, number) in numbers.enumerate() {
            *out_edits.add(i) = number;
        }
    }
    count as i32
}

/// The rows of a `<bake-list>` that got another item since the change `last_seq`, as `[from, until]` for each
/// run. They count in the rows of now. Writes the number of the newest change, which is where a new view starts
/// (it asks with `UINT32_MAX`). Returns how many numbers the runs have. With too little room none is written.
/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. `out_rows` must be writable for `capacity` numbers and `out_seq` for one.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_items(
    list: *const Node,
    last_seq: u32,
    out_seq: *mut u32,
    out_rows: *mut u32,
    capacity: usize,
) -> usize {
    if list.is_null() || (*list).removed {
        return 0;
    }
    *out_seq = bake_core::list_empty_rows::newest_items_seq(list);
    let rows = || bake_core::list_empty_rows::changed_items(list, last_seq);
    let count = rows().count() * 2;
    if count <= capacity {
        for (i, row) in rows().flat_map(|rows| [rows.start, rows.end]).enumerate() {
            *out_rows.add(i) = row;
        }
    }
    count
}

/// Which of the rows that are 0 high have a cell, in order (`EmptyRows::choose_in_list` of the core). `runs` has
/// `[from, until]` for each run of them and `tops` its place. `marked` has the rows that are to be measured again,
/// in order. Returns how many rows it wrote: never more than `run_count + limit`, which `out_rows` has room for.
/// `out_near` gets `[from, until]`, the runs up to a viewport away. With more of them than `limit` some have no slot, and
/// the answer has exactly one row of each run, in the same places.
/// # Safety
/// The inputs must be readable for their counts, `out_rows` writable for `run_count + limit` numbers and `out_near`
/// for two.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_list_empty_rows(
    runs: *const u32,
    tops: *const f32,
    run_count: usize,
    marked: *const u32,
    marked_count: usize,
    offset: f32,
    viewport: f32,
    max_scroll: f32,
    inverted: bool,
    edge: f32,
    limit: usize,
    out_rows: *mut u32,
    out_near: *mut u32,
) -> usize {
    let place = bake_core::list_empty_rows::ListPlace { offset, viewport, max_scroll, inverted, edge };
    let runs = (0..run_count).map(|i| place.run(*runs.add(2 * i), *runs.add(2 * i + 1), *tops.add(i)));
    let marked = if marked_count == 0 { &[] } else { std::slice::from_raw_parts(marked, marked_count) };
    let is_marked = |row: u32| marked.binary_search(&row).is_ok();
    thread_local!(static KEPT: RefCell<bake_core::list_empty_rows::EmptyRows> = RefCell::default());
    KEPT.with_borrow_mut(|empty| {
        empty.runs.clear();
        empty.runs.extend(runs);
        empty.choose_in_list(viewport, is_marked, limit);
        *out_near = empty.near.start as u32;
        *out_near.add(1) = empty.near.end as u32;
        std::ptr::copy_nonoverlapping(empty.rows.as_ptr(), out_rows, empty.rows.len());
        empty.rows.len()
    })
}

/// The slots that a list asks for, as `[slot, row]` for each, the last slot first (`SlotNeed::ask` of the core).
/// `laid_out` has `[row, facts]` for each of its `count` rows, in order: the bits of `BAKE_LIST_ROW_*`. `closed` has a row of
/// each closed run near the screen that has no slot, and `short_runs` of these runs get none of the `slots`. `asked` is the
/// number of slots of the last ask. Returns how many slots it wrote, 0 when the need is no larger than the last one: never
/// more than `count + closed_count`, which `out_asks` has room for. A list asks only while it lacks a slot and each row
/// with one has its height.
/// # Safety
/// `laid_out` must be readable for `2 * count` numbers, `closed` for `closed_count`, and `out_asks` writable for
/// `2 * (count + closed_count)`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_list_slot_need(
    laid_out: *const u32,
    count: usize,
    closed: *const u32,
    closed_count: usize,
    short_runs: usize,
    slots: usize,
    asked: usize,
    out_asks: *mut u32,
) -> usize {
    let laid_out = (0..count).map(|i| LaidOutRow::from_facts(*laid_out.add(2 * i), *laid_out.add(2 * i + 1)));
    let closed = (0..closed_count).map(|i| *closed.add(i));
    let mut need = SlotNeed::after(asked);
    let asks = need.ask(laid_out, closed, short_runs, slots, || true);
    for (i, &(slot, row)) in asks.iter().enumerate() {
        *out_asks.add(2 * i) = slot;
        *out_asks.add(2 * i + 1) = row;
    }
    asks.len()
}

/// `bake_core::list_goal::start`: what a scroll goes on to, as a number. `request` is a row, `LIST_GOAL_END` or
/// `LIST_GOAL_OFFSET`. The answer is a row, `LIST_GOAL_NONE`, `LIST_GOAL_END` or `LIST_GOAL_PINNED`.
#[unsafe(no_mangle)]
pub extern "C" fn bake_native_list_goal_start(request: i32, sticky: bool, target: f32, max_scroll: f32) -> i32 {
    list_goal::start(Request::from_number(request), sticky, target, max_scroll).number()
}

/// `bake_core::list_goal::after_rows`: the goal after rows came or went, or after their number changed. `edits` has
/// `[at, removed, added]` for each run, `numbers` in all.
/// # Safety
/// `edits` must be readable for `numbers` values, or `numbers` be 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_list_goal_after_rows(
    goal: i32,
    edits: *const u32,
    numbers: usize,
    count: u32,
    stays_at_start: bool,
) -> i32 {
    let numbers = if numbers == 0 { &[] } else { std::slice::from_raw_parts(edits, numbers) };
    let edits: Vec<RowEdit> =
        numbers.chunks_exact(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
    list_goal::after_rows(Goal::from_number(goal), &edits, count, stays_at_start).number()
}

/// `bake_core::list_goal::is_over`.
#[unsafe(no_mangle)]
pub extern "C" fn bake_native_list_goal_is_over(goal: i32, moving: bool, viewport: f32, measured: bool) -> bool {
    list_goal::is_over(Goal::from_number(goal), moving, viewport, measured)
}

/// `bake_core::list_goal::view_edge`.
#[unsafe(no_mangle)]
pub extern "C" fn bake_native_list_view_edge(pixel: f32) -> f32 {
    list_goal::view_edge(pixel)
}

/// Reads the optional `<bake-list>` command of `scrollToIndex` and `scrollToEnd`: a row, or `LIST_GOAL_END`.
/// # Safety
/// Use a live native document and its borrowed nodes or null, serialized without
/// reentry. Inputs must be readable and outputs writable for their declared lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_list_commands(
    list: *const Node,
    out_scroll_seq: *mut u32,
    out_scroll_goal: *mut i32,
    out_scroll_animated: *mut u8,
) {
    if !out_scroll_seq.is_null() {
        *out_scroll_seq = 0;
    }
    if !out_scroll_goal.is_null() {
        *out_scroll_goal = 0;
    }
    if !out_scroll_animated.is_null() {
        *out_scroll_animated = 0;
    }
    if list.is_null() || (*list).removed {
        return;
    }
    if let Some((seq, request, animated)) = bake_core::node::parse_list_scroll_index_attr(list) {
        if !out_scroll_seq.is_null() {
            *out_scroll_seq = seq;
        }
        if !out_scroll_goal.is_null() {
            *out_scroll_goal = request.number();
        }
        if !out_scroll_animated.is_null() {
            *out_scroll_animated = u8::from(animated);
        }
    }
}

/// Distinguish native chrome sharing the generic view kind in CHostVTable.
/// # Safety
/// Pass a live borrowed node from this document or null outside host callbacks.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_view_kind(node: *const Node) -> u32 {
    node.as_ref()
        .filter(|n| !n.removed)
        .map_or(0, Node::effective_view_kind)
}

/// Distinguish controls sharing a switch or custom host kind after the commit.
/// # Safety
/// Pass a live borrowed node from this document or null outside host callbacks.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_node_control_kind(node: *const Node) -> u8 {
    node.as_ref()
        .filter(|n| !n.removed)
        .and_then(|n| n.control.as_ref())
        .map_or(0, |control| control.kind as u8)
}
