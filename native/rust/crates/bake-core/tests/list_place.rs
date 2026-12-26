//! Which row of a `List` keeps its place when rows come or go. `docs/design/list-place/cases.json` has
//! what Chromium does, and `measure.mjs` beside it the pages.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::list_empty_rows::{changed_items, newest_items_seq};
use bake_core::list_place::{
    Keep, RowEdit, RowsCommand, list_rows_command, move_with_rows, newest_rows_seq, row_after_edits, row_that_stays,
    rows_change_between,
};
use bake_core::list_goal::Request;
use bake_core::node::{Node, parse_list_scroll_index_attr};
use bake_core::style_keys::{
    BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM, StyleKey, UNIT_POINT,
};
use bake_core::tags::Tag;
use serde_json::Value;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

struct Case {
    name: String,
    start: String,
    offset: f32,
    edits: Vec<u32>,
    rows: Vec<f32>,
    added: Vec<f32>,
    changed: Value,
    keep: (i32, i32),
    expected: f32,
}

/// The size of the viewport and the cases with edits. The others send no command.
fn table() -> (f32, Vec<Case>) {
    let read = |text: &str| -> Value { serde_json::from_str(text).unwrap() };
    let table = read(include_str!("../../../../../docs/design/list-place/cases.json"));
    // The same for rows that are 0 high.
    let zero = read(include_str!("../../../../../docs/design/list-place/zero.json"));
    assert_eq!(table["viewport"], zero["viewport"]);
    let number = |value: &Value| value.as_f64().unwrap() as f32;
    let numbers = |value: &Value| value.as_array().unwrap().iter().map(number).collect::<Vec<_>>();
    let case = |case: &Value| Case {
        name: case["name"].as_str().unwrap().into(),
        start: case["start"].as_str().unwrap().into(),
        offset: number(&case["offset"]),
        edits: numbers(&case["edits"]).iter().map(|&n| n as u32).collect(),
        rows: numbers(&case["rows"]),
        added: numbers(&case["added"]),
        changed: case["changed"].clone(),
        keep: (number(&case["keep"][0]) as i32, number(&case["keep"][1]) as i32),
        expected: number(&case["expected"]),
    };
    let cases = [&table, &zero].into_iter().flat_map(|table| table["cases"].as_array().unwrap()).map(case).filter(|case| !case.edits.is_empty());
    (number(&table["viewport"]), cases.collect())
}

/// The top of `row`: an inverted list has its first row at the bottom.
fn top(heights: &[f32], row: usize, inverted: bool) -> f32 {
    if inverted { heights[row + 1..].iter().sum() } else { heights[..row].iter().sum() }
}

/// A list of the rows in view, as a host reports it, with the edits of one commit.
unsafe fn show(doc: &mut MockDoc, case: &Case, viewport: f32, across: bool) -> *mut Node {
    let inverted = case.start == "inverted";
    let flags = BAKE_LIST_FLAG_DYNAMIC_HEIGHT
        | if inverted { BAKE_LIST_FLAG_INVERTED } else { 0 }
        | if case.start == "end" { BAKE_LIST_FLAG_STICKY_BOTTOM } else { 0 };
    let list = doc.create_node(Tag::List);
    doc.set_style(list, StyleKey::Width, viewport as f64, UNIT_POINT);
    doc.set_style(list, StyleKey::Height, viewport as f64, UNIT_POINT);
    doc.set_style(list, StyleKey::ListFlags, flags as f64, UNIT_POINT);
    doc.set_style(list, StyleKey::ListItemCount, case.rows.len() as f64, UNIT_POINT);
    if across {
        doc.set_style(list, StyleKey::ListHorizontal, 1.0, UNIT_POINT);
    }
    let along = |at: f32| if across { (at, 0.) } else { (0., at) };
    let slots: Vec<_> = (0..14).map(|_| doc.create_node(Tag::View)).collect();
    for &slot in &slots {
        doc.insert_node(list, slot, null_mut());
    }
    doc.insert_node(doc.root, list, null_mut());
    doc.commit(viewport, viewport);
    let (width, height) = along(case.rows.iter().sum());
    doc.set_list_content_size(list, width.max(viewport), height.max(viewport));
    // One row of overscan on each side, and the slots in no order. The others stay unbound.
    let near = |&row: &usize| {
        let at = top(&case.rows, row, inverted);
        at < case.offset + viewport + 30. && at + case.rows[row] > case.offset - 30.
    };
    let mut bound: Vec<_> = (0..case.rows.len()).filter(near).collect();
    bound.rotate_left(3);
    for (i, &slot) in slots.iter().enumerate() {
        let (x, y) = bound.get(i).map_or((0., 0.), |&row| along(top(&case.rows, row, inverted)));
        doc.set_list_slot_layout(slot, bound.get(i).map(|&row| row as u32), x, y);
    }
    let (x, y) = along(case.offset);
    doc.set_scroll_offset(list, x, y);
    let edits: Vec<_> = case.edits.iter().map(u32::to_string).collect();
    doc.set_attr(list, "data-bake-list-rows", Some(&format!("4:{}", edits.join(":"))));
    list
}

/// What a host does with the command, in the simplest way: every height is known.
fn offset_after(case: &Case, rows: &RowsCommand, viewport: f32) -> f32 {
    let inverted = case.start == "inverted";
    let mut next: Vec<Option<f32>> = Vec::new();
    for (row, height) in case.rows.iter().enumerate() {
        let Some(now) = row_after_edits(&rows.edits, row as u32) else { continue };
        next.resize(now as usize, None);
        next.push(Some(case.changed[row.to_string()].as_f64().map_or(*height, |new| new as f32)));
    }
    let count = case.rows.len() + case.added.len()
        - rows.edits.iter().map(|edit| edit.removed as usize).sum::<usize>();
    next.resize(count, None);
    let mut added = case.added.iter();
    let next: Vec<f32> = next.iter().map(|height| height.unwrap_or_else(|| *added.next().unwrap())).collect();
    let max = (next.iter().sum::<f32>() - viewport).max(0.);
    match rows.keep.as_pair() {
        (-2, _) if case.start == "top" => 0.,
        (-2, _) => max,
        (-1, _) => case.offset.min(max),
        (old, new) => {
            let place = top(&case.rows, old as usize, inverted) - case.offset;
            (top(&next, new as usize, inverted) - place).clamp(0., max)
        }
    }
}

#[test]
fn the_list_keeps_the_row_that_chromium_keeps() {
    let (viewport, cases) = table();
    for across in [false, true] {
        for case in &cases {
            unsafe {
                let mut doc = mock_doc();
                let list = show(&mut doc, case, viewport, across);
                let name = format!("{}: {}, across: {across}", case.start, case.name);
                let rows = list_rows_command(list, 3).expect(&name);
                assert_eq!((rows.seq, rows.keep.as_pair()), (4, case.keep), "{name}");
                assert_eq!(offset_after(case, &rows, viewport), case.expected, "{name}");
                assert_eq!(list_rows_command(list, 4), None, "{name}: once");
            }
        }
    }
}

#[test]
fn a_wrong_row_fails_the_table() {
    let (viewport, cases) = table();
    let wrong = |case: &&Case| unsafe {
        let mut doc = mock_doc();
        let list = show(&mut doc, case, viewport, false);
        let mut rows = list_rows_command(list, 0).unwrap();
        rows.keep = Keep::Offset;
        offset_after(case, &rows, viewport) != case.expected
    };
    let failing = cases.iter().filter(wrong).count();
    assert!(failing >= 20, "{failing} cases notice a list that only keeps its offset");
}

#[test]
fn two_changes_before_the_host_looks_keep_the_same_row() {
    let (viewport, cases) = table();
    let case = &cases[0];
    unsafe {
        let mut doc = mock_doc();
        let list = show(&mut doc, case, viewport, false);
        doc.set_attr(list, "data-bake-list-rows", Some("4:0:3:3;5:0:0:2;6:0:0:2"));
        let rows = list_rows_command(list, 4).unwrap();
        // Chromium ends at 425 with "two loads in one task": 225 and four rows of 50.
        assert_eq!((rows.seq, rows.keep.as_pair()), (6, (4, 8)));
        assert_eq!(rows.edits.iter().map(|edit| (edit.at, edit.removed, edit.added)).collect::<Vec<_>>(), [(0, 0, 4)]);
    }
}

#[test]
fn the_index_of_a_scroll_counts_in_the_rows_that_javascript_had() {
    let (viewport, cases) = table();
    unsafe {
        let mut doc = mock_doc();
        let list = show(&mut doc, &cases[0], viewport, false);
        doc.set_attr(list, "data-bake-list-rows", Some("4:0:3:3;5:0:0:2;6:1:1:0:30:0:2"));
        let mut index = |command: &str| {
            doc.set_attr(list, "data-bake-scroll-index", Some(command));
            parse_list_scroll_index_attr(list).unwrap()
        };
        assert_eq!(index("1:20:1:6"), (1, Request::Row(20), true), "nothing came after it");
        assert_eq!(index("2:20:0:5"), (2, Request::Row(19), false));
        assert_eq!(index("3:20:1:4"), (3, Request::Row(21), true), "two changes came after it");
        assert_eq!(index("4:1:1:5"), (4, Request::Row(1), true), "the row went, and another is in its place");
        assert_eq!(index("5:20:1:2"), (5, Request::Row(20), true), "a change is missing");
        assert_eq!(index("7:end:1:6"), (7, Request::End, true));
        assert_eq!(index("6:20:1"), (6, Request::Row(20), true), "it does not say which rows");
    }
}

/// `docs/design/list-place/hold.json`. Rows 10 to 13 are on the screen.
#[test]
fn rows_between_the_upper_row_and_the_kept_one_end_the_hold() {
    let table: Value = serde_json::from_str(include_str!("../../../../../docs/design/list-place/hold.json")).unwrap();
    let upper = table["upper"].as_u64().unwrap() as u32;
    for case in table["cases"].as_array().unwrap() {
        let numbers =
            |name: &str| case[name].as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as u32).collect::<Vec<_>>();
        let edits: Vec<_> =
            numbers("edits").chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
        let (old, new) = (numbers("keep")[0], numbers("keep")[1]);
        assert_eq!(row_that_stays(&edits, upper..=upper + 3, true), Keep::Row { old, new }, "{}", case["name"]);
        assert_eq!(!rows_change_between(&edits, upper, old), case["holds"] == true, "{}", case["name"]);
    }
}

/// 40 rows of 50 in a viewport of 200. `stickyToBottom` goes off in the commit that adds a row between visible ones.
/// The rows are measured by the new flags too, so another row would let the list jump by the new one.
#[test]
fn the_flags_of_the_same_commit_choose_the_row() {
    let commit = |offset: f32, at: u32, flags: u32| unsafe {
        let case = Case {
            name: String::new(),
            start: "end".into(),
            offset,
            edits: vec![at, 0, 1],
            rows: vec![50.; 40],
            added: vec![50.],
            changed: Value::Null,
            keep: (0, 0),
            expected: 0.,
        };
        let mut doc = mock_doc();
        let list = show(&mut doc, &case, 200., false);
        doc.set_style(list, StyleKey::ListFlags, f64::from(flags), UNIT_POINT);
        doc.set_style(list, StyleKey::ListItemCount, 41., UNIT_POINT);
        doc.commit(200., 200.);
        list_rows_command(list, 3).unwrap().keep.as_pair()
    };
    let (plain, sticky) = (BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_DYNAMIC_HEIGHT | BAKE_LIST_FLAG_STICKY_BOTTOM);
    assert_eq!(commit(800., 18, sticky), (19, 20), "scrolled up, stays sticky: the lowest visible row");
    assert_eq!(commit(800., 18, plain), (16, 16), "scrolled up, goes off: the highest one");
    assert_eq!(commit(1800., 39, sticky), Keep::Start.as_pair(), "at the end, stays sticky: it follows");
    assert_eq!(commit(1800., 39, plain), (36, 36), "at the end, goes off");
}

#[test]
fn a_view_that_is_made_again_starts_at_the_newest_change() {
    let (viewport, cases) = table();
    unsafe {
        let mut doc = mock_doc();
        let list = show(&mut doc, &cases[0], viewport, false);
        assert_eq!(newest_rows_seq(list), 4);
        assert_eq!(list_rows_command(list, newest_rows_seq(list)), None);
        doc.set_attr(list, "data-bake-list-rows", None);
        assert_eq!(newest_rows_seq(list), 0);
    }
}

#[test]
fn a_list_hears_once_which_rows_got_another_item() {
    unsafe {
        let mut doc = mock_doc();
        let list = doc.create_node(Tag::List);
        assert_eq!((newest_items_seq(list), changed_items(list, 0).count()), (0, 0));
        doc.set_attr(list, "data-bake-list-changed", Some("3:1:2:40:1"));
        assert_eq!(newest_items_seq(list), 3);
        assert_eq!(changed_items(list, 2).collect::<Vec<_>>(), [1..3, 40..41]);
        assert_eq!(changed_items(list, 3).count(), 0, "once");
        assert_eq!(changed_items(list, 1).collect::<Vec<_>>(), [0..u32::MAX], "change 2 is missing");
    }
}

/// New rows and new slots come in one commit. The host has not bound such a slot, so it showed no old row, wherever
/// its number would put it.
#[test]
fn a_slot_that_the_host_never_bound_is_no_row_that_stays() {
    let (viewport, cases) = table();
    for case in &cases {
        unsafe {
            let mut doc = mock_doc();
            let list = show(&mut doc, case, viewport, false);
            let before = list_rows_command(list, 3).unwrap().keep;
            for _ in 0..case.rows.len() + 5 {
                let slot = doc.create_node(Tag::View);
                doc.insert_node(list, slot, null_mut());
            }
            // By their numbers the new slots are at rows in view, and at rows that the list never had.
            for estimate in [1.0, 10.0, 30.0, 50.0] {
                doc.set_style(list, StyleKey::ListItemHeight, estimate, UNIT_POINT);
                let keep = list_rows_command(list, 3).unwrap().keep;
                assert_eq!(keep, before, "{}, an estimate of {estimate}", case.name);
            }
        }
    }
}

#[test]
fn a_change_that_is_missing_makes_every_row_new_and_keeps_the_offset() {
    let (viewport, cases) = table();
    unsafe {
        let mut doc = mock_doc();
        let list = show(&mut doc, &cases[0], viewport, false);
        let rows = cases[0].rows.len() as u32;
        doc.set_attr(list, "data-bake-list-rows", Some("6:0:0:2;7:0:0:2"));
        assert_eq!(list_rows_command(list, 5).unwrap().keep.as_pair(), (4, 8), "SETUP: nothing is missing");
        let command = list_rows_command(list, 4).unwrap();
        assert_eq!((command.seq, command.keep), (7, Keep::Offset));
        assert!((0..rows).all(|row| row_after_edits(&command.edits, row).is_none()));
        doc.set_scroll_offset(list, 0., 0.);
        assert_eq!(list_rows_command(list, 4).unwrap().keep, Keep::Start);
    }
}

/// The host's part of `docs/design/list-place/cost.js`: it takes the text of a search that hides every second
/// row, picks the row to keep, and moves the measured heights. The reader is at the end.
/// `cargo test --release -p bake-core --test list_place what_a_search_costs -- --ignored --nocapture`
#[test]
#[ignore = "prints times"]
fn what_a_search_costs() {
    for count in [1_000u32, 10_000] {
        unsafe {
            let mut doc = mock_doc();
            let list = doc.create_node(Tag::List);
            doc.set_style(list, StyleKey::Width, 300., UNIT_POINT);
            doc.set_style(list, StyleKey::Height, 200., UNIT_POINT);
            doc.set_style(list, StyleKey::ListItemCount, count as f64, UNIT_POINT);
            let slots: Vec<_> = (0..14).map(|_| doc.create_node(Tag::View)).collect();
            for &slot in &slots {
                doc.insert_node(list, slot, null_mut());
            }
            doc.insert_node(doc.root, list, null_mut());
            doc.commit(300., 200.);
            for (row, &slot) in (count - 14..count).zip(&slots) {
                doc.set_list_slot_layout(slot, Some(row), 0., row as f32 * 50.);
            }
            doc.set_scroll_offset(list, 0., count as f32 * 50. - 200.);
            let edits: Vec<_> = (0..count / 2).map(|i| format!("{}:1:0", i * 2 + 1)).collect();
            let text = format!("1:{}", edits.join(":"));
            let (heights, measured) = (vec![1f32; count as usize], vec![true; count as usize]);
            let mut times: Vec<f64> = (0..21)
                .map(|_| {
                    let start = std::time::Instant::now();
                    doc.set_attr(list, "data-bake-list-rows", Some(&text));
                    let rows = list_rows_command(list, 0).unwrap();
                    let kept = (
                        move_with_rows(&heights, &rows.edits, 0., count as usize / 2),
                        move_with_rows(&measured, &rows.edits, false, count as usize / 2),
                    );
                    std::hint::black_box(&kept);
                    assert_eq!(rows.edits.len() as u32, count / 2);
                    start.elapsed().as_secs_f64() * 1000.
                })
                .skip(1)
                .collect();
            times.sort_by(f64::total_cmp);
            let mean = times.iter().sum::<f64>() / times.len() as f64;
            println!("{count} rows: {mean:.3} ms, slowest {:.3}, {} characters", times[19], text.len());
        }
    }
}
