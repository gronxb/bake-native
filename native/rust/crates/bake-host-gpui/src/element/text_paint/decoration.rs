//! The lines of `text-decoration`. The core computes them, both text painters draw them.
use gpui::{BorderStyle, Bounds, Corners, Edges, Hsla, Pixels, Window, point, px, quad, size};

/// One painted line of text: its left edge, baseline and advance in CSS px, and the font that placed the baseline.
pub(super) struct DecoratedLine {
    pub x: f32,
    pub width: f32,
    pub baseline: f32,
    pub font_size: f32,
    /// Rounded to a device px, as for the baseline.
    pub ascent: f32,
}

impl DecoratedLine {
    pub fn paint_underline(&self, offset: Option<f32>, color: Hsla, window: &mut Window) {
        let rect = bake_core::text_extras::compute_underline_rect(self.baseline, self.font_size, offset);
        self.paint(rect, color, window);
    }

    pub fn paint_line_through(&self, color: Hsla, window: &mut Window) {
        self.paint(self.line_through(), color, window);
    }

    fn line_through(&self) -> (f32, f32) {
        bake_core::text_extras::compute_line_through_rect(self.baseline, self.font_size, self.ascent)
    }

    fn bounds(&self, (top, thickness): (f32, f32)) -> Option<Bounds<Pixels>> {
        (self.width > 0.5).then(|| Bounds::new(point(px(self.x), px(top)), size(px(self.width), px(thickness))))
    }

    fn paint(&self, rect: (f32, f32), color: Hsla, window: &mut Window) {
        let Some(bounds) = self.bounds(rect) else { return };
        window.paint_quad(quad(
            bounds,
            Corners::all(px(0.0)),
            color,
            Edges::all(px(0.0)),
            gpui::transparent_black(),
            BorderStyle::Solid,
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_line_through_covers_the_text_where_the_core_puts_it() {
        let line = DecoratedLine { x: 12.5, width: 80.25, baseline: 100.0, font_size: 40.0, ascent: 46.0 };
        let want = Bounds::new(point(px(12.5), px(83.0)), size(px(80.25), px(4.0)));
        assert_eq!(line.bounds(line.line_through()), Some(want));
    }

    #[test]
    fn a_text_without_width_has_no_line() {
        let line = DecoratedLine { x: 0.0, width: 0.5, baseline: 100.0, font_size: 40.0, ascent: 46.0 };
        assert_eq!(line.bounds(line.line_through()), None);
    }
}
