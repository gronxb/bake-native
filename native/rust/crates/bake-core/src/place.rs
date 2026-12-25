//! Where a box is in the page. Layout works in device pixels, where `f32` adds without loss. In CSS pixels at a scale
//! such as 2.625 it does not: a box that stays while its parent moves would get other last bits. So places are added
//! up in device pixels and become CSS pixels once, here.
use crate::{doc::DocCore, layout::DeviceGrid, node::Node, tags::VIEW_KIND_LIST};

/// The place of a box in the page in device pixels, without scrolling and transforms. A row of a List starts at zero,
/// for scrolling places it, and so does a hidden box. An inline box has none: its paragraph places it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct PagePlace(f32, f32);

impl Default for PagePlace {
    fn default() -> Self {
        Self::NONE
    }
}

impl PagePlace {
    pub(crate) const NONE: Self = Self(f32::NAN, f32::NAN);
    pub const ORIGIN: Self = Self(0., 0.);

    /// The place of a box at `offset` in a parent at `self`.
    pub(crate) fn at(self, offset: (f64, f64)) -> Self {
        Self(
            (f64::from(self.0) + offset.0) as f32,
            (f64::from(self.1) + offset.1) as f32,
        )
    }

    /// Whether the box has a place. A span has none, and neither has an image that no line of its text shows.
    pub fn is_some(self) -> bool {
        !self.0.is_nan()
    }

    /// The offset of a box at `self` in a parent at `parent`. The difference of two `f32` is exact in `f64`.
    pub(crate) fn from(self, parent: Self) -> (f64, f64) {
        (
            f64::from(self.0) - f64::from(parent.0),
            f64::from(self.1) - f64::from(parent.1),
        )
    }

    /// In CSS pixels. Zero without a place.
    pub(crate) fn css(self, grid: DeviceGrid) -> (f64, f64) {
        if self.is_some() {
            (grid.exact(self.0.into()), grid.exact(self.1.into()))
        } else {
            (0., 0.)
        }
    }
}

/// The offset of `node` in its parent in device pixels, if both have a place in the page.
pub(crate) unsafe fn offset(node: *const Node) -> Option<(f64, f64)> {
    let parent = (*node).parent;
    // Rows of a List count from their own corner, and a top layer in a row from the page.
    if parent.is_null()
        || (*parent).effective_view_kind() == VIEW_KIND_LIST
        || (*node).element_state.contains(bake_css::ElementState::MODAL)
    {
        return None;
    }
    let (place, of_parent) = ((*node).applied.place, (*parent).applied.place);
    (place.is_some() && of_parent.is_some()).then(|| place.from(of_parent))
}

/// Adds up the offsets of boxes in their parents.
pub(crate) struct OffsetSum {
    device: (f64, f64),
    grid: DeviceGrid,
}

impl OffsetSum {
    pub(crate) unsafe fn new(node: *const Node) -> Self {
        let doc = (*node).doc.cast::<DocCore>();
        let grid = if doc.is_null() {
            DeviceGrid::ONE
        } else {
            (*doc).layout.grid()
        };
        Self {
            device: (0., 0.),
            grid,
        }
    }

    /// Adds the offset of `node`. One without a place in the page is given back in CSS pixels instead.
    pub(crate) unsafe fn add(&mut self, node: *const Node) -> (f32, f32) {
        if let Some((x, y)) = offset(node) {
            self.device = (self.device.0 + x, self.device.1 + y);
            return (0., 0.);
        }
        (*node).applied.frame.map_or((0., 0.), |f| (f.x, f.y))
    }

    /// The sum in CSS pixels, as JavaScript reads it. A new one starts at zero.
    pub(crate) fn take(&mut self) -> (f32, f32) {
        let (x, y) = std::mem::take(&mut self.device);
        (self.grid.exact(x) as f32, self.grid.exact(y) as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_box_that_stays_has_one_place_wherever_its_parent_is() {
        for scale in [1., 1.5, 2., 2.625, 2.75, 3., 3.5] {
            let grid = DeviceGrid::new(scale);
            let still = PagePlace::ORIGIN.at((1234. + 5. / 64., 700.));
            for unit in 0..200_000 {
                let parent = PagePlace::ORIGIN.at((f64::from(unit) / 64., f64::from(unit) / 32.));
                assert_eq!(parent.at(still.from(parent)), still, "{unit} units");
            }
            assert_ne!(
                PagePlace::ORIGIN.at((1234. + 6. / 64., 700.)).css(grid),
                still.css(grid)
            );
        }
    }

    #[test]
    fn what_has_no_place_gives_none() {
        assert!(!PagePlace::default().is_some());
        assert!(!PagePlace::NONE.at((1., 1.)).is_some());
        assert_eq!(PagePlace::NONE.css(DeviceGrid::ONE), (0., 0.));
        assert!(PagePlace::ORIGIN.is_some());
    }
}
