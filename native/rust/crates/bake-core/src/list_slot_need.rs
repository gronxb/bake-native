//! Which rows of a `<List>` lack a slot, for all native hosts. Each row in view has one. A list that has too few asks
//! JavaScript for more: it binds the slots that are not there yet to the rows that lack one.
//!
//! - A row with a height needs a slot, and a closed run needs one, however many of its rows are laid out.
//! - The last slot comes first: it says how many there have to be.
//! - One need is asked for once, however long the render takes. Only a larger one is asked for again.
//! - Rows beside the view ask for nothing, but they get a slot when rows in view ask.
//!
//! A host says which rows it laid out. `docs/design/list-place/slot-need.json` has the cases.

use crate::style_keys::LIST_ASKS_FOR_ITEMS;

/// The next number has its own meaning.
const MOST_SLOTS: usize = LIST_ASKS_FOR_ITEMS as usize - 1;

/// A row that is laid out.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct LaidOutRow {
    pub row: u32,
    pub has_slot: bool,
    /// It is 0 high.
    pub closed: bool,
    /// It is closed and in another run than the closed row before it, though no row between them is laid out.
    pub other_run: bool,
    /// It is outside the view, where a host lays out rows in advance.
    pub beside: bool,
}

impl LaidOutRow {
    pub const HAS_SLOT: u32 = 1;
    pub const CLOSED: u32 = 2;
    pub const OTHER_RUN: u32 = 4;
    pub const BESIDE: u32 = 8;

    /// `facts` as the hosts in other languages write them.
    pub fn from_facts(row: u32, facts: u32) -> Self {
        let is = |fact| facts & fact != 0;
        Self {
            row,
            has_slot: is(Self::HAS_SLOT),
            closed: is(Self::CLOSED),
            other_run: is(Self::OTHER_RUN),
            beside: is(Self::BESIDE),
        }
    }
}

/// What a list asked for. It keeps its memory from one question to the next.
#[derive(Clone, Debug, Default)]
pub struct SlotNeed {
    /// The number of slots of the last ask.
    pub asked: usize,
    /// The new slots of the last ask and the row that JavaScript draws in each of them first, the last slot first.
    pub named: Vec<(u32, u32)>,
    rows: Vec<u32>,
}

impl SlotNeed {
    /// For a host that keeps the number of slots of the last ask itself.
    pub fn after(asked: usize) -> Self {
        Self { asked, ..Self::default() }
    }

    /// The binds that ask for the slots which rows lack, or none.
    ///
    /// `laid_out` is in the order of the layout. `closed` has a row of each closed run near the screen that has no slot,
    /// and `short` is how many of these runs get none of the `slots`. `measured` says whether each row with a slot has its
    /// own height: before that nobody knows how many rows are in view.
    pub fn ask(
        &mut self,
        laid_out: impl IntoIterator<Item = LaidOutRow>,
        closed: impl IntoIterator<Item = u32>,
        short: usize,
        slots: usize,
        measured: impl FnOnce() -> bool,
    ) -> &[(u32, u32)] {
        let rows = &mut self.rows;
        rows.clear();
        let (mut beside, mut runs) = (0, 0);
        let mut run: Option<LaidOutRow> = None;
        let mut end_run = |run: &mut Option<LaidOutRow>, rows: &mut Vec<u32>| {
            if let Some(first) = run.take().filter(|run| !run.has_slot) {
                rows.push(first.row);
                runs += 1;
            }
        };
        for row in laid_out {
            if !row.closed || row.other_run {
                end_run(&mut run, rows);
            }
            if row.closed {
                run.get_or_insert(row).has_slot |= row.has_slot;
            } else if !row.has_slot {
                rows.push(row.row);
                beside += usize::from(row.beside);
            }
        }
        end_run(&mut run, rows);
        let laid_out = rows.len();
        for row in closed {
            if rows.len() - laid_out >= short.saturating_sub(runs) {
                break;
            }
            if !rows[..laid_out].contains(&row) {
                rows.push(row);
            }
        }
        let in_view = (slots + rows.len() - beside).min(MOST_SLOTS);
        if in_view <= slots.max(self.asked) || !measured() {
            return &[];
        }
        self.asked = (slots + rows.len()).min(MOST_SLOTS);
        self.named.clear();
        self.named.extend((slots as u32..self.asked as u32).zip(rows.iter().copied()));
        self.named.reverse();
        &self.named
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn bare(rows: impl IntoIterator<Item = u32>) -> impl Iterator<Item = LaidOutRow> {
        rows.into_iter().map(|row| LaidOutRow::from_facts(row, 0))
    }

    #[test]
    fn the_rows_that_get_a_new_slot_are_those_of_the_table() {
        let table: Value =
            serde_json::from_str(include_str!("../../../../../docs/design/list-place/slot-need.json")).unwrap();
        let numbers = |value: &Value| -> Vec<u32> {
            value.as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as u32).collect()
        };
        let cases = table["cases"].as_array().unwrap();
        assert!(cases.len() >= 17);
        for case in cases {
            let number = |name: &str| case[name].as_u64().unwrap() as usize;
            let laid_out = numbers(&case["laidOut"]);
            let laid_out = laid_out.chunks_exact(2).map(|row| LaidOutRow::from_facts(row[0], row[1]));
            let mut need = SlotNeed::after(number("asked"));
            let asks = need.ask(laid_out, numbers(&case["closed"]), number("short"), number("slots"), || true);
            let asks: Vec<u32> = asks.iter().flat_map(|&(slot, row)| [slot, row]).collect();
            assert_eq!(asks, numbers(&case["asks"]), "{}", case["name"]);
        }
    }

    #[test]
    fn one_need_is_asked_for_once_and_a_larger_one_again() {
        let mut need = SlotNeed::default();
        assert_eq!(need.ask(bare(3..6), [], 0, 3, || true), [(5, 5), (4, 4), (3, 3)]);
        assert!(need.ask(bare(3..6), [], 0, 3, || true).is_empty());
        assert!(need.ask(bare(7..9), [], 0, 3, || true).is_empty(), "not more slots than before");
        assert_eq!(need.named, [(5, 5), (4, 4), (3, 3)], "the names stay until the slots come");
        assert_eq!(need.ask(bare(7..11), [], 0, 3, || true), [(6, 10), (5, 9), (4, 8), (3, 7)], "a larger view");
        assert_eq!(need.ask(bare(7..11), [], 0, 7, || true).len(), 4, "the slots are there and other rows lack one");
    }

    #[test]
    fn it_waits_for_the_heights_and_looks_at_them_only_when_a_row_lacks_a_slot() {
        let mut need = SlotNeed::default();
        assert!(need.ask(bare([]), [], 0, 3, || panic!("no row lacks one")).is_empty());
        assert!(need.ask(bare([3]), [], 0, 3, || false).is_empty());
        assert_eq!(need.ask(bare([3]), [], 0, 3, || true), [(3, 3)], "a need that had to wait is not forgotten");
    }

    #[test]
    fn a_list_has_no_more_slots_than_numbers() {
        let mut need = SlotNeed::default();
        let last = MOST_SLOTS as u32 - 1;
        let asks = need.ask(bare(3..100_000), [], 0, 3, || true);
        assert_eq!((asks.len(), asks[0]), (MOST_SLOTS - 3, (last, last)));
        assert!(need.ask(bare(3..100_001), [], 0, 3, || true).is_empty());
        assert!(need.ask(bare(3..100_001), [], 0, MOST_SLOTS, || true).is_empty());
    }

    #[test]
    fn the_same_memory_serves_each_question() {
        let mut need = SlotNeed::default();
        need.ask(bare(3..40), [], 0, 3, || true);
        let memory = |need: &SlotNeed| (need.named.as_ptr(), need.rows.as_ptr());
        let kept = memory(&need);
        for slots in 40..60 {
            assert!(!need.ask(bare(100..130), [500], 1, slots, || true).is_empty());
            assert_eq!(memory(&need), kept);
        }
    }
}
