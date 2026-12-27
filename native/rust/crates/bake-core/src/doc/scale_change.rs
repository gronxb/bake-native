//! What the document keeps from a layout and is right only at the scale of the screen it was made for.
use super::*;

impl DocCore {
    /// Call when the commit is the first one at another scale. `pixel` is a device pixel of the old one. What a layout
    /// makes again anyway needs nothing here: every node is dirty, and its measurements are gone.
    pub(super) unsafe fn drop_old_scale(&mut self, pixel: f32) {
        let mut nodes = vec![self.root];
        while let Some(node) = nodes.pop() {
            let n = &mut *node;
            // The widths of words, as in a new document.
            n.narrow_below.set(0.);
            n.unbroken_from.set(f32::INFINITY);
            // The document has the inline boxes without rounding, so they look unchanged. The host has the rounded ones.
            if n.paragraph.as_ref().is_some_and(|p| !p.box_paint.is_empty()) {
                n.applied.visual = None;
            }
            n.scroll_limit = (
                accepted(n.scroll_x, n.scroll_limit.0.abs(), pixel).copysign(n.scroll_limit.0),
                accepted(n.scroll_y, n.scroll_limit.1, pixel),
            );
            nodes.extend(n.children.iter().copied().filter(|child| !child.is_null()));
        }
    }
}

/// The limit of one axis with the end that the host rounded to pixels of the old scale. So `limit_scroll` still knows
/// this offset as the end, also when the box is hidden until much later.
fn accepted(offset: f32, limit: f32, pixel: f32) -> f32 {
    if (limit..=limit + pixel).contains(&offset) { offset } else { limit }
}

#[cfg(test)]
mod tests {
    use super::accepted;

    #[test]
    fn only_the_rounded_end_moves_the_limit() {
        assert_eq!(accepted(151., 150.6, 1.), 151.);
        for offset in [-30., 0., 100., 150.6, 151.7, 180.] {
            assert_eq!(accepted(offset, 150.6, 1.), 150.6, "{offset}");
        }
        assert_eq!(accepted(0., f32::INFINITY, 1.), f32::INFINITY, "before the first layout");
    }
}
