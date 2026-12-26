//! What a new content does to a leaf whose size does not come from its content: nothing, unless it runs out of the box
//! by another amount than the content of the last layout. That amount is in the scroll range of every box around it
//! (CSS Overflow 3 §2.2).
use super::*;
use taffy::style::CoreStyle;

impl TaffyLayout {
    /// The width that the last layout measured the content of `id` at, with the same bits.
    pub(crate) fn leaf_width(&self, id: LayoutNodeId) -> f32 {
        self.tree.layout(id).map_or(0.0, |l| {
            let left = l.padding.left + l.border.left;
            let right = l.padding.right + l.border.right + l.scrollbar_size.width;
            self.grid.css((l.size.width - (left + right)).max(0.0))
        })
    }

    pub(crate) fn has_no_size(&self, id: LayoutNodeId) -> bool {
        self.tree.layout(id).is_ok_and(|l| l.size.width == 0.0 && l.size.height == 0.0)
    }

    /// The height of the content of `id` in the last layout.
    pub(crate) fn leaf_content_height(&self, id: LayoutNodeId) -> f32 {
        self.tree.layout(id).map_or(0.0, |l| {
            let end = if self.scrolls(id) { l.padding.bottom } else { 0.0 };
            self.grid.css((l.scrollable_overflow_rect.bottom() - l.padding.top - end).max(0.0))
        })
    }

    /// Whether the box is a scroll container (CSS Overflow 3 §3.1).
    pub(crate) fn scrolls(&self, id: LayoutNodeId) -> bool {
        self.tree.style(id).is_ok_and(|style| {
            let overflow = style.overflow();
            overflow.x.is_scroll_container() || overflow.y.is_scroll_container()
        })
    }

    /// Whether no scroll range can change when the content of `id` gets up to `height` high (`None`: not known) and no
    /// wider than its box: it ends inside the next box around it that scrolls, as the content before it did, or above
    /// the end of what that box holds without it. `sticks`: whether something in that page, given by its id, reads the
    /// end of what runs out. Asks the last layout only. False where this is not certain.
    pub(crate) fn ends_inside(&self, id: LayoutNodeId, height: Option<f32>, sticks: impl Fn(LayoutNodeId) -> bool) -> bool {
        let old = self.leaf_content_height(id);
        let Ok(own) = self.tree.layout(id) else { return false };
        if own.size.height <= 0.0 || !self.runs_out_alike(id, (0.0, old)) {
            return false;
        }
        let fitted = self.runs_out_alike(id, (0.0, 0.0));
        let mut end = own.border.top + own.padding.top + height.map_or(f32::INFINITY, |height| self.grid.measured(height.max(old)));
        let mut inner = id;
        loop {
            // What runs out of a placed box belongs to its containing block, which is not always the next box.
            if self.tree.style(inner).is_ok_and(|style| style.position.is_out_of_flow()) {
                return false;
            }
            let Some(outer) = self.tree.parent(inner) else { return false };
            let (Ok(l), Ok(m)) = (self.tree.layout(outer), self.tree.layout(inner)) else { return false };
            end += m.location.y;
            let is_page = self.tree.parent(outer).is_none();
            if is_page || self.scrolls(outer) {
                let end = end - l.border.top;
                // When the old content ran out, what the box holds can end where that one did.
                let held = if fitted { l.scrollable_overflow_rect.bottom() } else { 0.0 };
                // What a scroll box holds never ends above its own end.
                let room = l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height;
                return end <= held || if is_page {
                    page_ends_with_boxes(m) && (end <= room || !sticks(outer))
                } else {
                    end <= room
                };
            }
            inner = outer;
        }
    }

    /// Whether content of the size `(w, h)`, measured at [`Self::leaf_width`], runs out of the box of `id` just as far
    /// as the content of the last layout. Two contents that fit do.
    pub(crate) fn runs_out_alike(&self, id: LayoutNodeId, (w, h): (f32, f32)) -> bool {
        let (Ok(l), Ok(style)) = (self.tree.layout(id), self.tree.style(id)) else { return false };
        // The end padding of a scroll container is a part of what it scrolls.
        let scrolls = self.scrolls(id);
        let end = |start: f32, size: f32, padding: f32| start + size + if scrolls { padding } else { 0.0 };
        let (before, after) = if style.direction().is_rtl() {
            (l.padding.right, l.padding.left)
        } else {
            (l.padding.left, l.padding.right)
        };
        // A text that fills its line has the width it got.
        let width = if w == self.leaf_width(id) {
            l.size.width - (l.padding.left + l.border.left) - (l.padding.right + l.border.right + l.scrollbar_size.width)
        } else {
            self.grid.measured(w)
        };
        let room_w = l.size.width - l.border.left - l.border.right - l.scrollbar_size.width;
        let room_h = l.size.height - l.border.top - l.border.bottom - l.scrollbar_size.height;
        let old = l.scrollable_overflow_rect;
        let alike = |new: f32, old: f32, room: f32| {
            let out = |end: f32| (end - room.max(0.0)).max(0.0);
            (out(new) - out(old)).abs() <= NOISE
        };
        // From right to left it runs out to the left, below 0.
        alike(end(before, width, after), old.right() - old.left().min(0.0), room_w)
            && alike(end(l.padding.top, self.grid.measured(h), l.padding.bottom), old.bottom(), room_h)
    }
}

/// Whether what runs out of a box is not in the height of the page, which is the only place that decides this. See
/// `DocCore::content_height`: it takes the end of the lowest box in the page, here `one` of them, and what runs out only
/// when no box has a height. A page that counts what runs out always has to answer `false`.
fn page_ends_with_boxes(one: &taffy::Layout) -> bool {
    one.location.y + one.size.height > 0.0
}

/// Device pixels: far below one unit of layout (1/64), and above what the sums of `f32` lose.
const NOISE: f32 = 1.0 / 1024.0;

#[cfg(test)]
mod tests {
    use super::*;
    use taffy::prelude::{LengthPercentage, Rect};
    use taffy::{geometry::Point, style::{Direction, Overflow}};

    /// A box of 100 x 20 with 5 px of padding on each side, whose content was `old` in the last layout.
    fn laid_out(old: (f32, f32), overflow: Overflow, direction: Direction) -> (TaffyLayout, LayoutNodeId) {
        let mut layout = TaffyLayout::new();
        let side = LengthPercentage::length(5.);
        let style = Style {
            size: Size { width: Dimension::length(100.), height: Dimension::length(20.) },
            padding: Rect { left: side, right: side, top: LengthPercentage::length(0.), bottom: LengthPercentage::length(0.) },
            overflow: Point { x: overflow, y: overflow },
            box_sizing: taffy::BoxSizing::BorderBox,
            direction,
            ..Style::default()
        };
        let id = layout.tree.new_leaf_with_context(style, std::ptr::null_mut()).unwrap();
        let space = Size { width: AvailableSpace::MaxContent, height: AvailableSpace::MaxContent };
        let _ = layout.tree.compute_layout_with_measure(id, space, |inputs, _, _, style| {
            taffy::compute_leaf_layout(inputs, style, taffy::resolve_length_percentage_calc, |_, _| Size {
                width: old.0,
                height: old.1,
            })
        });
        (layout, id)
    }

    #[test]
    fn only_what_runs_out_counts() {
        for direction in [Direction::Ltr, Direction::Rtl] {
            for overflow in [Overflow::Visible, Overflow::Hidden] {
                let (layout, id) = laid_out((30., 20.), overflow, direction);
                assert_eq!(layout.leaf_width(id), 90.);
                for (new, alike) in [
                    ((90., 20.), true),
                    ((0., 0.), true),
                    ((90., 21.), false),
                    ((101., 20.), false),
                ] {
                    assert_eq!(layout.runs_out_alike(id, new), alike, "{direction:?} {overflow:?} {new:?}");
                }
                let (layout, id) = laid_out((120., 60.), overflow, direction);
                for (new, alike) in [((120., 60.), true), ((120., 40.), false), ((110., 60.), false), ((10., 10.), false)] {
                    assert_eq!(layout.runs_out_alike(id, new), alike, "{direction:?} {overflow:?} {new:?} after a larger one");
                }
            }
        }
    }
}
