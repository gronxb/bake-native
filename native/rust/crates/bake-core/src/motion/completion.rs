//! CSS composite order applies to all events collected for the same sample.
//! Pointer order is useful for lookup only. Walk ancestry only on completion.
use super::{MotionCompletion, Node};
use std::cmp::Ordering;

unsafe fn depth(mut n: *mut Node) -> usize {
    let mut count = 0;
    while !n.is_null() {
        count += 1;
        n = (*n).parent;
    }
    count
}

unsafe fn document_order(mut a: *mut Node, mut b: *mut Node) -> Ordering {
    if a == b {
        return Ordering::Equal;
    }
    let (da, db) = (depth(a), depth(b));
    for _ in db..da {
        a = (*a).parent;
    }
    for _ in da..db {
        b = (*b).parent;
    }
    if a == b {
        return da.cmp(&db);
    }
    while (*a).parent != (*b).parent {
        a = (*a).parent;
        b = (*b).parent;
    }
    let parent = (*a).parent;
    if !parent.is_null() {
        for &child in &(*parent).children {
            if child == a {
                return Ordering::Less;
            }
            if child == b {
                return Ordering::Greater;
            }
        }
    }
    Ordering::Equal
}

pub(super) unsafe fn sort(events: &mut [MotionCompletion]) {
    // Stable sorting preserves animation-name order for animations on the same node.
    events.sort_by(|a, b| {
        a.is_animation
            .cmp(&b.is_animation)
            .then_with(|| document_order(a.node, b.node))
            .then_with(|| {
                if a.is_animation {
                    Ordering::Equal
                } else {
                    a.name.cmp(&b.name)
                }
            })
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transitions_are_lexical_and_animations_keep_list_order() {
        let mut events = ["z", "opacity", "a", "filter"].map(|name| MotionCompletion {
            node: std::ptr::null_mut(),
            is_animation: name.len() == 1,
            name: name.into(),
            elapsed_ms: 800.,
        });
        unsafe { sort(&mut events) }
        assert_eq!(events.map(|e| e.name), ["filter", "opacity", "z", "a"]);
    }
}
