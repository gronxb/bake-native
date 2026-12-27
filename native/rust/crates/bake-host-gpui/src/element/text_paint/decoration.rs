//! The lines of `text-decoration`. The core computes them, both text painters draw them.
use bake_core::text_extras::{DecorationLines, decoration_lines};
use gpui::{BorderStyle, Bounds, Corners, Edges, Hsla, Pixels, Window, point, px, quad, size};

/// One painted line of text: its left edge, baseline and advance in CSS px, and the font that placed the baseline.
pub(super) struct DecoratedLine {
    pub x: f32,
    pub width: f32,
    pub baseline: f32,
    pub font_size: f32,
    /// Rounded to a device px, as for the baseline.
    pub ascent: f32,
    pub underline_offset: Option<f32>,
    /// Device px per CSS px.
    pub scale: f32,
}

impl DecoratedLine {
    pub fn paint_underline(&self, color: Hsla, window: &mut Window) {
        let lines = self.lines();
        self.paint(lines.underline_top, lines.thickness, color, window);
    }

    pub fn paint_line_through(&self, color: Hsla, window: &mut Window) {
        let lines = self.lines();
        self.paint(lines.line_through_top, lines.thickness, color, window);
    }

    fn lines(&self) -> DecorationLines {
        let s = self.scale;
        decoration_lines(self.baseline * s, self.font_size * s, self.ascent * s, self.underline_offset, s)
    }

    /// `top` and `thickness` are whole device px.
    fn bounds(&self, top: i32, thickness: i32) -> Option<Bounds<Pixels>> {
        let css = |device: i32| px(device as f32 / self.scale);
        (self.width > 0.5).then(|| Bounds::new(point(px(self.x), css(top)), size(px(self.width), css(thickness))))
    }

    fn paint(&self, top: i32, thickness: i32, color: Hsla, window: &mut Window) {
        let Some(bounds) = self.bounds(top, thickness) else { return };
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

    /// Bake Parity Sans at 20 px, on a screen of 2x.
    const LINE: DecoratedLine =
        DecoratedLine { x: 12.5, width: 80.25, baseline: 50.5, font_size: 20.0, ascent: 23.0, underline_offset: None, scale: 2.0 };

    #[test]
    fn both_lines_cover_the_text_where_the_core_puts_them() {
        let lines = LINE.lines();
        // The rows of Chromium from the baseline, device px: 2 and -17, both 4 thick (`text-lines.tsv`).
        assert_eq!(lines, DecorationLines { underline_top: 103, line_through_top: 84, thickness: 4 });
        let want = Bounds::new(point(px(12.5), px(42.0)), size(px(80.25), px(2.0)));
        assert_eq!(LINE.bounds(lines.line_through_top, lines.thickness), Some(want));
    }

    #[test]
    fn only_the_decoration_uses_the_exact_baseline() {
        use crate::element::geometry::{TextPlacement, text_placement};

        // The 16 px face at 1x. Its ascent is 19 and its lines start at +1 and -7 from the baseline.
        for (exact, glyph, rounded) in [(20.4921875, 20.0, 21), (20.5, 21.0, 21), (-0.5, -1.0, 0)] {
            let system = text_placement(exact - 19.0, 24.0, 19.0, 5.0, 19.0, 5.0, 1.0);
            let raster = TextPlacement::raster(exact, 1.0);
            assert_eq!(system.draw_y + 19.0, glyph + 1.0 / 1024.0);
            assert_eq!(raster.draw_y, glyph);
            for placement in [system, raster] {
                let line = DecoratedLine {
                    baseline: placement.decoration_baseline, ascent: 19.0, font_size: 16.0, scale: 1.0, ..LINE
                };
                assert_eq!(line.lines(), DecorationLines {
                    underline_top: rounded + 1, line_through_top: rounded - 7, thickness: 1,
                });
                assert_eq!(line.baseline, exact);
            }
        }
    }

    #[test]
    fn a_text_without_width_has_no_line() {
        assert_eq!(DecoratedLine { width: 0.5, ..LINE }.bounds(103, 4), None);
    }
}
