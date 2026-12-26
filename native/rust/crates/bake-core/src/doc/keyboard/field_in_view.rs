//! Keeps the focused field in view when a plain scroll view gets shorter above the on-screen keyboard.
//! Only a field that showed is followed, each scroll view moves as little as it can, and nothing scrolls
//! back. Chromium does it for the keyboard too, and not for a box that gets shorter without one.
use super::*;
use crate::paint_order::host_parent;

/// A field that showed before a layout.
pub(in crate::doc) struct FieldInView {
    field: *mut Node,
    /// The height that all scroll views around the field left it.
    height: f32,
}

/// The scroll views that move `node`, from the inside out.
unsafe fn scrollers(node: *mut Node) -> impl Iterator<Item = *mut Node> {
    let up = |n: *mut Node| Some(host_parent(n)).filter(|p| !p.is_null());
    std::iter::successors(up(node), move |&n| up(n)).filter(|&n| (*n).effective_view_kind() == VIEW_KIND_SCROLL)
}

impl DocCore {
    /// The upper and the lower edge of what all scroll views around `field` show.
    unsafe fn window_of(&self, field: *mut Node) -> (f32, f32) {
        scrollers(field).fold((f32::NEG_INFINITY, f32::INFINITY), |(top, bottom), scroller| {
            let port = self.node_rect(scroller);
            (top.max(port.y), bottom.min(port.y + port.h))
        })
    }

    /// Call before a layout. `None` without a keyboard, or when there is no field to keep.
    pub(in crate::doc) unsafe fn field_in_view(&self) -> Option<FieldInView> {
        let field = self.input.focused;
        if !self.keyboard.frame.visible || self.keyboard.hiding || field.is_null()
            || !matches!((*field).effective_view_kind(), VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)
        {
            return None;
        }
        let (top, bottom) = self.window_of(field);
        let rect = self.node_rect(field);
        let height = bottom - top;
        (height.is_finite() && rect.y < bottom && rect.y + rect.h > top).then_some(FieldInView { field, height })
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call after the layout, in the same commit. A field that is taller than a scroll view stays with the
    /// host, which knows its caret.
    pub(in crate::doc) unsafe fn keep_in_view(&mut self, FieldInView { field, height }: FieldInView) {
        // A focused node is live. The layout may have taken the focus.
        if self.input.focused != field {
            return;
        }
        let (top, bottom) = self.window_of(field);
        if bottom - top > height - 0.5 {
            return;
        }
        for scroller in scrollers(field) {
            let (rect, port) = (self.node_rect(field), self.node_rect(scroller));
            // A `KeyboardAwareScrollView` scrolls by itself, with its own clearance.
            if rect.h > port.h || self.keyboard.scrolls(scroller) {
                continue;
            }
            let delta = reveal_delta(rect.y, rect.y + rect.h, port.y, port.y + port.h, f32::INFINITY, 0.);
            if delta != 0. {
                let (_, (_, max)) = self.node_scroll_metrics(scroller);
                let y = ((*scroller).scroll_y + delta).clamp(0.0, max);
                self.move_scroll(scroller, (*scroller).scroll_x, y);
            }
        }
    }
}
