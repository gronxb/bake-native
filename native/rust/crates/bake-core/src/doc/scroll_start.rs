//! Where the content of a scroll container starts (CSS Overflow 3 §3.3). In a right-to-left one that is its right end, and
//! the content that does not fit lies left of the box. With `column-reverse` it is the lower end, and that content lies
//! above. A native scroll view has no place there: its offsets count from 0 at the left and at the top. So the content is
//! moved right or down by its overflow, and the box starts at that offset. `limit_scroll` keeps the way from the start when
//! the content changes. Only the app sees `scrollLeft` and `scrollTop`, from 0 to minus the range.
use super::computed_style::clipped_axes;
use super::*;

/// Whose content starts at its right or lower end, so that an offset of the host is not what the app reads. C++ reads it
/// before each event, see `bake_jsi_doc.h`.
#[repr(C)]
#[derive(Default)]
pub struct StartsAtAnEnd {
    /// The page has done so since the last layout.
    pub page: bool,
    /// Some other box did so in this document once.
    pub a_box: bool,
}

impl StartsAtAnEnd {
    pub(super) fn note(&mut self, is_root: bool, limit: (f32, f32)) {
        let at_an_end = limit.0 < 0. || limit.1 < 0.;
        if is_root { self.page = at_an_end } else { self.a_box |= at_an_end }
    }
}

impl DocCore {
    /// How far the content of `container` is moved right and down, in device pixels, by the layout that ran last. Zero for
    /// what does not scroll, and for a List: its rows have their places from the host.
    pub(super) unsafe fn content_shift(&self, container: *const Node) -> (f64, f64) {
        let (right, low) = self.starts_at_end(container);
        if !right && !low {
            return (0., 0.);
        }
        if (*container).is_root {
            return (self.page_start(), 0.);
        }
        let (left, above) = self.layout.overflow_before((*container).layout_id);
        (if right { left } else { 0. }, if low { above } else { 0. })
    }

    /// Whether the content of `container` starts at its right end and at its lower end, as the last layout has it, also
    /// when all of it fits. The layout does not say it of a page, whose `overflow` is `visible` there. A page never
    /// starts at its lower end.
    pub(super) unsafe fn starts_at_end(&self, container: *const Node) -> (bool, bool) {
        let n = &*container;
        if n.is_root {
            (n.computed.inherited.direction == 1, false)
        } else if n.effective_view_kind() == VIEW_KIND_SCROLL {
            // A clipped axis has no range. What runs out at its start is cut, and the content stays at its place.
            let (clipped, (right, low)) = (clipped_axes(n), self.layout.starts_at_end(n.layout_id));
            (right && !clipped.0, low && !clipped.1)
        } else {
            (false, false)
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
    pub(super) unsafe fn shift_of(&self, node: *const Node) -> (f64, f64) {
        let position = (*node).computed.position;
        let holder = Self::holder_of(node);
        if holder.is_null() || (*holder).is_root && position == POSITION_FIXED && !(*holder).page_holds_fixed {
            return (0., 0.);
        }
        self.content_shift(holder)
    }

    /// How much further `node` is moved than its parent. What lies between it and its holder is moved too.
    pub(super) unsafe fn shift_in_parent(&self, node: *const Node) -> (f64, f64) {
        let holder = Self::holder_of(node);
        let mut shift = self.shift_of(node);
        let mut between: *const Node = (*node).parent;
        while !between.is_null() && between != holder {
            let of_it = self.shift_of(between);
            shift = (shift.0 - of_it.0, shift.1 - of_it.1);
            between = Self::holder_of(between);
        }
        shift
    }

    /// `scrollLeft` and `scrollTop` of a live `node` for an offset of its host: the one place where an offset goes to the
    /// app. The other way is `scroll_to`.
    pub unsafe fn scroll_from_start(&self, node: *const Node, offset: (f32, f32)) -> (f32, f32) {
        (*node).scroll_from_start(offset, 1. / self.dpr)
    }

    /// `scrollLeft` and `scrollTop` at the end of the content of a live `node` with this `range`, see
    /// `node_scroll_metrics`.
    pub unsafe fn scroll_end(&self, node: *const Node, range: (f32, f32)) -> (f32, f32) {
        let shift = self.content_shift(node);
        (if shift.0 > 0. { -range.0 } else { range.0 }, if shift.1 > 0. { -range.1 } else { range.1 })
    }
}
