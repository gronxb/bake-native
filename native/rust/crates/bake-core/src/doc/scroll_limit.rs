//! After a layout the offset of a scroll view and of the page lies between 0 and content minus box (CSSOM View §4.5).
//! Only a layout that changes this limit can move it, and only an offset that was inside before. One that
//! was outside belongs to the overscroll of the host, which ends it by itself.
use super::*;

/// The offset after the limit of one axis went from `old` to `new`. A host rounds its offset to device
/// pixels, so up to `pixel` past the old limit still counts as its end.
fn limited(offset: f32, old: f32, new: f32, pixel: f32) -> f32 {
    if (0.0..=old + pixel).contains(&offset) { offset.min(new) } else { offset }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Call when the children of the scroll view have the boxes of the layout that ran.
    pub(super) unsafe fn limit_scroll(&mut self, node: *mut Node) {
        let (_, mut new) = self.layout.scroll_metrics((*node).layout_id);
        if (*node).is_root {
            // The hosts scroll the page by this height.
            let height = self.content_height();
            if height != self.page_height && !(*node).view.is_null() {
                self.page_height = height;
                self.host.set_page_height(H::view_from_raw((*node).view), height);
            }
            new.1 = (height - self.viewport_h).max(0.);
            // A right-to-left page overflows to the left. The layout does not count that as a range.
            if (*node).computed.inherited.direction == 1 {
                new.0 = self.root_rtl_shift;
            }
        }
        let old = std::mem::replace(&mut (*node).scroll_limit, new);
        if new == old {
            return;
        }
        let from = ((*node).scroll_x, (*node).scroll_y);
        let pixel = 1.0 / self.dpr;
        let to = (limited(from.0, old.0, new.0, pixel), limited(from.1, old.1, new.1, pixel));
        if to == from {
            return;
        }
        self.move_scroll(node, to.0, to.1);
    }

    /// Call at the end of a commit. The host gets each scroll view that the commit moved once, at its last offset.
    pub(super) unsafe fn tell_scroll_moves(&mut self) {
        while let Some(node) = self.scroll_moves.pop() {
            self.tell_scroll(node, false);
            self.note_unreported_scroll(node);
        }
    }

    pub(super) unsafe fn note_unreported_scroll(&mut self, node: *mut Node) {
        let id = u64::from((*node).layout_id);
        if !H::REPORTS_SET_SCROLL && !self.unreported_scrolls.contains(&id) {
            self.unreported_scrolls.push(id);
        }
    }
}

impl DocCore {
    /// Moves a scroll view inside a commit. `tell_scroll_moves` tells the host.
    pub(super) unsafe fn move_scroll(&mut self, node: *mut Node, x: f32, y: f32) {
        self.set_scroll_offset(node, x, y);
        if !self.scroll_moves.contains(&node) {
            self.scroll_moves.push(node);
        }
    }

    /// Call when `direction` of the node turns. A scroll container stands at its start then, and keeps its vertical offset
    /// (Chromium 159.0.8154.6). The start of a right-to-left page is its right end: the layout of this commit moves it on
    /// from the old start to the new one.
    pub(super) unsafe fn scroll_to_start(&mut self, node: *mut Node) {
        let start = if (*node).is_root { self.root_rtl_shift } else { 0. };
        if (*node).scroll_x == start {
            return;
        }
        if (*node).is_root || (*node).is_scroll_container() {
            self.move_scroll(node, start, (*node).scroll_y);
        } else {
            // It scrolls no more, so its host view cannot.
            self.set_scroll_offset(node, start, (*node).scroll_y);
        }
    }

    /// The scroll views that commits moved since the last call. Only a host without `REPORTS_SET_SCROLL`
    /// gets any, and sends their `scroll` events.
    pub fn take_unreported_scrolls(&mut self) -> Vec<u64> {
        std::mem::take(&mut self.unreported_scrolls)
    }
}

#[cfg(test)]
mod tests {
    use super::limited;

    #[test]
    fn only_an_offset_from_inside_moves_and_only_to_the_new_limit() {
        for old in [0., 150., 300.] {
            for new in [0., 100., 150., 400.] {
                for offset in [0., 50., 150., 300.] {
                    let expected = if offset <= old && offset > new { new } else { offset };
                    assert_eq!(limited(offset, old, new, 0.), expected, "{offset}: {old} to {new}");
                }
                for outside in [-300., -0.1, old + 1.1, old + 300.] {
                    assert_eq!(limited(outside, old, new, 1.), outside, "{outside}: {old} to {new}");
                }
            }
        }
    }

    #[test]
    fn the_end_of_a_host_that_rounds_to_pixels_is_no_overscroll() {
        let pixel = 1. / 2.625;
        assert_eq!(limited(394. / 2.625, 150., 50., pixel), 50.);
        assert_eq!(limited(394. / 2.625, 150., 200., pixel), 394. / 2.625);
    }
}
