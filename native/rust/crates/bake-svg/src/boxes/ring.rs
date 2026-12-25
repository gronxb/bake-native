//! Borders and outlines: the ring between two shapes, in one color or in parts with their own colors.

use super::{BoxCanvas, Coverage, RoundedRect, div255, premul};
use crate::SvgRgba;
use crate::skia::stroke::{Cap, Join, StrokeRec, stroke_path};
use crate::skia::{FillType, Matrix, Pt, SkPath};

/// `WebCoreFloatNearlyEqual`.
fn nearly_equal(a: f32, b: f32) -> bool {
    (a - b).abs() <= f32::EPSILON
}

/// Blink's `IsSimpleDRRect`: an even ring whose inner corners are the outer ones less the width
/// is drawn as a stroked round rect.
fn simple_ring(outer: &RoundedRect, inner: &RoundedRect) -> Option<f32> {
    let (sx, sy) = (inner.rect.0 - outer.rect.0, inner.rect.1 - outer.rect.1);
    if !(sy != 0.0 && nearly_equal(sx / sy, 1.0))
        || !nearly_equal(sx, outer.rect.2 - inner.rect.2)
        || !nearly_equal(sy, outer.rect.3 - inner.rect.3)
    {
        return None;
    }
    let corner = |o: (f32, f32), i: (f32, f32)| {
        (o == (0.0, 0.0) && i == (0.0, 0.0))
            || (nearly_equal(o.0, o.1) && nearly_equal(i.0, i.1) && nearly_equal(o.0, i.0 + sx))
    };
    (0..4)
        .all(|k| corner(outer.radii[k], inner.radii[k]))
        .then_some(sx)
}

/// The area inside a border.
#[derive(Clone, Copy, Debug)]
pub enum RingHole {
    Rounded(RoundedRect),
    /// A rectangle whose corners are cut by curves that are too large to fit in it together.
    Cut { area: RoundedRect, radii: [(f32, f32); 4] },
}

/// The rounded rectangle that cuts one `corner` of `area`: as large as its radii need.
fn around_corner(area: &RoundedRect, corner: usize, (rx, ry): (f32, f32)) -> RoundedRect {
    let (left, top, right, bottom) = area.rect;
    let (w, h) = (area.width().max(rx), area.height().max(ry));
    let x = if matches!(corner, 0 | 3) { left } else { right - w };
    let y = if corner < 2 { top } else { bottom - h };
    let mut radii = [(0.0, 0.0); 4];
    radii[corner] = (rx, ry);
    RoundedRect::new(x, y, w, h, radii)
}

/// The outline of the area a part of the border paints, and its color.
#[derive(Clone, Copy, Debug)]
pub struct RingPart<'a> {
    pub outline: &'a [[f32; 2]],
    pub color: SvgRgba,
}

fn add_polygon(path: &mut SkPath, points: &[[f32; 2]]) {
    let Some((&[x, y], rest)) = points.split_first() else {
        return;
    };
    path.move_to(Pt { x, y });
    for &[x, y] in rest {
        path.line_to(Pt { x, y });
    }
    path.close();
}

impl BoxCanvas {
    /// Blink's `GraphicsContext::FillDRRect`: the ring between `outer` and `inner` (a border or
    /// an outline). An even ring is a stroked round rect, any other the even-odd `drawDRRect`.
    pub fn fill_ring(&mut self, outer: &RoundedRect, inner: &RoundedRect, color: SvgRgba) {
        if outer.is_empty() {
            return;
        }
        if inner.is_empty() {
            return self.fill_rrect(outer, color);
        }
        if let Some(width) = simple_ring(outer, inner) {
            return self.stroke_rrect(&outer.inset(width / 2.0, width / 2.0), width, color);
        }
        let mut path = SkPath::new();
        outer.add_to(&mut path);
        inner.add_to(&mut path);
        path.fill = FillType::EvenOdd;
        self.fill_path(&path, color);
    }

    /// `SkCanvas::drawRRect` with a stroke: a line of `width` along `middle`.
    pub fn stroke_rrect(&mut self, middle: &RoundedRect, width: f32, color: SvgRgba) {
        if middle.is_empty() {
            return;
        }
        let path = middle.draw_path();
        if self.hairline(&path, width, color) {
            return;
        }
        let rec = StrokeRec {
            width,
            miter_limit: 4.0,
            cap: Cap::Butt,
            join: Join::Miter,
            res_scale: self.res_scale,
        };
        self.fill_path(&stroke_path(&path, &rec), color);
    }

    /// Paints in device px, for a shape that Blink has in device px too. `paint` also gets the corner of the box:
    /// a shape has to be made at its place, not made around 0 and moved. The outline of a stroke is rounded
    /// differently around 0, and a curve that ends between two steps of the rasterizer then takes the other one.
    pub fn in_device_px(&mut self, paint: impl FnOnce(&mut Self, [f32; 2])) {
        let (matrix, res_scale) = (self.matrix, self.res_scale);
        self.matrix = Matrix { sx: 1.0, kx: 0.0, tx: 0.0, ky: 0.0, sy: 1.0, ty: 0.0 };
        self.res_scale = 1.0;
        paint(self, [matrix.tx, matrix.ty]);
        (self.matrix, self.res_scale) = (matrix, res_scale);
    }

    /// How much of each pixel a cut hole covers: the rectangle, clipped by one curve after the
    /// other as Blink does. Every curve then goes through the same steps as the outer edge.
    fn cut_coverage(&self, area: &RoundedRect, radii: &[(f32, f32); 4]) -> Option<Coverage> {
        let mut hole = self.coverage(&area.draw_path(), 0)?;
        for (corner, &radius) in radii.iter().enumerate() {
            if radius.0 > 0.0 && radius.1 > 0.0 {
                let curve = self.coverage(&around_corner(area, corner, radius).draw_path(), 0)?;
                hole.scale_by(|x, y| curve.at(x, y));
            }
        }
        Some(hole)
    }

    /// Fills the area inside a border.
    pub fn fill_hole(&mut self, hole: &RingHole, color: SvgRgba) {
        match hole {
            RingHole::Rounded(shape) => self.fill_rrect(shape, color),
            RingHole::Cut { area, radii } => {
                if let Some(coverage) = self.cut_coverage(area, radii) {
                    self.blend(&coverage, color);
                }
            }
        }
    }

    fn ring_coverage(&self, outer: &RoundedRect, hole: &RingHole) -> Option<Coverage> {
        let mut path = SkPath::new();
        outer.add_to(&mut path);
        match hole {
            RingHole::Rounded(shape) => {
                shape.add_to(&mut path);
                path.fill = FillType::EvenOdd;
                self.coverage(&path, 0)
            }
            RingHole::Cut { area, radii } => {
                let mut ring = self.coverage(&path, 0)?;
                if let Some(hole) = self.cut_coverage(area, radii) {
                    ring.scale_by(|x, y| 255 - hole.at(x, y));
                }
                Some(ring)
            }
        }
    }

    /// Paints the ring between `outer` and `hole`, each pixel in the colors of the `parts` that
    /// cover it, mixed by how much of it they cover. The ring's own edge is applied once, after
    /// that: two parts of one color show no seam, and a translucent one is not painted twice.
    pub fn fill_ring_parts(&mut self, outer: &RoundedRect, hole: &RingHole, parts: &[RingPart]) {
        let Some(ring) = self.ring_coverage(outer, hole) else { return };
        let parts: Vec<(Coverage, [u16; 4])> = parts
            .iter()
            .filter_map(|part| {
                let mut path = SkPath::new();
                add_polygon(&mut path, part.outline);
                Some((self.coverage(&path, 0)?, premul(part.color)))
            })
            .collect();
        for y in ring.top.max(0)..(ring.top + ring.height).min(self.height as i32) {
            for x in ring.left.max(0)..(ring.left + ring.width).min(self.width as i32) {
                let edge = u32::from(ring.at(x, y));
                if edge == 0 {
                    continue;
                }
                let (mut covered, mut mixed) = (0u32, [0u32; 4]);
                for (coverage, color) in &parts {
                    let share = u32::from(coverage.at(x, y));
                    covered += share;
                    for (sum, &channel) in mixed.iter_mut().zip(color) {
                        *sum += share * u32::from(channel);
                    }
                }
                if covered == 0 {
                    continue;
                }
                let src = mixed.map(|sum| {
                    let channel = (sum + covered / 2) / covered;
                    if edge == 255 {
                        channel
                    } else {
                        div255(channel * edge)
                    }
                });
                let i = (y as usize * self.width as usize + x as usize) * 4;
                for (dst, src_channel) in self.pixels[i..i + 4].iter_mut().zip(src) {
                    *dst = (src_channel + div255(u32::from(*dst) * (255 - src[3]))).min(255) as u8;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Transform;

    const RED: SvgRgba = SvgRgba {
        r: 1.0,
        g: 0.0,
        b: 0.0,
        a: 1.0,
    };
    const HALF_RED: SvgRgba = SvgRgba {
        r: 1.0,
        g: 0.0,
        b: 0.0,
        a: 0.5,
    };
    const BLUE: SvgRgba = SvgRgba {
        r: 0.0,
        g: 0.0,
        b: 1.0,
        a: 1.0,
    };

    /// A 20 px box with a 4 px border, split by the diagonal from the top left corner.
    fn painted(upper: SvgRgba, lower: SvgRgba) -> Vec<[u8; 4]> {
        let mut canvas = BoxCanvas::new(20, 20, Transform::IDENTITY, (0, 0)).unwrap();
        let outer = RoundedRect::new(0.0, 0.0, 20.0, 20.0, [(6.0, 6.0); 4]);
        let hole = RingHole::Rounded(RoundedRect::rect(4.0, 4.0, 12.0, 12.0));
        canvas.fill_ring_parts(
            &outer,
            &hole,
            &[
                RingPart {
                    outline: &[[-1.0, -1.0], [21.0, -1.0], [21.0, 21.0]],
                    color: upper,
                },
                RingPart {
                    outline: &[[-1.0, -1.0], [-1.0, 21.0], [21.0, 21.0]],
                    color: lower,
                },
            ],
        );
        canvas
            .finish()
            .data
            .chunks_exact(4)
            .map(|p| [p[0], p[1], p[2], p[3]])
            .collect()
    }

    fn at(pixels: &[[u8; 4]], x: usize, y: usize) -> [u8; 4] {
        pixels[y * 20 + x]
    }

    #[test]
    fn even_border_is_a_stroke_and_leaves_the_middle_clear() {
        let mut c = BoxCanvas::new(20, 20, Transform::IDENTITY, (0, 0)).unwrap();
        let outer = RoundedRect::new(0.0, 0.0, 20.0, 20.0, [(6.0, 6.0); 4]);
        let inner = RoundedRect::new(2.0, 2.0, 16.0, 16.0, [(4.0, 4.0); 4]);
        assert_eq!(simple_ring(&outer, &inner), Some(2.0));
        c.fill_ring(&outer, &inner, SvgRgba::new(1.0, 0.0, 0.0, 1.0));
        let alpha = |x: usize, y: usize| c.pixels[(y * 20 + x) * 4 + 3];
        assert_eq!(alpha(10, 0), 255);
        assert_eq!(alpha(10, 10), 0);
    }

    #[test]
    fn device_px_have_the_corner_of_the_box_and_only_inside() {
        let at_2x = Transform::new(2.0, 0.0, 0.0, 2.0, 3.0, 4.0);
        let mut canvas = BoxCanvas::new(20, 20, at_2x, (0, 0)).unwrap();
        canvas.in_device_px(|canvas, [x, y]| canvas.fill_rrect(&RoundedRect::rect(x, y, 1.0, 1.0), RED));
        canvas.fill_rrect(&RoundedRect::rect(4.0, 4.0, 1.0, 1.0), RED);
        let painted: Vec<(usize, usize)> = (0..400)
            .filter(|i| canvas.pixels[i * 4 + 3] == 255)
            .map(|i| (i % 20, i / 20))
            .collect();
        assert_eq!(painted, [(3, 4), (11, 12), (12, 12), (11, 13), (12, 13)]);
    }

    #[test]
    fn each_part_paints_its_own_side_and_the_line_between_them_is_a_mix() {
        let pixels = painted(RED, BLUE);
        assert_eq!(at(&pixels, 10, 1), [255, 0, 0, 255]);
        assert_eq!(at(&pixels, 1, 10), [0, 0, 255, 255]);
        assert_eq!(at(&pixels, 10, 10), [0; 4], "the hole");
        assert_eq!(at(&pixels, 0, 0), [0; 4], "outside the round corner");
        let join = at(&pixels, 3, 3);
        assert_eq!(join[3], 255);
        assert!(
            join[0].abs_diff(128) < 4 && join[2].abs_diff(128) < 4,
            "{join:?}"
        );
    }

    #[test]
    fn parts_of_one_color_show_no_seam_and_paint_a_translucent_border_once() {
        let pixels = painted(HALF_RED, HALF_RED);
        for (x, y) in [(10, 1), (3, 3), (17, 17), (2, 3)] {
            assert_eq!(at(&pixels, x, y), [128, 0, 0, 128], "({x}, {y})");
        }
    }

    #[test]
    fn a_transparent_part_takes_its_share_of_the_line() {
        let join = at(&painted(RED, SvgRgba { a: 0.0, ..RED }), 3, 3);
        assert!(join[3].abs_diff(128) < 4 && join[0] == join[3], "{join:?}");
    }

    #[test]
    fn a_hole_with_curves_too_large_for_it_is_cut_by_each_of_them() {
        // Two curves of radius 30 in an area of 24 px, at the top right and the bottom left.
        let area = RoundedRect::rect(8.0, 8.0, 24.0, 24.0);
        let curve = (30.0, 30.0);
        let hole = RingHole::Cut { area, radii: [(0.0, 0.0), curve, (0.0, 0.0), curve] };
        let alpha = |canvas: BoxCanvas| {
            let data = canvas.finish().data;
            move |x: usize, y: usize| data[(y * 40 + x) * 4 + 3]
        };
        let canvas = || BoxCanvas::new(40, 40, Transform::IDENTITY, (0, 0)).unwrap();
        let mut filled = canvas();
        filled.fill_hole(&hole, RED);
        let mut ring = canvas();
        let everywhere = [[-1.0, -1.0], [41.0, -1.0], [41.0, 41.0], [-1.0, 41.0]];
        let part = RingPart { outline: &everywhere, color: RED };
        ring.fill_ring_parts(&RoundedRect::rect(0.0, 0.0, 40.0, 40.0), &hole, &[part]);
        let (filled, ring) = (alpha(filled), alpha(ring));
        // The curves have their centers at (2, 38) and (38, 2).
        assert_eq!((filled(20, 20), ring(20, 20)), (255, 0), "the middle");
        for (x, y) in [(31, 8), (8, 31), (30, 9), (9, 30)] {
            assert_eq!((filled(x, y), ring(x, y)), (0, 255), "a cut corner, ({x}, {y})");
        }
        for y in 0..40 {
            for x in 0..40 {
                let sum = u32::from(filled(x, y)) + u32::from(ring(x, y));
                assert_eq!(sum, 255, "a gap or an overlap at ({x}, {y})");
            }
        }
    }
}
