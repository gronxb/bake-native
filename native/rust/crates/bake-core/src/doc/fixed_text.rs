//! A new text in a box of fixed width and height keeps the last layout, unless it runs out of the box by another amount
//! than the text before it: what runs out is in the scroll range, the sticky limit and the height of what is around it.
use super::text_measure::measurer;
use super::*;
use std::cell::RefCell;

impl DocCore {
    /// Whether the size of `node` does not depend on its text. Not for a text in a line: that one has no size of its
    /// own, and its paragraph draws it.
    unsafe fn has_fixed_box(&self, node: *const Node) -> bool {
        let n = &*node;
        matches!(n.computed.width, Dim::Point(_) | Dim::Percent(_))
            && matches!(n.computed.height, Dim::Point(_))
            && n.applied.place.is_some()
            && n.dirty & DIRTY_LAYOUT == 0
    }
}

/// Whether layout measures the text of `node`. The size of a control comes from what it is.
unsafe fn sized_by_text(node: *const Node) -> bool {
    let n = &*node;
    n.control.is_none()
        && match n.effective_view_kind() {
            VIEW_KIND_TEXT => true,
            VIEW_KIND_VIEW | VIEW_KIND_SCROLL => n.children.is_empty(),
            _ => false,
        }
}

/// Whether `node` or a box around it has `display: none`. Such a box has no size, and showing it lays it out.
unsafe fn is_not_shown(mut node: *const Node) -> bool {
    while !node.is_null() {
        if (*node).computed.display == DISPLAY_NONE {
            return true;
        }
        node = (*node).parent;
    }
    false
}

impl<H: NativeHostConfig> Doc<H> {
    /// Whether the last layout is also that of the text that `node` has now. The one measurement goes to the cache that
    /// a layout asks, so a text that needs one is not measured again.
    pub(super) unsafe fn text_keeps_layout(&mut self, node: *mut Node) -> bool {
        if !self.has_fixed_box(node) {
            return false;
        }
        let id = (*node).layout_id;
        if self.layout_dirty() {
            // The layout that runs anyway measures the new text.
            self.layout.mark_dirty(id);
            return true;
        }
        if !sized_by_text(node) || (self.layout.has_no_size(id) && is_not_shown(node)) {
            return true;
        }
        if (*node).paragraph.is_some() || !(*node).children.is_empty() {
            return false;
        }
        let width = MeasureWidth::Definite(self.layout.leaf_width(id));
        let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
        let content = measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(node, width);
        self.layout.runs_out_alike(id, content)
    }
}
