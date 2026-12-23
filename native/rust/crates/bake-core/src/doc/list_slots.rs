//! Which rows the slots of a `<List>` show now, for a JS runtime that starts late.
use super::*;

/// The payload of a `bind` event: the slot in the high part, the row in the low 24 bits.
pub fn list_bind_payload(slot: usize, row: usize) -> f64 {
    slot as f64 * 16_777_216. + row as f64
}

impl DocCore {
    /// The slots that left their first row, as `(list id, slot index)` in a fixed order. JS mounts with
    /// row `i` in slot `i`, as the `.baked` frame does, so it already knows every other slot.
    pub unsafe fn rebound_list_slots(&self) -> Vec<(u64, usize)> {
        let mut out = Vec::new();
        for &list in &self.nodes {
            if (*list).kind == Tag::List && self.is_connected(list) {
                let id = u64::from((*list).layout_id);
                let slots = 0..(*list).children.len();
                out.extend(slots.filter(|&slot| self.rebound_row(list, slot).is_some()).map(|slot| (id, slot)));
            }
        }
        out.sort_unstable();
        out
    }

    /// The row `slot` of `list` shows, unless it is the row the slot started with.
    pub unsafe fn rebound_row(&self, list: *const Node, slot: usize) -> Option<usize> {
        let child = *(&(*list).children).get(slot)?;
        let row = (*child).list_slot_row()? as usize;
        (row != slot).then_some(row)
    }
}
