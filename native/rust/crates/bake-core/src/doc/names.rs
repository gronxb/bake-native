//! Who takes a name from the content of other nodes, and hears of each change of it.
use super::*;
use crate::a11y::{named_by_another, named_by_content, names_another};

unsafe fn holds_label(n: *const Node) -> bool {
    names_another(&*n) || (*n).children.iter().any(|&c| !c.is_null() && holds_label(c))
}

impl DocCore {
    /// The name that `inside` gives to the nodes around it changed. Marks each one that is named by its content,
    /// up to a node with a name of its own, which hides the change from those further out.
    ///
    /// Returns whether it marked one.
    pub(super) unsafe fn rename_outer(&mut self, inside: *const Node) -> bool {
        let mut marked = false;
        let mut found = false;
        let mut seen = true;
        let mut outer = (*inside).parent;
        while !outer.is_null() && !(*outer).is_root {
            let n = &*outer;
            // A label also chooses its control by the nodes inside it, so nothing hides a change from it.
            if names_another(n) {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                self.labels_dirty = true;
            }
            // The nearest one, and every one further out that is named by the text inside it.
            if seen
                && (n.handlers & HANDLER_PRESS != 0
                    || n.a11y.role_override.is_some()
                    || (n.a11y.heading_level != 0 && AxRole::from_node(n) == AxRole::Heading))
                && (!found || named_by_content(outer))
            {
                mark_dirty(outer, DIRTY_A11Y);
                marked = true;
                found = true;
            }
            seen &= !n.a11y.hidden && n.a11y.label.as_deref().is_none_or(|label| label.trim().is_empty());
            outer = n.parent;
        }
        marked
    }

    /// `child` comes, goes, hides or shows. `deep`: it can hold a label that was not seen on its own. React builds
    /// a subtree bottom-up, so a label in a new one was seen when it came into its own parent.
    pub(super) unsafe fn rename_by_child(&mut self, child: *const Node, deep: bool) {
        self.rename_outer(child);
        if if deep { holds_label(child) } else { names_another(&*child) } {
            self.labels_dirty = true;
        }
    }

    /// Marks every element another can name for a new accessible name.
    pub(super) unsafe fn mark_labelable_dirty(&mut self) {
        unsafe fn walk(n: *mut Node) {
            if n.is_null() || (*n).removed {
                return;
            }
            if named_by_another(&*n) {
                mark_dirty(n, DIRTY_A11Y);
            }
            (*n).children.iter().for_each(|&c| walk(c));
        }
        walk(self.root);
    }
}
