//! The open native `<BottomSheet>`: a `<dialog open>` the platform presents in a surface of its own.
//!
//! `open_sheet` is the only answer to "which node is it" for layout, style, paint and the hosts. It is
//! resolved when a candidate opens, closes or leaves the document and once per commit after restyle,
//! so a document without a sheet pays one empty check and never walks the tree.
use super::*;

/// `<dialog open>` nodes, connected or not, and the one the platform presents.
#[derive(Default)]
pub(super) struct OpenSheets {
    candidates: Vec<*mut Node>,
    presented: *mut Node,
}

impl OpenSheets {
    /// Forget a node that leaves the document. The commit that follows finds the next sheet.
    pub(super) fn forget(&mut self, node: *mut Node) {
        if self.candidates.is_empty() {
            return;
        }
        self.candidates.retain(|&n| n != node);
        if self.presented == node {
            self.presented = std::ptr::null_mut();
        }
    }
}

/// A non-modal open dialog. Explicit layers (`data-bake-level`) belong to the overlay stack.
unsafe fn is_candidate(node: *const Node) -> bool {
    let n = &*node;
    n.kind == Tag::Modal
        && n.get_attr("open").is_some()
        && n.get_attr("data-bake-level").is_none()
        && !n.element_state.contains(bake_css::ElementState::MODAL)
}

/// Child positions from the root to `node`, or `None` when it is detached or not shown.
/// Paths compare in document order.
unsafe fn shown_path(root: *mut Node, node: *mut Node) -> Option<Vec<usize>> {
    if (*node).computed.is_hidden() {
        return None;
    }
    let mut path = Vec::new();
    let mut at = node;
    while at != root {
        if (*at).removed || (*at).computed.display == crate::tags::DISPLAY_NONE {
            return None;
        }
        let parent = (*at).parent;
        if parent.is_null() {
            return None;
        }
        path.push((*parent).children.iter().position(|&c| c == at)?);
        at = parent;
    }
    path.reverse();
    Some(path)
}

impl DocCore {
    /// The open native sheet: the last one in document order that is connected and shown, or null.
    #[inline]
    pub fn open_sheet(&self) -> *mut Node {
        self.open_sheets.presented
    }

    /// Host view of the open native sheet, or null.
    pub fn open_sheet_view(&self) -> *mut c_void {
        unsafe { self.open_sheet().as_ref().map_or(std::ptr::null_mut(), |n| n.view) }
    }

    /// Call when `open`, `data-bake-level` or the `:modal` state of a dialog changes.
    pub(super) unsafe fn sync_open_sheet(&mut self, node: *mut Node) {
        let candidates = &mut self.open_sheets.candidates;
        match (is_candidate(node), candidates.iter().position(|&n| n == node)) {
            (true, None) => candidates.push(node),
            (false, Some(at)) => {
                candidates.remove(at);
            }
            _ => return,
        }
        self.resolve_open_sheet();
    }

    /// Pick the sheet again after visibility or the tree changed. Returns whether it is another node.
    pub(super) unsafe fn resolve_open_sheet(&mut self) -> bool {
        let sheets = &mut self.open_sheets;
        if sheets.candidates.is_empty() && sheets.presented.is_null() {
            return false;
        }
        let next = sheets
            .candidates
            .iter()
            .filter_map(|&n| shown_path(self.root, n).map(|path| (path, n)))
            .max()
            .map_or(std::ptr::null_mut(), |(_, n)| n);
        let previous = std::mem::replace(&mut sheets.presented, next);
        if previous == next {
            return false;
        }
        if self.overlays.sheet_viewport().is_some() {
            self.mark_subtree_dirty_for_modal(previous);
            self.mark_subtree_dirty_for_modal(next);
        }
        true
    }
}
