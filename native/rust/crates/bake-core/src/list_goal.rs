//! Where a scroll of the app in a `<List>` goes on to while rows on the way get their heights (rule 8 of
//! docs/design/list-place.md). The rule is here, once for all native hosts, and in `virtual-list-engine.js` for the
//! browser. A host knows the offsets, moves the list, and asks what holds next. `goals.json` holds all of them.

use crate::list_place::{RowEdit, row_after_edits};
use crate::style_keys::{LIST_GOAL_END, LIST_GOAL_NONE, LIST_GOAL_OFFSET, LIST_GOAL_PINNED};

/// Up to this far from its end a `stickyToBottom` list follows the end.
pub const STICKY_BOTTOM_THRESHOLD: f32 = 24.0;

/// What the app asks for, before the ends of the content limit it. An offset at the end is still an offset.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Request {
    Row(u32),
    End,
    Offset,
}

/// What the list goes on to until the rows in view there are measured.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Goal {
    #[default]
    None,
    Row(u32),
    End,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Started {
    pub goal: Goal,
    /// The list follows its end from now on, so it needs no goal.
    pub pins: bool,
}

/// Each request ends the goal before it. `target` is where the list has to go, also when the content ends before it.
/// Also an animated one pins at once: rows that come on the way move the end.
pub fn start(request: Request, sticky: bool, target: f32, max_scroll: f32) -> Started {
    let pins = sticky && (request == Request::End || max_scroll - target <= STICKY_BOTTOM_THRESHOLD);
    let goal = match request {
        _ if pins => Goal::None,
        Request::Row(row) => Goal::Row(row),
        Request::End => Goal::End,
        Request::Offset => Goal::None,
    };
    Started { goal, pins }
}

/// Call when rows came or went, or when their number changed. A row takes the goal along, and the goal ends with it.
/// The end of before is no longer one. `stays_at_start`: the core said [`crate::list_place::Keep::Start`], and no
/// animation runs.
pub fn after_rows(goal: Goal, edits: &[RowEdit], count: u32, stays_at_start: bool) -> Goal {
    match goal {
        Goal::Row(row) if !stays_at_start => {
            row_after_edits(edits, row).filter(|&row| row < count).map_or(Goal::None, Goal::Row)
        }
        _ => Goal::None,
    }
}

/// Whether the list is there for good. `measured`: each row in view has its own height, also the empty ones at the
/// edges. In a list of rows of one height that is always so. Without a size nothing is in view.
pub fn is_over(goal: Goal, moving: bool, viewport: f32, measured: bool) -> bool {
    goal == Goal::None || (!moving && viewport > 0.0 && measured)
}

/// A row is in view with more than this much of it, and a closed one this near to an edge is at the edge. Chromium
/// rounds the offset, so half a px of a row is nothing there and a whole one is something. `pixel` is the size of a
/// device pixel for a host that rounds its offsets to them, where one pixel of a row can come from the rounding, and 0
/// for the others.
pub const fn view_edge(pixel: f32) -> f32 {
    // A little more: a place is a sum of many heights.
    (if pixel > 0.5 { pixel } else { 0.5 }) + 0.01
}

/// The numbers for the C and JNI hosts: a row, or one of `LIST_GOAL_*`.
impl Request {
    pub fn from_number(number: i32) -> Self {
        match number {
            LIST_GOAL_END => Request::End,
            row => u32::try_from(row).map_or(Request::Offset, Request::Row),
        }
    }

    pub fn number(self) -> i32 {
        match self {
            Request::Row(row) => row as i32,
            Request::End => LIST_GOAL_END,
            Request::Offset => LIST_GOAL_OFFSET,
        }
    }
}

impl Goal {
    pub fn from_number(number: i32) -> Self {
        match number {
            LIST_GOAL_END => Goal::End,
            row => u32::try_from(row).map_or(Goal::None, Goal::Row),
        }
    }

    pub fn number(self) -> i32 {
        match self {
            Goal::Row(row) => row as i32,
            Goal::End => LIST_GOAL_END,
            Goal::None => LIST_GOAL_NONE,
        }
    }
}

impl Started {
    pub fn number(self) -> i32 {
        if self.pins { LIST_GOAL_PINNED } else { self.goal.number() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_kind_of_a_request_does_not_come_from_its_offset() {
        let started = |request, sticky, target| start(request, sticky, target, 80.0);
        for target in [0.0, 79.75, 80.0, 1000.0] {
            assert_eq!(started(Request::Offset, false, target), Started { goal: Goal::None, pins: false });
            assert_eq!(started(Request::End, false, target), Started { goal: Goal::End, pins: false });
            assert_eq!(started(Request::Row(3), false, target), Started { goal: Goal::Row(3), pins: false });
        }
    }

    #[test]
    fn a_sticky_list_follows_the_end_from_24_px_on() {
        let pinned = Started { goal: Goal::None, pins: true };
        assert_eq!(start(Request::End, true, 0.0, 80.0), pinned, "the end, wherever it is");
        for request in [Request::Row(3), Request::Offset] {
            assert_eq!(start(request, true, 56.0, 80.0), pinned);
            assert_eq!(start(request, true, 120.0, 80.0), pinned, "the content ends before it");
            assert!(!start(request, true, 55.9, 80.0).pins);
        }
        assert_eq!(start(Request::Row(3), true, 55.9, 80.0).goal, Goal::Row(3));
    }

    #[test]
    fn a_goal_goes_with_its_row() {
        let new_first = [RowEdit { at: 0, removed: 0, added: 1 }];
        assert_eq!(after_rows(Goal::Row(3), &new_first, 5, false), Goal::Row(4));
        assert_eq!(after_rows(Goal::Row(3), &new_first, 4, false), Goal::None, "the last row went by the count");
        assert_eq!(after_rows(Goal::Row(3), &[RowEdit { at: 3, removed: 1, added: 1 }], 4, false), Goal::None);
        assert_eq!(after_rows(Goal::Row(3), &[], 9, false), Goal::Row(3), "only the number changed");
        assert_eq!(after_rows(Goal::Row(0), &new_first, 5, true), Goal::None, "the list stays at its start");
        assert_eq!(after_rows(Goal::End, &[], 9, false), Goal::None);
    }

    #[test]
    fn a_goal_waits_for_the_heights_the_size_and_the_animation() {
        for goal in [Goal::Row(3), Goal::End] {
            assert!(is_over(goal, false, 80.0, true));
            assert!(!is_over(goal, false, 80.0, false));
            assert!(!is_over(goal, false, 0.0, true));
            assert!(!is_over(goal, true, 80.0, true));
        }
        assert!(is_over(Goal::None, true, 0.0, false));
    }

    #[test]
    fn a_pixel_is_no_part_of_a_row() {
        for pixels in [1.0, 1.5, 2.0, 2.625, 3.0] {
            assert!(1.0 / pixels < view_edge(1.0 / pixels));
            assert!(view_edge(1.0 / pixels) < 2.0 / pixels, "two pixels are");
        }
        assert_eq!(view_edge(0.0), 0.51, "a whole px is in view for a host that does not round");
    }

    #[test]
    fn each_answer_has_its_own_number() {
        for goal in [Goal::None, Goal::Row(0), Goal::Row(7), Goal::End] {
            assert_eq!(Goal::from_number(goal.number()), goal);
        }
        for request in [Request::Offset, Request::Row(0), Request::Row(7), Request::End] {
            assert_eq!(Request::from_number(request.number()), request);
        }
        assert_eq!(Started { goal: Goal::None, pins: true }.number(), LIST_GOAL_PINNED);
        assert_eq!(Goal::from_number(LIST_GOAL_PINNED), Goal::None, "a list that follows its end has no goal");
    }
}
