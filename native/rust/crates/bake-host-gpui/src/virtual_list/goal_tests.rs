//! Rule 8 step by step: the `histories` of `docs/design/list-place/goals.json`, which every engine runs.
use super::*;
use bake_core::list_place::RowEdit;
use serde_json::Value;

const POOL: usize = 12;

fn number(value: &Value) -> f32 {
    value.as_f64().unwrap() as f32
}

/// Every row with a part on the screen gets `height`, until the list rests.
fn measure(list: &mut GpuiVirtualListState, height: f32, viewport: f32) {
    for _ in 0..20 {
        let before = (list.scroll_offset, list.window(viewport, 0));
        for row in before.1.0..before.1.1 {
            list.update_measured_size(row, height, viewport);
        }
        if (list.scroll_offset, list.window(viewport, 0)) == before {
            return;
        }
    }
    panic!("SETUP: the list does not come to rest");
}

fn rest_after(history: &Value) -> f32 {
    let mut cfg = GpuiListConfig {
        item_count: history["count"].as_u64().unwrap() as usize,
        item_height: number(&history["estimate"]),
        horizontal: false,
        dynamic_height: history["fixed"] != true,
        sticky_to_bottom: history["sticky"] == true,
        align_to_end: false,
        inverted: history["inverted"] == true,
    };
    let mut list = GpuiVirtualListState::new_with_config(cfg, POOL);
    list.set_pixel(1.0 / history["pixels"].as_f64().unwrap_or(1.0) as f32);
    let mut viewport = 0.0;
    let _ = list.sync_config_with_viewport(cfg, POOL, viewport);
    for step in history["steps"].as_array().unwrap() {
        if let Some(count) = step["count"].as_u64() {
            cfg.item_count = count as usize;
        }
        if let Some(edits) = step["edits"].as_array() {
            let edits: Vec<_> = edits.iter().map(|n| n.as_u64().unwrap() as u32).collect();
            let edits = edits.chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect();
            let keep = match (step["keep"][0].as_i64().unwrap(), step["keep"][1].as_i64().unwrap()) {
                (-1, _) => Keep::Offset,
                (-2, _) => Keep::Start,
                (old, new) => Keep::Row { old: old as u32, new: new as u32 },
            };
            list.apply_rows(&RowsCommand { seq: 1, edits, keep }, cfg, viewport);
        }
        viewport = step["view"].as_f64().map_or(viewport, |view| view as f32);
        let _ = list.sync_config_with_viewport(cfg, POOL, viewport);
        if let Some(row) = step["row"].as_u64() {
            list.scroll_to_index(row as usize, viewport);
        }
        if step["end"] == true {
            list.scroll_to_end(viewport);
        }
        if let Some(offset) = step["offset"].as_f64() {
            list.scroll_to(offset as f32, viewport);
        }
        if let Some(offset) = step["reader"].as_f64() {
            list.scroll_by(offset as f32 - list.scroll_offset, viewport);
        }
        if let Some(height) = step["measure"].as_f64() {
            measure(&mut list, height as f32, viewport);
        }
        for (row, height) in step["heights"].as_object().into_iter().flatten() {
            list.update_measured_size(row.parse().unwrap(), number(height), viewport);
        }
    }
    list.scroll_offset
}

#[test]
fn a_scroll_of_the_app_ends_where_the_histories_say() {
    let table: Value =
        serde_json::from_str(include_str!("../../../../../../docs/design/list-place/goals.json")).unwrap();
    let histories = table["histories"].as_array().unwrap();
    assert!(!histories.is_empty(), "SETUP: there are histories");
    let wrong: Vec<_> = histories
        .iter()
        .filter_map(|history| {
            let (got, want) = (rest_after(history), number(&history["expected"]));
            ((got - want).abs() > 0.01).then(|| format!("{}: {got}, not {want}", history["name"]))
        })
        .collect();
    assert!(wrong.is_empty(), "{} of {}: {wrong:#?}", wrong.len(), histories.len());
}
