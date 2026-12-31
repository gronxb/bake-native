//! Which row of a `<List>` keeps its place on the screen when its data changes, as Chromium's
//! scroll anchoring has it (docs/design/list-place). JavaScript has the keys, so it says which rows
//! came and went; the hosts say where the rows are. The rule is here, once for all native hosts, and
//! in `@bake-native/core` (`list-place.js`) for the browser. `cases.json` holds both to Chromium.

use crate::node::{ListSlotBinding, Node, list_slot_offset};
use crate::style_keys::{BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM};

pub(crate) const LIST_ROWS: &str = "data-bake-list-rows";

pub(crate) const FULL_WIDTH_ROWS: &str = "data-bake-list-full-width";

/// Absolute indices in the new data, applied after all pending row edits.
pub fn full_width_rows(list: &Node) -> &[i32] {
    &list.full_width_rows
}

pub(crate) fn parse_full_width_rows(value: Option<&str>) -> Box<[i32]> {
    let mut rows = Vec::new();
    for index in value.unwrap_or_default().split(':') {
        if let Ok(row) = index.parse::<i32>()
            && row >= 0 && rows.last().is_none_or(|&last| last < row)
        {
            rows.push(row);
        }
    }
    rows.into_boxed_slice()
}

pub(crate) fn slot_spans(list: &Node, slot: &Node) -> bool {
    if list.full_width_rows.is_empty() { return false }
    let row = match slot.list_slot_binding {
        ListSlotBinding::Bound { row, .. } => row,
        ListSlotBinding::Unbound => return false,
        ListSlotBinding::Default => {
            let Some(index) = list.children.iter().position(|&child| std::ptr::eq(child, slot)) else { return false };
            index as u32
        }
    };
    list.full_width_rows.binary_search(&(row as i32)).is_ok()
}

/// `removed` old rows from `at` on went, and `added` new ones came in their place.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RowEdit {
    pub at: u32,
    pub removed: u32,
    pub added: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Keep {
    /// The list is at its start and stays there.
    Start,
    /// The top of the old row stays where it is on the screen. It is the row `new` now.
    Row { old: u32, new: u32 },
    /// No visible row is left: only the content limits the offset.
    Offset,
}

impl Keep {
    /// For the C and JNI hosts: the old and the new row, `(-1, -1)` for the offset, `(-2, -2)` for the start.
    pub fn as_pair(self) -> (i32, i32) {
        match self {
            Keep::Row { old, new } => (old as i32, new as i32),
            Keep::Offset => (-1, -1),
            Keep::Start => (-2, -2),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RowsCommand {
    pub seq: u32,
    pub edits: Vec<RowEdit>,
    pub keep: Keep,
}

/// The new index of each of the old `rows`, which go up, `None` when it went. One walk over the edits.
fn rows_after_edits(
    edits: &[RowEdit],
    rows: impl IntoIterator<Item = u32>,
) -> impl Iterator<Item = (u32, Option<u32>)> {
    let (mut edits, mut moved) = (edits.iter().peekable(), 0i64);
    rows.into_iter().map(move |old| {
        while let Some(edit) = edits.next_if(|edit| edit.at.saturating_add(edit.removed) <= old) {
            moved += i64::from(edit.added) - i64::from(edit.removed);
        }
        let went = edits.peek().is_some_and(|edit| edit.at <= old && edit.removed > 0);
        (old, if went { None } else { u32::try_from(i64::from(old) + moved).ok() })
    })
}

/// The index of an old row after the edits, `None` when it went.
pub fn row_after_edits(edits: &[RowEdit], row: u32) -> Option<u32> {
    rows_after_edits(edits, [row]).next()?.1
}

/// Whether rows came or went between two old rows, or the `upper` one went. A row that is replaced or
/// leaves its order went.
pub fn rows_change_between(edits: &[RowEdit], upper: u32, kept: u32) -> bool {
    edits.iter().any(|edit| edit.at <= kept && edit.at.saturating_add(edit.removed) > upper)
}

/// The first of the `visible` rows, which go up, that is still there, or the last one.
pub fn row_that_stays(edits: &[RowEdit], visible: impl IntoIterator<Item = u32>, from_last_row: bool) -> Keep {
    let mut stays = rows_after_edits(edits, visible).filter_map(|(old, new)| Some(Keep::Row { old, new: new? }));
    if from_last_row { stays.last() } else { stays.next() }.unwrap_or(Keep::Offset)
}

/// The values of the old rows at their new places, exactly `count` of them, with `fill` for a new row.
pub fn move_with_rows<T: Copy>(values: &[T], edits: &[RowEdit], fill: T, count: usize) -> Vec<T> {
    let (mut moved, mut from) = (Vec::with_capacity(count), 0);
    for edit in edits {
        let at = (edit.at as usize).clamp(from, values.len());
        moved.extend_from_slice(&values[from..at]);
        moved.resize(moved.len() + edit.added as usize, fill);
        from = values.len().min(at + edit.removed as usize);
    }
    moved.extend_from_slice(&values[from..]);
    moved.resize(count, fill);
    moved
}

/// One change, `seq:at:removed:added:...`.
fn parse(raw: &str) -> Option<(u32, Vec<RowEdit>)> {
    let mut numbers = raw.split(':').map_while(|part| part.parse::<u32>().ok());
    let seq = numbers.next().filter(|&seq| seq > 0)?;
    let mut edits = Vec::new();
    while let (Some(at), Some(removed), Some(added)) = (numbers.next(), numbers.next(), numbers.next()) {
        edits.push(RowEdit { at, removed, added });
    }
    Some((seq, edits))
}

/// A run of rows: `Some(old)` starts at that old row, `None` is new.
type Run = (Option<u32>, u32);

/// The edits that do what `first` and then `then` do. `then` counts in the rows that `first` leaves.
fn join(first: &[RowEdit], then: &[RowEdit]) -> Vec<RowEdit> {
    let edited = apply(&apply(&[(Some(0), u32::MAX)], first), then);
    let (mut edits, mut old, mut added) = (Vec::new(), 0, 0);
    for (from, len) in edited {
        let Some(from) = from else {
            added += len;
            continue;
        };
        if from > old || added > 0 {
            edits.push(RowEdit { at: old, removed: from - old, added });
        }
        (old, added) = (from.saturating_add(len), 0);
    }
    edits
}

fn apply(runs: &[Run], edits: &[RowEdit]) -> Vec<Run> {
    let mut rest = runs.iter().rev().copied().collect::<Vec<_>>();
    let mut take = |mut rows: u32, out: Option<&mut Vec<Run>>| {
        let mut taken = Vec::new();
        while rows > 0 {
            let Some((from, len)) = rest.pop() else { break };
            let part = len.min(rows);
            taken.push((from, part));
            if part < len {
                rest.push((from.map(|from| from + part), len - part));
            }
            rows -= part;
        }
        if let Some(out) = out {
            out.extend(taken);
        }
    };
    let (mut out, mut at) = (Vec::new(), 0);
    for edit in edits {
        take(edit.at - at, Some(&mut out));
        take(edit.removed, None);
        out.push((None, edit.added));
        at = edit.at + edit.removed;
    }
    take(u32::MAX, Some(&mut out));
    out
}

fn number_of(change: &str) -> Option<u32> {
    change.split(':').next()?.parse().ok()
}

/// The number of the newest change of the rows, 0 without one. A view that is new has all its rows
/// already, so its host starts at this number.
///
/// # Safety
/// `list` must be live.
pub unsafe fn newest_rows_seq(list: *const Node) -> u32 {
    (*list).get_attr(LIST_ROWS).and_then(|changes| number_of(changes.rsplit(';').next()?)).unwrap_or(0)
}

/// The changes of the rows in `data-bake-list-rows="seq:at:removed:added:...;seq:..."` that came after
/// `last_seq`, as one. `last_seq` is the last one that the host has applied to its view.
///
/// # Safety
/// `list` and its slots must be live.
pub unsafe fn list_rows_command(list: *const Node, last_seq: u32) -> Option<RowsCommand> {
    // Most commits change no rows: look at the last number alone.
    let newest = newest_rows_seq(list);
    if newest <= last_seq {
        return None;
    }
    let changes = (*list).get_attr(LIST_ROWS)?;
    if changes.split(';').next().and_then(number_of)? > last_seq + 1 {
        // JavaScript keeps no long history. With a change missing nothing is known of the old rows.
        let rows = (*list).computed.list_item_count;
        let keep = match place_to_keep(&*list, &[]) {
            Keep::Start => Keep::Start,
            _ => Keep::Offset,
        };
        return Some(RowsCommand { seq: newest, edits: vec![RowEdit { at: 0, removed: rows, added: rows }], keep });
    }
    let fresh = changes.split(';').filter_map(parse).filter(|&(seq, _)| seq > last_seq);
    let (seq, edits) = fresh.reduce(|(_, first), (seq, then)| (seq, join(&first, &then)))?;
    let keep = place_to_keep(&*list, &edits);
    Some(RowsCommand { seq, edits, keep })
}

/// The index that `row` has now, when it counted in the rows after change `last_seq`. For a row that went
/// it is the one in its place, and with a change missing it stays as it is. It allocates nothing.
///
/// # Safety
/// `list` must be live.
pub unsafe fn row_now(list: *const Node, row: u32, last_seq: u32) -> u32 {
    if newest_rows_seq(list) <= last_seq {
        return row;
    }
    let Some(changes) = (*list).get_attr(LIST_ROWS) else { return row };
    if changes.split(';').next().and_then(number_of).is_none_or(|first| first > last_seq + 1) {
        return row;
    }
    changes.split(';').filter(|change| number_of(change).is_some_and(|seq| seq > last_seq)).fold(row, |row, change| {
        let mut numbers = change.split(':').skip(1).map_while(|part| part.parse::<i64>().ok());
        let (old, mut moved) = (i64::from(row), 0);
        while let (Some(at), Some(removed), Some(added)) = (numbers.next(), numbers.next(), numbers.next()) {
            if old < at {
                break;
            }
            if old < at + removed {
                return u32::try_from(at + moved).unwrap_or(row);
            }
            moved += added - removed;
        }
        u32::try_from(old + moved).unwrap_or(row)
    })
}

unsafe fn place_to_keep(list: &Node, edits: &[RowEdit]) -> Keep {
    let across = list.computed.list_horizontal;
    let along = |(x, y): (f32, f32)| if across { x } else { y };
    let frame = list.applied.frame.unwrap_or_default();
    let viewport = along((frame.w, frame.h));
    let offset = along((list.scroll_x, list.scroll_y));
    let flags = list.computed.list_flags;
    let inverted = flags & BAKE_LIST_FLAG_INVERTED != 0;
    let sticky = flags & BAKE_LIST_FLAG_STICKY_BOTTOM != 0;
    let at_start = if inverted || sticky {
        let content = list.list_content_extent.map_or(0.0, along);
        content - viewport - offset <= 0.5
    } else {
        offset <= 0.0
    };
    if at_start {
        return Keep::Start;
    }
    let visible = visible_rows(list, across, offset, viewport);
    row_that_stays(edits, visible.into_iter().map(|(_, row)| row), sticky && !inverted)
}

/// The rows with a part in the viewport and where they begin, by index, from what the host reported for its
/// slots. A row ends where the next one begins: the height of a slot may be that of its new row already. One that
/// is 0 high is not visible. A slot that came with the new rows has none of the old ones: the host reported the
/// others, and not this one.
unsafe fn visible_rows(list: &Node, across: bool, offset: f32, viewport: f32) -> Vec<(f32, u32)> {
    let mut rows: Vec<(f32, u32)> = Vec::with_capacity(list.children.len());
    let reported = list.children.iter().any(|&slot| (*slot).list_slot_binding != ListSlotBinding::Default);
    for (index, &slot) in list.children.iter().enumerate() {
        let row = match (*slot).list_slot_binding {
            ListSlotBinding::Default if reported => continue,
            ListSlotBinding::Unbound => continue,
            ListSlotBinding::Bound { row, .. } => row,
            ListSlotBinding::Default => index as u32,
        };
        let (x, y) = list_slot_offset(slot);
        rows.push((if across { x } else { y }, row));
    }
    // Of rows at the same place all but one are 0 high, and the one with a height comes last on the screen.
    let inverted = list.computed.list_flags & BAKE_LIST_FLAG_INVERTED != 0;
    let down = |a: u32, b: u32| if inverted { b.cmp(&a) } else { a.cmp(&b) };
    rows.sort_by(|a, b| a.0.total_cmp(&b.0).then_with(|| down(a.1, b.1)));
    let mut visible = 0;
    for at in 0..rows.len() {
        let (top, end) = (rows[at].0, rows.get(at + 1).map_or(f32::INFINITY, |next| next.0));
        if top < offset + viewport && end > offset && end - top > NO_HEIGHT {
            rows[visible] = rows[at];
            visible += 1;
        }
    }
    rows.truncate(visible);
    rows.sort_unstable_by_key(|&(_, row)| row);
    rows
}

/// Two rows at the same place can be this far from each other: a place is a sum of many heights.
const NO_HEIGHT: f32 = 0.1;

#[cfg(test)]
mod tests {
    use super::*;

    fn edits(numbers: &[u32]) -> Vec<RowEdit> {
        numbers.chunks(3).map(|e| RowEdit { at: e[0], removed: e[1], added: e[2] }).collect()
    }

    #[test]
    fn a_row_above_an_edit_keeps_its_index_and_a_removed_row_has_none() {
        let edits = edits(&[1, 0, 2, 5, 2, 0]);
        let now: Vec<_> = [0, 1, 4, 5, 6, 7].map(|row| row_after_edits(&edits, row)).into();
        assert_eq!(now, [Some(0), Some(3), Some(6), None, None, Some(7)]);
        assert_eq!(row_after_edits(&[], 4), Some(4));
    }

    #[test]
    fn the_first_row_that_stays_is_counted_from_the_start_of_the_list() {
        let between = edits(&[19, 0, 2]);
        assert_eq!(row_that_stays(&between, 17..=21, true), Keep::Row { old: 21, new: 23 });
        assert_eq!(row_that_stays(&between, 17..=21, false), Keep::Row { old: 17, new: 17 });
        assert_eq!(row_that_stays(&edits(&[4, 5, 0]), 4..=8, false), Keep::Offset);
        assert_eq!(row_that_stays(&edits(&[4, 1, 0]), [4, 6, 7], false), Keep::Row { old: 6, new: 5 });
    }

    #[test]
    fn values_move_with_their_rows_and_a_new_row_gets_the_fill() {
        let old: Vec<i32> = (0..8).collect();
        let edits = edits(&[1, 0, 2, 5, 2, 0]);
        assert_eq!(move_with_rows(&old, &edits, -1, 8), [0, -1, -1, 1, 2, 3, 4, 7]);
        assert_eq!(move_with_rows(&old, &edits, -1, 10), [0, -1, -1, 1, 2, 3, 4, 7, -1, -1]);
        assert_eq!(move_with_rows(&old, &edits, -1, 5), [0, -1, -1, 1, 2]);
        assert_eq!(move_with_rows(&old[..3], &edits, -1, 5), [0, -1, -1, 1, 2]);
    }

    #[test]
    fn the_attribute_holds_a_number_and_the_edits() {
        assert_eq!(parse("7:1:0:2:5:2:0"), Some((7, edits(&[1, 0, 2, 5, 2, 0]))));
        assert!(parse("0:1:0:2").is_none());
        assert!(parse("").is_none());
    }

    #[test]
    fn two_changes_are_one() {
        let two_loads = join(&edits(&[1, 0, 2]), &edits(&[1, 0, 2]));
        assert_eq!(two_loads, edits(&[1, 0, 4]));
        let new_row_leaves = join(&edits(&[0, 0, 1]), &edits(&[0, 1, 0]));
        assert!(new_row_leaves.is_empty());
        assert_eq!(join(&edits(&[4, 2, 0]), &edits(&[3, 2, 1])), edits(&[3, 4, 1]));

        // Every pair of small changes, against a list of rows.
        let small = |a: u32| edits(&[a % 5, a / 5 % 3, a / 15 % 3, a % 5 + a / 5 % 3 + 1 + a / 45 % 3, a / 135 % 2, 1]);
        let run = |rows: Vec<Option<u32>>, change: &[RowEdit]| {
            let mut rows = rows;
            for e in change.iter().rev() {
                let at = e.at as usize;
                rows.splice(at..at + e.removed as usize, std::iter::repeat_n(None, e.added as usize));
            }
            rows
        };
        for a in 0..270 {
            for b in 0..270 {
                let (first, then) = (small(a), small(b));
                let rows: Vec<_> = (0..30).map(Some).collect();
                let want = run(run(rows.clone(), &first), &then);
                assert_eq!(run(rows, &join(&first, &then)), want, "{first:?}, then {then:?}");
            }
        }
    }
}
