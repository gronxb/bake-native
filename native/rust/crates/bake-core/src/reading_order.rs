//! The order in which Tab and the accessibility tree meet the children of a node: the order of the
//! tree, except for the slots of a `List`. A list reuses its slots while it scrolls, so their order
//! in the tree is not the order of the rows. No node moves for it.

use std::borrow::Cow;

use crate::node::{ListSlotBinding, Node};
use crate::tags::VIEW_KIND_LIST;

/// The live children of `node`, the slots of a `List` in the order of its rows. It allocates only
/// when the two orders differ.
///
/// # Safety
/// `node` and its children must be live.
#[inline]
pub unsafe fn reading_order(node: &Node) -> Cow<'_, [*mut Node]> {
    // Most nodes are leaves. They must not pay for the question whether they are a list.
    if node.children.len() < 2 {
        return Cow::Borrowed(&node.children);
    }
    order_slots(node)
}

unsafe fn order_slots(node: &Node) -> Cow<'_, [*mut Node]> {
    let children = node.children.as_slice();
    let place: unsafe fn(usize, &Node) -> Option<f64> =
        if node.effective_view_kind() == VIEW_KIND_LIST {
            bound_row
        } else if node.get_attr_exact("data-bake-virtual").is_some() {
            placed_slot
        } else {
            return Cow::Borrowed(children);
        };
    let at = |i: usize| unsafe { place(i, &*children[i]) };
    let mut last = f64::NEG_INFINITY;
    let sorted = (0..children.len()).filter_map(at).all(|place| {
        let follows = last <= place;
        last = place;
        follows
    });
    if sorted {
        return Cow::Borrowed(children);
    }
    // Only the slots change places among themselves.
    let mut slots: Vec<(f64, usize)> = (0..children.len())
        .filter_map(|i| Some((at(i)?, i)))
        .collect();
    let holes: Vec<usize> = slots.iter().map(|&(_, i)| i).collect();
    slots.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut out = children.to_vec();
    for (hole, (_, i)) in holes.into_iter().zip(slots) {
        out[hole] = children[i];
    }
    Cow::Owned(out)
}

/// A list with its own height: the host tells the row of each slot. Before it does, slot `i` shows
/// row `i`. A free slot shows none.
unsafe fn bound_row(index: usize, slot: &Node) -> Option<f64> {
    match slot.list_slot_binding {
        ListSlotBinding::Bound { row, .. } => Some(row as f64),
        ListSlotBinding::Default => Some(index as f64),
        ListSlotBinding::Unbound => None,
    }
}

/// A list that scrolls with its page puts each slot at the place of its row.
unsafe fn placed_slot(_: usize, slot: &Node) -> Option<f64> {
    slot.get_attr_exact("data-bake-slot")?;
    Some(slot.applied.frame?.y.into())
}
