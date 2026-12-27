//! Where the content of a scroll container starts (CSS Overflow 3 §3.3). In a right-to-left one that is its right end, and
//! the content that does not fit lies left of the box. A native scroll view has no place there: its offsets count from
//! 0 at the left. So the content is moved right by its overflow, and the box starts at that offset. `limit_scroll` keeps
//! the way from the start when the content changes. Only the app sees `scrollLeft`, from 0 to minus the range.
use super::*;

impl DocCore {
    /// How far the content of `container` is moved right, in device pixels, by the layout that ran last. Zero for what
    /// does not scroll, and for a List: its rows have their places from the host.
    pub(super) unsafe fn content_shift(&self, container: *const Node) -> f64 {
        if self.starts_right(container) { self.layout.overflow_before((*container).layout_id) } else { 0. }
    }

    /// Whether the content of `container` starts at its right end, as the last layout has it, also when all of it fits.
    /// The layout does not say it of a page, whose `overflow` is `visible` there.
    pub(super) unsafe fn starts_right(&self, container: *const Node) -> bool {
        let n = &*container;
        if n.is_root {
            n.computed.inherited.direction == 1
        } else {
            n.effective_view_kind() == VIEW_KIND_SCROLL && self.layout.starts_right(n.layout_id)
        }
    }

    /// The box whose content holds `node`: its parent, or its containing block.
    unsafe fn holder_of(node: *const Node) -> *const Node {
        match (*node).computed.position {
            position @ (POSITION_ABSOLUTE | POSITION_FIXED) => containing_block_of(node, position),
            _ => (*node).parent,
        }
    }

    /// How far `node` is moved with the content that holds it.
    pub(super) unsafe fn shift_of(&self, node: *const Node) -> f64 {
        let position = (*node).computed.position;
        let holder = Self::holder_of(node);
        if holder.is_null() || (*holder).is_root && position == POSITION_FIXED {
            return 0.;
        }
        self.content_shift(holder)
    }

    /// How much further `node` is moved than its parent. What lies between it and its holder is moved too.
    pub(super) unsafe fn shift_in_parent(&self, node: *const Node) -> f64 {
        let holder = Self::holder_of(node);
        let mut shift = self.shift_of(node);
        let mut between: *const Node = (*node).parent;
        while !between.is_null() && between != holder {
            shift -= self.shift_of(between);
            between = Self::holder_of(between);
        }
        shift
    }

    /// `scrollLeft` of a live `node` for an offset `x` of its host: the one place where an offset goes to the app. The other
    /// way is `scroll_to`.
    pub unsafe fn scroll_left(&self, node: *const Node, x: f32) -> f32 {
        (*node).scroll_left_of(x, 1. / self.dpr)
    }

    /// `scrollLeft` at the end of the content of a live `node` with this `range`, see `node_scroll_metrics`.
    pub unsafe fn scroll_left_end(&self, node: *const Node, range: f32) -> f32 {
        if self.content_shift(node) > 0. { -range } else { range }
    }
}
