//! A list with padding and a border against `docs/design/list-place/padding.json`, which has what Chromium does.
use super::*;
use serde_json::Value;

const POOL: usize = 14;
/// The width that percent of a padding count from (CSS Box 4 §4).
const PARENT: f32 = 400.0;
/// The two with a sticky row test the sticky row, not the list. The host lays a row of rows out from left to right alone.
const LEFT_OUT: [&str; 3] =
    ["a sticky row", "a sticky row in the middle", "a row of rows, right to left, padding at the inline start"];
/// `stickyToBottom` that is not at its end is `flex-direction: column-reverse` in Chromium, which counts from the end.
/// Ours keeps the offset as every other list does.
const OURS: (&str, &str) = (
    "not at its end, more padding below",
    r#"{"offset":200,"content":590,"viewport":146,"fromEnd":244,"rows":[[42,-188,136,50],[42,262,136,50]]}"#,
);

fn number(value: &Value) -> f32 {
    value.as_f64().unwrap() as f32
}

fn padding(value: &Value, rtl: bool) -> [f32; 4] {
    if value == "inline-start" {
        return if rtl { [0.0, 40.0, 0.0, 0.0] } else { [0.0, 0.0, 0.0, 40.0] };
    }
    std::array::from_fn(|side| match value[side].as_str() {
        Some(percent) => percent.trim_end_matches('%').parse::<f32>().unwrap() / 100.0 * PARENT,
        None => number(&value[side]),
    })
}

/// The box, from its padding box. It is higher than usual when its own padding needs that.
fn box_of(case: &Value, at: &Value) -> (f32, f32) {
    let height = number(&at["viewport"]) + 2.0 * number(&case["border"]);
    (200.0, if case["across"] == true { 150.0 } else { height })
}

struct Page {
    list: GpuiVirtualListState,
    cfg: GpuiListConfig,
    size: (f32, f32),
}

impl Page {
    /// Every row has its height already.
    fn new(case: &Value) -> Self {
        let border = [number(&case["border"]); 4];
        let edges = ListEdges { padding: padding(&case["padding"], case["rtl"] == true), border };
        let cfg = GpuiListConfig {
            item_count: case["count"].as_u64().unwrap() as usize,
            item_height: 50.0,
            horizontal: case["across"] == true,
            dynamic_height: true,
            sticky_to_bottom: case["start"] == "end",
            align_to_end: case["alignToEnd"] == true,
            inverted: case["start"] == "inverted",
            edges,
        };
        let list = GpuiVirtualListState::new_with_config(cfg, POOL);
        let mut page = Self { list, cfg, size: box_of(case, &case["at"]) };
        page.sync();
        for row in 0..cfg.item_count {
            page.list.update_measured_size(row, 50.0, page.viewport());
        }
        page
    }

    fn viewport(&self) -> f32 {
        self.cfg.viewport_len(self.size.0, self.size.1)
    }

    fn sync(&mut self) {
        let viewport = self.viewport();
        let _ = self.list.sync_config_with_viewport(self.cfg, POOL, viewport);
    }

    fn step(&mut self, case: &Value, step: &Value) {
        let viewport = self.viewport();
        if let Some(row) = step["row"].as_u64() {
            self.list.scroll_to_index(row as usize, viewport);
        }
        if let Some(offset) = step["to"].as_f64() {
            self.list.scroll_to(offset as f32, viewport);
        }
        if step["to"] == "end" {
            self.list.scroll_to_end(viewport);
        }
        for (row, height) in step["heights"].as_object().into_iter().flatten() {
            self.list.update_measured_size(row.parse().unwrap(), number(height), viewport);
        }
        if step["padding"].is_array() {
            self.cfg.edges.padding = padding(&step["padding"], false);
            self.size = box_of(case, &step["at"]);
            self.sync();
        }
        if let Some(rows) = step["add"].as_u64() {
            self.cfg.item_count += rows as usize;
            self.sync();
        }
    }

    /// As the table writes it: offset, content, viewport and what is left to scroll, then the rows.
    fn at(&self, show: &Value) -> Vec<f32> {
        let (viewport, list) = (self.viewport(), &self.list);
        let extent = list.content_extent(self.size.0, self.size.1);
        let [top, right, bottom, left] = list.edges().padding;
        let content = if list.horizontal { extent.0 } else { extent.1 };
        let mut at = vec![list.scroll_offset, content, viewport, list.max_scroll(viewport) - list.scroll_offset];
        for row in show.as_array().unwrap() {
            let row = row.as_u64().unwrap() as usize;
            let start = list.row_content_offset(row, viewport) - list.scroll_offset;
            let (x, y) = list.edges().place(start, list.horizontal);
            let size = if list.horizontal {
                [list.row_height(row), extent.1 - top - bottom]
            } else {
                [extent.0 - left - right, list.row_height(row)]
            };
            at.extend([x, y, size[0], size[1]]);
        }
        at
    }
}

fn expected(at: &Value) -> Vec<f32> {
    let numbers = ["offset", "content", "viewport", "fromEnd"].map(|name| number(&at[name]));
    let rows = at["rows"].as_array().unwrap().iter().flat_map(|row| row.as_array().unwrap()).map(number);
    numbers.into_iter().chain(rows).collect()
}

fn wrong_steps(case: &Value) -> Vec<String> {
    let mut page = Page::new(case);
    let mut wrong = Vec::new();
    let mut check = |page: &Page, step: &str, at: &Value| {
        let (got, want) = (page.at(&case["show"]), expected(at));
        if got.len() != want.len() || got.iter().zip(&want).any(|(got, want)| (got - want).abs() > 0.01) {
            wrong.push(format!("{} {step}: {got:?}, not {want:?}", case["name"]));
        }
    };
    check(&page, "at first", &case["at"]);
    let ours: Value = serde_json::from_str(OURS.1).unwrap();
    for step in case["steps"].as_array().unwrap() {
        page.step(case, step);
        let differs = case["name"] == OURS.0 && step["padding"].is_array();
        check(&page, &step.to_string(), if differs { &ours } else { &step["at"] });
    }
    wrong
}

#[test]
fn a_list_with_padding_is_where_chromium_puts_it() {
    let table: Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/padding.json")).unwrap();
    let all = table["cases"].as_array().unwrap();
    let cases: Vec<_> = all.iter().filter(|case| !LEFT_OUT.iter().any(|name| case["name"] == *name)).collect();
    assert_eq!((all.len(), cases.len()), (34, 31), "SETUP: the names in LEFT_OUT are those of the table");
    let wrong: Vec<_> = cases.iter().map(|case| wrong_steps(case)).filter(|wrong| !wrong.is_empty()).collect();
    assert!(wrong.is_empty(), "{} of {}: {wrong:#?}", wrong.len(), cases.len());
}

/// Two rows come at the end and the 100 px of padding below them go, in one commit. The list can scroll by 450 before and
/// after it, so 420 stays, and no row above row 8 comes in. With `names_rows` JavaScript said which rows came.
fn padding_makes_place_for_rows(dynamic_height: bool, names_rows: bool) -> (f32, Vec<usize>) {
    let below = |bottom| ListEdges { padding: [0.0, 0.0, bottom, 0.0], border: [0.0; 4] };
    let cfg =
        GpuiListConfig { item_count: 10, item_height: 50.0, dynamic_height, edges: below(100.0), ..Default::default() };
    let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
    list.overscan = 0;
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    if dynamic_height {
        for row in 0..10 {
            list.update_measured_size(row, 50.0, 150.0);
        }
    }
    list.scroll_to(420.0, 150.0);
    assert_eq!((list.scroll_offset, list.max_scroll(150.0)), (420.0, 450.0), "SETUP");

    let next = GpuiListConfig { item_count: 12, edges: below(0.0), ..cfg };
    let mut events = Vec::new();
    if names_rows {
        let edits = vec![bake_core::list_place::RowEdit { at: 10, removed: 0, added: 2 }];
        let rows = RowsCommand { seq: 1, edits, keep: Keep::Row { old: 8, new: 8 } };
        events.extend(list.apply_rows(&rows, next, 150.0));
    }
    events.extend(list.sync_config_with_viewport(next, POOL, 150.0));
    let bound = events.iter().filter_map(|event| match event {
        SlotEvent::Bind { row_pos, .. } => Some(*row_pos),
        SlotEvent::Unbind { .. } => None,
    });
    (list.scroll_offset, bound.filter(|row| *row < 8).collect())
}

#[test]
fn rows_that_come_as_the_padding_goes_leave_the_offset_alone() {
    for dynamic_height in [false, true] {
        for names_rows in [false, true] {
            let got = padding_makes_place_for_rows(dynamic_height, names_rows);
            assert_eq!(got, (420.0, vec![]), "dynamic_height {dynamic_height}, names_rows {names_rows}");
        }
    }
}

/// The list follows its end, also when a row goes and more padding than its height comes in one commit.
#[test]
fn a_list_at_its_end_follows_it_when_a_row_makes_place_for_padding() {
    let cfg = GpuiListConfig { item_count: 10, item_height: 50.0, sticky_to_bottom: true, ..Default::default() };
    let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    assert_eq!(list.scroll_offset, 350.0, "SETUP: at the end");
    let edges = ListEdges { padding: [0.0, 0.0, 100.0, 0.0], border: [0.0; 4] };
    let _ = list.sync_config_with_viewport(GpuiListConfig { item_count: 9, edges, ..cfg }, POOL, 150.0);
    assert_eq!(list.scroll_offset, 400.0);
}

/// The rows that get a slot are those in view: padding in view shows no row, and moves the others down.
#[test]
fn the_window_begins_after_the_padding() {
    let edges = ListEdges { padding: [120.0, 0.0, 0.0, 0.0], border: [0.0; 4] };
    let cfg = GpuiListConfig { item_count: 100, item_height: 50.0, edges, ..Default::default() };
    let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    assert_eq!(list.window(150.0, 0), (0, 1));
    list.scroll_to(1120.0, 150.0);
    assert_eq!(list.window(150.0, 0).0, 20);
}

/// Heights, padding, box and rows come one after the other, and only all of them say where the content ends. Any mix of
/// them leaves the list where the state after it alone puts it, and the next box limits it again.
#[test]
fn any_mix_of_one_commit_limits_the_offset_once() {
    let mut state = 7u32;
    let mut pick = |from: &[f32]| {
        state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        from[(state >> 16) as usize % from.len()]
    };
    let (mut wrong, mut between) = (Vec::new(), 0);
    for _ in 0..4000 {
        let sticky = pick(&[0.0, 0.0, 1.0]) > 0.0;
        let mut heights = vec![50.0f32; pick(&[8.0, 10.0, 12.0, 30.0]) as usize];
        let edges = |above, below| ListEdges { padding: [above, 0.0, below, 0.0], border: [0.0; 4] };
        let end_of = |heights: &[f32], above: f32, below: f32, port: f32| {
            (heights.iter().sum::<f32>() + above + below - port).max(0.0)
        };
        let (above, below, port) = (pick(&[0.0, 20.0]), pick(&[0.0, 100.0, 300.0]), pick(&[80.0, 150.0, 300.0]));
        let mut cfg = GpuiListConfig {
            item_count: heights.len(),
            item_height: 50.0,
            dynamic_height: true,
            sticky_to_bottom: sticky,
            edges: edges(above, below),
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 40);
        let _ = list.sync_config_with_viewport(cfg, 40, port);
        (0..heights.len()).for_each(|row| _ = list.update_measured_size(row, 50.0, port));
        let end = end_of(&heights, above, below, port);
        let at_end = sticky && pick(&[0.0, 1.0]) > 0.0;
        // Within 24 px of its end such a list is at its end.
        let place = (end * pick(&[0.0, 0.3, 0.8, 0.95, 1.0])).floor();
        let from = match sticky {
            true if at_end || end < 30.0 => end,
            true => place.min(end - 30.0),
            false => place,
        };
        list.scroll_by(from - list.scroll_offset, port);
        let follows = sticky && from == end;

        let (next_above, next_below) = (pick(&[above, 0.0, 20.0, 100.0]), pick(&[below, 0.0, 100.0]));
        let next_port = pick(&[port, 80.0, 150.0, 300.0]);
        cfg.edges = edges(next_above, next_below);
        let end_between = end_of(&heights, next_above, next_below, next_port);
        list.begin_commit(cfg.edges, next_port);
        let mut want = from;
        match pick(&[0.0, 1.0, 2.0, 3.0]) as usize {
            // A row below the upper edge of the box, which moves nothing.
            0 if !sticky || follows => {
                let row = ((from / 50.0).ceil() as usize).min(heights.len() - 1);
                if next_above + row as f32 * 50.0 >= from {
                    heights[row] = pick(&[10.0, 60.0, 160.0]);
                    list.update_measured_size(row, heights[row], next_port);
                }
            }
            1 => {
                let added = pick(&[1.0, 2.0, 9.0]) as usize;
                let edits = vec![bake_core::list_place::RowEdit { at: 0, removed: 0, added: added as u32 }];
                let _ = heights.splice(0..0, vec![50.0; added]);
                cfg.item_count = heights.len();
                let rows = RowsCommand { seq: 1, edits, keep: Keep::Row { old: 3, new: 3 + added as u32 } };
                let _ = list.apply_rows(&rows, cfg, next_port);
                want += 50.0 * added as f32;
            }
            // JavaScript named no rows: only their number is another one.
            2 => heights.resize(pick(&[7.0, 10.0, 12.0, 31.0]) as usize, 50.0),
            _ => {}
        }
        cfg.item_count = heights.len();
        let _ = list.sync_config_with_viewport(cfg, 40, next_port);
        let next_end = end_of(&heights, next_above, next_below, next_port);
        let want = if follows { next_end } else { want.min(next_end) };
        between += usize::from(want > end_between);
        let mut got = [list.scroll_offset, list.max_scroll(next_port), 0.0];
        let _ = list.sync_config_with_viewport(cfg, 40, 400.0);
        got[2] = list.scroll_offset;
        let last = end_of(&heights, next_above, next_below, 400.0);
        let want = [want, next_end, if follows { last } else { want.min(last) }];
        if got.iter().zip(want).any(|(got, want)| (got - want).abs() > 0.01) {
            wrong.push(format!("{port} to {next_port}, from {from}: {got:?}, not {want:?}"));
        }
    }
    assert!(between > 100, "SETUP: {between}");
    assert!(wrong.is_empty(), "{} of 4000: {:#?}", wrong.len(), &wrong[..wrong.len().min(5)]);
}

/// `commits.json`: every part of a commit alone and in pairs. No part limits the list or takes it to its end before the last one.
#[test]
fn every_commit_of_the_table_ends_where_it_says() {
    let table: Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/commits.json")).unwrap();
    let cases = table["cases"].as_array().unwrap();
    assert_eq!(cases.len(), 149, "SETUP");
    let mut wrong = Vec::new();
    for case in cases {
        let set = &case["set"];
        let part = |name: &str, before: f32| set[name].as_f64().map_or(before, |value| value as f32);
        let at_end = case["atEnd"] == true;
        let edges = |below| ListEdges { padding: [0.0, 0.0, below, 0.0], border: [0.0; 4] };
        let mut cfg = GpuiListConfig {
            item_count: 10,
            item_height: 50.0,
            dynamic_height: !set["measured"].is_null(),
            sticky_to_bottom: at_end,
            edges: edges(60.0),
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 40);
        let _ = list.sync_config_with_viewport(cfg, 40, 150.0);
        (0..10).for_each(|row| _ = list.update_measured_size(row, 50.0, 150.0));
        if !at_end {
            let _ = list.scroll_to(400.0, 150.0);
        }
        let from = list.scroll_offset;

        let port = part("box", 150.0);
        cfg.edges = edges(part("below", 60.0));
        list.begin_commit(cfg.edges, port);
        if cfg.dynamic_height {
            list.update_measured_size(8, part("measured", 50.0), port);
        }
        let between = list.scroll_offset;
        cfg.item_count = part("count", 10.0) as usize;
        cfg.item_height = part("row", 50.0);
        cfg.sticky_to_bottom = at_end || set["follows"] == true;
        if !set["to"].is_null() {
            list.wish(Request::Offset, part("to", 0.0));
        }
        let _ = list.sync_config_with_viewport(cfg, 40, port);
        let got = [from, between, list.max_scroll(port), list.scroll_offset];
        let from = if at_end { 410.0 } else { 400.0 };
        // A row above the lower edge moves a list that holds that edge.
        let pushed = from + if at_end { part("measured", 50.0) - 50.0 } else { 0.0 };
        let want = [from, pushed, number(&case["end"]), number(&case["offset"])];
        if got != want {
            wrong.push(format!("{}: {got:?}, not {want:?}", case["name"]));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
}

/// The rows of these lists have been measured, and the app says another height or takes one of them away.
#[test]
fn measured_rows_count_with_their_own_heights() {
    let table: Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/commits.json")).unwrap();
    for case in table["heights"].as_array().unwrap() {
        let set = &case["set"];
        let mut cfg = GpuiListConfig {
            item_count: 10,
            item_height: number(&case["estimate"]),
            dynamic_height: true,
            ..Default::default()
        };
        let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
        let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
        for (row, height) in case["heights"].as_array().unwrap().iter().enumerate() {
            list.update_measured_size(row, number(height), 150.0);
        }
        list.scroll_to(number(&case["at"]), 150.0);
        assert_eq!(list.scroll_offset, number(&case["at"]), "SETUP: {}", case["name"]);
        cfg.item_count = set["count"].as_u64().unwrap_or(10) as usize;
        cfg.item_height = set["row"].as_f64().map_or(cfg.item_height, |height| height as f32);
        cfg.edges.padding[2] = set["below"].as_f64().unwrap_or(0.0) as f32;
        list.begin_commit(cfg.edges, 150.0);
        if !set["to"].is_null() {
            list.wish(Request::Offset, number(&set["to"]));
        }
        let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
        let want = (number(&case["end"]), number(&case["offset"]));
        assert_eq!((list.max_scroll(150.0), list.scroll_offset), want, "{}", case["name"]);
    }
}

/// The app scrolls in a commit. The list goes there from where it was, without a stop at the place that the other parts
/// alone leave it: a row that shows only there gets no slot. The last wish wins, also a row or the end.
#[test]
fn a_scroll_in_a_commit_binds_only_the_rows_where_it_ends() {
    let edges = |below| ListEdges { padding: [0.0, 0.0, below, 0.0], border: [0.0; 4] };
    let cfg = GpuiListConfig { item_count: 40, item_height: 50.0, edges: edges(60.0), ..Default::default() };
    for (wishes, offset) in [
        (vec![(Request::Offset, 100.0)], 100.0),
        (vec![(Request::End, 0.0), (Request::Row(3), 0.0)], 150.0),
        (vec![(Request::Row(3), 0.0), (Request::Offset, 9999.0)], 1350.0),
        (vec![(Request::Offset, 100.0), (Request::End, 0.0)], 1350.0),
    ] {
        let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
        list.overscan = 0;
        let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
        list.scroll_to(1000.0, 150.0);
        let next = GpuiListConfig { item_count: 30, edges: edges(0.0), ..cfg };
        list.begin_commit(next.edges, 150.0);
        for &(request, to) in &wishes {
            list.wish(request, to);
        }
        let events = list.sync_config_with_viewport(next, POOL, 150.0);
        let first = (offset / 50.0) as usize;
        let elsewhere = |event: &&SlotEvent| matches!(event, SlotEvent::Bind { row_pos, .. } if !(first..first + 4).contains(row_pos));
        assert_eq!(list.scroll_offset, offset, "{wishes:?}");
        assert_eq!(events.iter().filter(elsewhere).count(), 0, "{wishes:?}: {events:?}");
    }
}

/// Within 24 px of its end a list follows it, and only a new end or a new box takes it there. A commit without them, as one
/// that moves the list on its page, leaves the reader where they are.
#[test]
fn a_commit_without_a_new_end_leaves_a_list_near_its_end_alone() {
    let mut cfg = GpuiListConfig {
        item_count: 10,
        item_height: 50.0,
        dynamic_height: true,
        sticky_to_bottom: true,
        ..Default::default()
    };
    let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    (0..10).for_each(|row| _ = list.update_measured_size(row, 50.0, 150.0));
    list.scroll_by(-10.0, 150.0);
    assert_eq!((list.scroll_offset, list.is_pinned_to_bottom), (340.0, true), "SETUP");
    list.begin_commit(cfg.edges, 150.0);
    list.update_measured_size(8, 50.0, 150.0);
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    assert_eq!(list.scroll_offset, 340.0);
    cfg.edges.padding[2] = 20.0;
    let _ = list.sync_config_with_viewport(cfg, POOL, 150.0);
    assert_eq!(list.scroll_offset, 370.0);
}

/// Also a commit that brings nothing, or no rows, is over: a higher box limits the offset at once after it.
#[test]
fn a_commit_is_over_whatever_it_brought() {
    for rows in [10, 0] {
        let mut cfg = GpuiListConfig { item_count: 10, item_height: 50.0, ..Default::default() };
        let mut list = GpuiVirtualListState::new_with_config(cfg, 40);
        let _ = list.sync_config_with_viewport(cfg, 40, 150.0);
        let _ = list.scroll_to(350.0, 150.0);
        cfg.item_count = rows;
        list.begin_commit(cfg.edges, 150.0);
        let _ = list.sync_config_with_viewport(cfg, 40, 150.0);
        assert!(list.commit.is_none(), "{rows} rows");
        cfg.item_count = 10;
        let _ = list.sync_config_with_viewport(cfg, 40, 200.0);
        assert_eq!(list.scroll_offset, if rows == 0 { 0.0 } else { 300.0 }, "{rows} rows");
    }
}
