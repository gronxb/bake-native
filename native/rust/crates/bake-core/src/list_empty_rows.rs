//! Which rows of a `<List>` that are 0 high get a slot, for all native hosts. Without a limit a closed
//! section of 3000 rows would need 3000 slots, because all of them fit on the screen. The browser has the
//! same rule in `@bake-native/core` (`list-empty-rows.js`); `docs/design/list-place/empty-rows.json` holds both.
//!
//! A row without a slot cannot say that it grew. So a host marks it as not measured when something tells that
//! it may have changed. The height stays 0 until the row has a slot and is measured again.

use crate::node::Node;
use std::ops::Range;

/// A host binds this slot, which does not exist, to row 0 when a list has an empty row without a slot, and to row 1
/// when the list has no empty row any more. In between
/// JavaScript says in `data-bake-list-changed` which rows get another item (`LIST_ASKS_FOR_ITEMS` there).
pub const LIST_ASKS_FOR_ITEMS: u32 = 0xffff;

/// Empty rows `from..to` that follow each other.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EmptyRun {
    pub from: u32,
    pub to: u32,
    /// How far the run is from the viewport, 0 inside it.
    pub distance: f32,
    /// The last row is the one nearest to the viewport.
    pub from_end: bool,
}

/// Where a list is, in its content from the top.
#[derive(Clone, Copy, Debug)]
pub struct ListPlace {
    pub offset: f32,
    pub viewport: f32,
    pub max_scroll: f32,
    pub inverted: bool,
}

impl ListPlace {
    /// The empty rows `from..to`, which are all at `top`.
    pub fn run(&self, from: u32, to: u32, top: f32) -> EmptyRun {
        let end = self.offset + self.viewport;
        EmptyRun {
            from,
            to,
            distance: (self.offset - top).max(top - end).max(0.0),
            // Between the viewport and the start of the list the last row of a run is the nearest one.
            from_end: if self.inverted {
                self.max_scroll - self.offset > 0.5 && top >= end - 0.5
            } else {
                self.offset > 0.0 && top <= self.offset + 0.5
            },
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Chosen {
    /// The rows that get a slot, the most important one first.
    pub rows: Vec<u32>,
    /// A marked row is not among them: look again after the next measurement.
    pub waits: bool,
}

/// Each run has one row, also above `limit`: without it nothing tells when the run grows. It is the nearest
/// marked one, or else the nearest one. Then come the marked rows, then the others, up to `limit`.
pub fn choose_empty_rows(runs: &mut [EmptyRun], marked: impl Fn(u32) -> bool, limit: usize) -> Chosen {
    runs.sort_by(|a, b| a.distance.total_cmp(&b.distance));
    let (mut rows, mut again, mut known) = (Vec::new(), Vec::new(), Vec::new());
    for run in runs.iter().filter(|run| run.from < run.to) {
        let mut speaker = None;
        for n in 0..run.to - run.from {
            let row = if run.from_end { run.to - 1 - n } else { run.from + n };
            if !marked(row) {
                if known.len() < limit {
                    known.push(row);
                }
                continue;
            }
            speaker.get_or_insert(row);
            // One more than fits, to know that a marked row waits.
            if again.len() > limit + rows.len() {
                break;
            }
            again.push(row);
        }
        rows.push(speaker.unwrap_or(if run.from_end { run.to - 1 } else { run.from }));
    }
    for row in again.iter().chain(&known) {
        if rows.len() >= limit {
            break;
        }
        if !rows.contains(row) {
            rows.push(*row);
        }
    }
    let waits = again.iter().any(|row| !rows.contains(row));
    Chosen { rows, waits }
}

/// The empty rows that UICollectionView and RecyclerView have as items, in order. They make a cell for each item
/// that is 0 high near the viewport, and none far away. So here are the `runs` of the whole list, and those
/// farther than a viewport have one row each.
pub fn empty_rows_in_list(runs: Vec<EmptyRun>, viewport: f32, marked: impl Fn(u32) -> bool, limit: usize) -> Vec<u32> {
    let (mut near, mut far): (Vec<_>, Vec<_>) = runs.into_iter().partition(|run| run.distance <= viewport);
    let mut rows = choose_empty_rows(&mut near, &marked, limit).rows;
    rows.extend(choose_empty_rows(&mut far, &marked, 0).rows);
    rows.sort_unstable();
    rows
}

/// The number of the newest change of the items, 0 without one. A view that is new starts at this number.
///
/// # Safety
/// `list` must be live.
pub unsafe fn newest_items_seq(list: *const Node) -> u32 {
    (*list).get_attr("data-bake-list-changed").and_then(|items| items.split(':').next()?.parse().ok()).unwrap_or(0)
}

/// The rows that got another item after change `last_seq`, from
/// `data-bake-list-changed="seq:from:count:from:count:..."`. They count in the rows of now. The attribute has the
/// newest change alone: with one missing it is every row.
///
/// # Safety
/// `list` must be live.
pub unsafe fn changed_items(list: *const Node, last_seq: u32) -> impl Iterator<Item = Range<u32>> {
    let newest = newest_items_seq(list);
    let all = (newest > last_seq.saturating_add(1)).then_some(0..u32::MAX);
    let items = if newest == last_seq.saturating_add(1) { (*list).get_attr("data-bake-list-changed") } else { None };
    let mut numbers = items.unwrap_or("").split(':').skip(1).map_while(|part| part.parse::<u32>().ok());
    let runs = std::iter::from_fn(move || {
        let from = numbers.next()?;
        Some(from..from.saturating_add(numbers.next()?))
    });
    all.into_iter().chain(runs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    #[test]
    fn a_run_far_away_has_one_item() {
        let place = ListPlace { offset: 1000.0, viewport: 200.0, max_scroll: 5000.0, inverted: false };
        let runs = vec![place.run(0, 50, 100.0), place.run(60, 90, 1000.0), place.run(95, 99, 1300.0)];
        let found: Vec<_> = runs.iter().map(|run| (run.distance, run.from_end)).collect();
        assert_eq!(found, [(900.0, true), (0.0, true), (100.0, false)]);
        let chosen = empty_rows_in_list(runs, 200.0, |row| row == 7 || row == 9 || row == 80, 4);
        assert_eq!(chosen, [9, 80, 88, 89, 95]);
        let from_the_end = ListPlace { inverted: true, ..place };
        assert!(from_the_end.run(0, 9, 1200.0).from_end && !from_the_end.run(0, 9, 1000.0).from_end);
        assert!(!ListPlace { offset: 5000.0, ..from_the_end }.run(0, 9, 5200.0).from_end, "at its start");
    }

    #[test]
    fn the_rows_with_a_slot_are_those_of_the_table() {
        let table: Value =
            serde_json::from_str(include_str!("../../../../../docs/design/list-place/empty-rows.json")).unwrap();
        let number = |value: &Value| value.as_u64().unwrap() as u32;
        let cases = table["cases"].as_array().unwrap();
        assert!(cases.len() >= 9);
        for case in cases {
            let numbers = |name: &str| case[name].as_array().unwrap().iter().map(number).collect::<Vec<_>>();
            let mut runs: Vec<_> = case["runs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|run| EmptyRun {
                    from: number(&run[0]),
                    to: number(&run[1]),
                    distance: number(&run[2]) as f32,
                    from_end: run[3] == "end",
                })
                .collect();
            let marked = numbers("marked");
            let mut got = choose_empty_rows(&mut runs, |row| marked.contains(&row), number(&case["limit"]) as usize);
            got.rows.sort();
            let want = Chosen { rows: numbers("chosen"), waits: case["waits"] == true };
            assert_eq!(got, want, "{}", case["name"]);
        }
    }
}
