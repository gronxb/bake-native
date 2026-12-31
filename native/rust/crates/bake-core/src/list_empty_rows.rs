//! Which rows of a `<List>` that are 0 high get a slot, for all native hosts. Without a limit a closed
//! section of 3000 rows would need 3000 slots, because all of them fit on the screen. The browser has the
//! same rule in `@bake-native/core` (`list-empty-rows.js`); `docs/design/list-place/empty-rows.json` holds both.
//!
//! A row without a slot cannot say that it grew. So a host marks it as not measured when something tells that
//! it may have changed. The height stays 0 until the row has a slot and is measured again.
//!
//! **Slot order**, for every host: the rows with a height get their slots first, and empty rows get what is left.
//! So a closed section cannot leave a visible row blank. When slots are short, empty rows go without.

use crate::node::Node;
use std::ops::Range;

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
    /// [`crate::list_goal::view_edge`]
    pub edge: f32,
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
                self.max_scroll - self.offset > 0.5 && top >= end - self.edge
            } else {
                self.offset > 0.0 && top <= self.offset + self.edge
            },
        }
    }
}

impl EmptyRun {
    /// The rows, the one nearest to the viewport first.
    fn rows(self) -> impl Iterator<Item = u32> {
        (0..self.to - self.from).map(move |n| if self.from_end { self.to - 1 - n } else { self.from + n })
    }

    /// The row that tells when the run grows: the nearest marked one, or else the nearest one.
    fn speaker(self, marked: impl Fn(u32) -> bool) -> Option<u32> {
        self.rows().find(|&row| marked(row)).or_else(|| self.rows().next())
    }
}

/// The question and the answer. A host keeps it, so that the next choice needs no memory.
#[derive(Clone, Debug, Default)]
pub struct EmptyRows {
    pub runs: Vec<EmptyRun>,
    /// The rows that get a slot.
    pub rows: Vec<u32>,
    /// A marked row is not among them: look again after the next measurement.
    pub waits: bool,
    /// For [`Self::choose_in_list`]: the runs up to a viewport away, by their places in `runs` as the host gave them. With
    /// more of them than `limit` some have no slot, and `rows` has exactly one row of each run, in the same places. A
    /// list with rows that were never measured does not know yet.
    pub near: Range<usize>,
    again: Vec<u32>,
    known: Vec<u32>,
}

impl EmptyRows {
    /// Each run has one row, also above `limit`: without it nothing tells when the run grows. Then come the marked
    /// rows, then the others, up to `limit`. The most important row is the first one.
    pub fn choose(&mut self, marked: impl Fn(u32) -> bool, limit: usize) {
        self.sort_runs();
        self.choose_among(self.runs.len(), marked, limit);
    }

    /// The empty rows that UICollectionView and RecyclerView have as items, in order. They make a cell for each item
    /// that is 0 high near the viewport, and none far away. So `runs` has those of the whole list, and each one
    /// farther than a viewport gets one row. They come in the order of the list.
    pub fn choose_in_list(&mut self, viewport: f32, marked: impl Fn(u32) -> bool, limit: usize) {
        let first = self.runs.iter().position(|run| run.distance <= viewport).unwrap_or(0);
        self.sort_runs();
        let near = self.runs.partition_point(|run| run.distance <= viewport);
        self.near = first..first + near;
        self.choose_among(near, &marked, limit);
        self.rows.extend(self.runs[near..].iter().filter_map(|run| run.speaker(&marked)));
        self.rows.sort_unstable();
    }

    fn sort_runs(&mut self) {
        self.runs.sort_unstable_by(|a, b| a.distance.total_cmp(&b.distance).then(a.from.cmp(&b.from)));
    }

    fn choose_among(&mut self, runs: usize, marked: impl Fn(u32) -> bool, limit: usize) {
        let Self { runs: all, rows, waits, again, known, .. } = self;
        rows.clear();
        again.clear();
        known.clear();
        for run in &all[..runs] {
            for row in run.rows() {
                if !marked(row) {
                    if known.len() < limit {
                        known.push(row);
                    }
                    continue;
                }
                // One more than fits, to know that a marked row waits.
                if again.len() > limit + rows.len() {
                    break;
                }
                again.push(row);
            }
            rows.extend(run.speaker(&marked));
        }
        for row in again.iter().chain(known.iter()) {
            if rows.len() >= limit {
                break;
            }
            if !rows.contains(row) {
                rows.push(*row);
            }
        }
        *waits = again.iter().any(|row| !rows.contains(row));
    }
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
        let place = ListPlace { offset: 1000.0, viewport: 200.0, max_scroll: 5000.0, inverted: false, edge: 0.5 };
        let runs = vec![place.run(0, 50, 100.0), place.run(60, 90, 1000.0), place.run(95, 99, 1300.0)];
        let mut empty = EmptyRows { runs, ..EmptyRows::default() };
        let found: Vec<_> = empty.runs.iter().map(|run| (run.distance, run.from_end)).collect();
        assert_eq!(found, [(900.0, true), (0.0, true), (100.0, false)]);
        empty.choose_in_list(200.0, |row| row == 7 || row == 9 || row == 80, 4);
        assert_eq!(empty.rows, [9, 80, 88, 89, 95]);
        let from_the_end = ListPlace { inverted: true, ..place };
        assert!(from_the_end.run(0, 9, 1200.0).from_end && !from_the_end.run(0, 9, 1000.0).from_end);
        assert!(!ListPlace { offset: 5000.0, ..from_the_end }.run(0, 9, 5200.0).from_end, "at its start");
    }

    #[test]
    fn the_answer_says_which_runs_are_near_and_has_their_rows_in_these_places() {
        // One run of two rows every 100 px, and a viewport of 200 px.
        let tops: Vec<f32> = (0..20).map(|i| i as f32 * 100.0).collect();
        for (inverted, offset) in [(false, 0.0), (false, 850.0), (false, 1800.0), (true, 850.0)] {
            let place = ListPlace { offset, viewport: 200.0, max_scroll: 1800.0, inverted, edge: 0.5 };
            let top = |i: usize| if inverted { tops[tops.len() - 1 - i] } else { tops[i] };
            let runs: Vec<_> = (0..tops.len()).map(|i| place.run(3 * i as u32, 3 * i as u32 + 2, top(i))).collect();
            let near: Vec<_> = (0..runs.len()).filter(|&i| runs[i].distance <= 200.0).collect();
            for limit in [0, 1, near.len() - 1, near.len(), 40] {
                let mut empty = EmptyRows { runs: runs.clone(), ..EmptyRows::default() };
                empty.choose_in_list(200.0, |_| false, limit);
                assert_eq!(empty.near.clone().collect::<Vec<_>>(), near, "{offset}, inverted: {inverted}");
                if near.len() > limit {
                    assert_eq!(empty.rows.len(), runs.len(), "limit {limit}");
                    assert!(empty.rows.iter().zip(&runs).all(|(row, run)| (run.from..run.to).contains(row)));
                }
            }
        }
        let mut empty = EmptyRows::default();
        empty.choose_in_list(200.0, |_| false, 3);
        assert_eq!(empty.near, 0..0);
    }

    #[test]
    fn the_rows_with_a_slot_are_those_of_the_table() {
        let table: Value =
            serde_json::from_str(include_str!("../../../../../docs/design/list-place/empty-rows.json")).unwrap();
        let number = |value: &Value| value.as_u64().unwrap() as u32;
        let cases = table["cases"].as_array().unwrap();
        assert!(cases.len() >= 9);
        let mut empty = EmptyRows::default();
        let mut choose = |case: &Value| {
            let numbers = |name: &str| case[name].as_array().unwrap().iter().map(number).collect::<Vec<_>>();
            empty.runs.clear();
            empty.runs.extend(case["runs"].as_array().unwrap().iter().map(|run| EmptyRun {
                from: number(&run[0]),
                to: number(&run[1]),
                distance: number(&run[2]) as f32,
                from_end: run[3] == "end",
            }));
            let marked = numbers("marked");
            empty.choose(|row| marked.contains(&row), number(&case["limit"]) as usize);
            if let Some(native) = case.get("native") {
                // The rows with a height have their slots first.
                let left = number(&native["slots"]) - number(&native["rowsWithHeight"]);
                assert_eq!(left, number(&case["limit"]));
                let with_slot: Vec<_> = native["withSlot"].as_array().unwrap().iter().map(number).collect();
                assert_eq!(empty.rows[..left as usize], with_slot);
            }
            let mut rows = empty.rows.clone();
            rows.sort_unstable();
            assert_eq!((rows, empty.waits), (numbers("chosen"), case["waits"] == true), "{}", case["name"]);
            (empty.runs.as_ptr(), [&empty.rows, &empty.again, &empty.known].map(|rows| rows.as_ptr()))
        };
        cases.iter().for_each(|case| _ = choose(case));
        let kept = choose(&cases[0]);
        assert!(cases.iter().all(|case| choose(case) == kept), "the same memory for each choice");
    }
}
