//! Brings a host parent's children into a new order without detaching the ones that moved.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Slot {
    /// In the host, in the right order among the other kept children.
    Kept,
    /// In the host, at any place.
    Moved,
    /// Not in the host yet.
    New,
}

/// Calls `put(i, index)` for the children to place. `put` inserts child `i` at `index`, and
/// first takes it out of its old place when it has one. `slot` must answer the same all along.
///
/// Moved children before the first kept one, or after the last, take one call. So does a single
/// one between two kept children. Several there first go to the end, out of the way of the indices.
pub(super) fn place(len: usize, slot: impl Fn(usize) -> Slot, mut put: impl FnMut(usize, u32)) {
    let moved = |i: usize| slot(i) == Slot::Moved;
    let (mut first, mut last, mut attached, mut any_moved) = (len, len, 0u32, false);
    for i in 0..len {
        match slot(i) {
            Slot::New => continue,
            Slot::Moved => any_moved = true,
            Slot::Kept => {
                if first == len {
                    first = i;
                }
                last = i;
            }
        }
        attached += 1;
    }
    let mut between = 0;
    if any_moved {
        between = (first..last).filter(|&i| moved(i)).count();
        if between > 1 {
            (first..last)
                .filter(|&i| moved(i))
                .for_each(|i| put(i, attached - 1));
        }
        (0..first)
            .rev()
            .filter(|&i| moved(i))
            .for_each(|i| put(i, 0));
        (last..len)
            .filter(|&i| moved(i))
            .for_each(|i| put(i, attached - 1));
        if between == 1 {
            let i = (first..last).find(|&i| moved(i)).unwrap_or(first);
            put(i, (0..i).filter(|&j| slot(j) != Slot::New).count() as u32);
        }
    }
    for i in 0..len {
        if slot(i) == Slot::New || (between > 1 && (first..last).contains(&i) && moved(i)) {
            put(i, i as u32);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs `place` on a host list and returns it with the number of calls.
    fn run(slots: &[Slot], mut host: Vec<usize>) -> (Vec<usize>, usize) {
        let mut calls = 0;
        place(
            slots.len(),
            |i| slots[i],
            |i, index| {
                calls += 1;
                host.retain(|&c| c != i);
                host.insert(index as usize, i);
            },
        );
        (host, calls)
    }

    #[test]
    fn every_mix_of_five_children_ends_in_order_and_costs_no_more_than_a_detach() {
        const KINDS: [Slot; 3] = [Slot::Kept, Slot::Moved, Slot::New];
        for mix in 0..3usize.pow(5) {
            let slots: Vec<Slot> = (0..5).map(|i| KINDS[mix / 3usize.pow(i) % 3]).collect();
            let kept: Vec<usize> = (0..5).filter(|&i| slots[i] == Slot::Kept).collect();
            let moved: Vec<usize> = (0..5).filter(|&i| slots[i] == Slot::Moved).collect();
            // Every old place of every moved child.
            for old in 0..6usize.pow(moved.len() as u32) {
                let mut host = kept.clone();
                for (n, &child) in moved.iter().enumerate() {
                    host.insert((old / 6usize.pow(n as u32) % 6).min(host.len()), child);
                }
                let (host, calls) = run(&slots, host);
                assert_eq!(host, [0, 1, 2, 3, 4], "{slots:?}");
                let new = 5 - kept.len() - moved.len();
                assert!(calls <= new + 2 * moved.len(), "{slots:?}: {calls} calls");
            }
        }
    }

    #[test]
    fn one_moved_child_and_a_reversed_list_take_one_call_for_each_moved_child() {
        use Slot::{Kept, Moved};
        assert_eq!(run(&[Kept, Moved, Kept], vec![0, 2, 1]), (vec![0, 1, 2], 1));
        assert_eq!(
            run(&[Kept, Moved, Moved], vec![2, 1, 0]),
            (vec![0, 1, 2], 2)
        );
        assert_eq!(
            run(&[Moved, Moved, Kept], vec![2, 1, 0]),
            (vec![0, 1, 2], 2)
        );
        assert_eq!(run(&[Kept, Kept], vec![0, 1]), (vec![0, 1], 0));
    }
}
