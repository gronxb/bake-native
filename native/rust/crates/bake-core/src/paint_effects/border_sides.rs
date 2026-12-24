//! Which part of a rounded border each of its four sides paints (CSS Backgrounds 3 §4.2, §4.4).
//!
//! The border is the area between the outer curve and the inner curve. Where two sides meet, the
//! spec leaves the position of the change open. The join here is Chromium's choice: the straight
//! line from the corner of the border box through the corner of the padding box, extended until it
//! reaches the inner curve. It only counts at its own corner: a very thick side does not reach
//! into the corners across from it. A side of width 0 owns nothing and its neighbor takes the
//! whole corner. The parts of the four sides never overlap and leave no gap in the border: the
//! area inside the inner curve is convex, so they can all meet in the middle of it.
//!
//! Sides are in CSS order (top, right, bottom, left), corners too (top left first, clockwise).
//! Coordinates are relative to the top left of the border box.

use super::radii::clamp_css_radii_xy;
use super::replay::inner_corners;
use crate::style::Frame;

const STYLE_SOLID: u8 = 0;
const STYLE_NONE: u8 = 3;
/// Which way the inside of the box lies, seen from each corner.
const INWARD: [[f32; 2]; 4] = [[1., 1.], [-1., 1.], [-1., -1.], [1., -1.]];
/// The most a flattened curve may leave the exact one, in CSS px.
const FLATTEN_TOLERANCE: f32 = 0.02;

#[derive(Clone, Debug, PartialEq)]
pub enum InnerCurve {
    /// The padding box with these corner radii.
    Rounded([[f32; 2]; 4]),
    /// The curves reach past the padding box, which cuts them off (§4.2: they are not scaled
    /// down again).
    Cut {
        radii: [[f32; 2]; 4],
        /// What is left of the padding box, as a convex polygon. Only to find where the joins
        /// end: its straight edges are not exact enough to paint.
        outline: Vec<[f32; 2]>,
    },
}

#[derive(Clone, Debug, PartialEq)]
pub struct BorderSides {
    size: [f32; 2],
    widths: [f32; 4],
    /// A point inside the inner curve.
    middle: [f32; 2],
    /// Radii of the border box, scaled down to fit it (§4.5).
    pub outer: [[f32; 2]; 4],
    pub padding: Frame,
    pub inner: InnerCurve,
}

impl BorderSides {
    /// `None` when the box does not need this: no rounded corner, no border, or a dashed or
    /// dotted side, which hosts draw on their own.
    pub fn resolve(
        w: f32,
        h: f32,
        widths: [f32; 4],
        styles: [u8; 4],
        corners: [[f32; 2]; 4],
    ) -> Option<Self> {
        let widths: [f32; 4] = std::array::from_fn(|i| {
            if styles[i] == STYLE_NONE {
                0.
            } else {
                widths[i].max(0.)
            }
        });
        let outer = clamp_css_radii_xy(corners, w, h).map(square_unless_round);
        let bordered = widths.iter().any(|&v| v > 0.);
        let solid = (0..4).all(|i| widths[i] == 0. || styles[i] == STYLE_SOLID);
        if !bordered || !solid || outer == [[0.; 2]; 4] {
            return None;
        }
        let [t, r, b, l] = widths;
        let padding = Frame {
            x: l,
            y: t,
            w: (w - l - r).max(0.),
            h: (h - t - b).max(0.),
        };
        let mut middle = [l + padding.w / 2., t + padding.h / 2.];
        let radii = inner_corners(outer, widths).map(square_unless_round);
        let inner = if fits(radii, padding) {
            InnerCurve::Rounded(radii)
        } else {
            let curve = cut_curve(padding, radii);
            if curve.len() > 2 {
                let mean =
                    |axis: usize| curve.iter().map(|p| p[axis]).sum::<f32>() / curve.len() as f32;
                middle = [mean(0), mean(1)];
            }
            InnerCurve::Cut {
                radii,
                outline: curve,
            }
        };
        Some(Self {
            size: [w, h],
            widths,
            middle,
            outer,
            padding,
            inner,
        })
    }

    /// The outline of the part of the border that belongs to `side`. It also holds points
    /// of the padding box, so paint the border through it, not the box. It may be concave.
    /// `grow` moves the outer edges out, so that the edge of the outline does not fade the edge
    /// of the box a second time; the joins stay where they are.
    pub fn part(&self, side: usize, grow: f32) -> Vec<[f32; 2]> {
        if self.widths[side] <= 0. {
            return Vec::new();
        }
        let mut part = Vec::with_capacity(12);
        self.push_end(&mut part, side, side, (side + 3) % 4, grow);
        part.push(self.middle);
        let far = part.len();
        self.push_end(&mut part, side, (side + 1) % 4, (side + 1) % 4, grow);
        part[far..].reverse();
        part
    }

    /// For each corner, how far the line between its two sides goes beyond the corner of the padding
    /// box: x and y, both towards the middle. For a host that cuts a side out with four points, the
    /// two corners of the border box and these ends of its two joins.
    pub fn joins(&self) -> [[f32; 2]; 4] {
        std::array::from_fn(|corner| {
            let widths = self.corner_widths(corner);
            let end = match widths.map(|width| width > 0.) {
                [true, true] => match self.curve_share(corner) {
                    Some(share) => return widths.map(|width| width * share),
                    None => self.join_end(corner),
                },
                [false, false] => return [0.; 2],
                // The edge without a border belongs to the side that has one, up to the split.
                [vertical, _] => {
                    let axis = usize::from(!vertical);
                    let mut offset = [0.; 2];
                    offset[axis] = self.split(corner, axis);
                    self.nearest_inside(self.from_corner(corner, offset))
                }
            };
            let start = self.from_corner(corner, widths);
            std::array::from_fn(|axis| (end[axis] - start[axis]) * INWARD[corner][axis])
        })
    }

    /// One end of `side`, at `corner`: from the outer edge along the join to the inner curve.
    fn push_end(
        &self,
        out: &mut Vec<[f32; 2]>,
        side: usize,
        corner: usize,
        neighbor: usize,
        grow: f32,
    ) {
        let horizontal = side.is_multiple_of(2);
        // `along` the side and `away` from its outer edge, both measured from the corner.
        let at = |along: f32, away: f32| {
            let offset = if horizontal {
                [along, away]
            } else {
                [away, along]
            };
            self.from_corner(corner, offset)
        };
        let (own, other) = (self.widths[side], self.widths[neighbor]);
        if other <= 0. {
            let split = self.split(corner, usize::from(horizontal));
            let edge = at(0., split);
            out.extend([
                at(-grow, -grow),
                at(-grow, split),
                edge,
                self.nearest_inside(edge),
            ]);
            return;
        }
        if other > own {
            out.push(at(-grow, -grow));
        }
        let start = grow / own.max(other);
        out.extend([
            at(-other * start, -own * start),
            at(other, own),
            self.join_end(corner),
        ]);
    }

    fn from_corner(&self, corner: usize, offset: [f32; 2]) -> [f32; 2] {
        std::array::from_fn(|axis| {
            let origin = if INWARD[corner][axis] < 0. {
                self.size[axis]
            } else {
                0.
            };
            origin + INWARD[corner][axis] * offset[axis]
        })
    }

    /// The widths of the two sides at `corner`: how far its padding corner is from the edges.
    fn corner_widths(&self, corner: usize) -> [f32; 2] {
        let [t, r, b, l] = self.widths;
        [[l, t], [r, t], [r, b], [l, b]][corner]
    }

    /// An edge without a border has no join. Its two corners share it: where, measured from
    /// `corner` along `axis`? Halfway between them. A square corner keeps the width of its side,
    /// also when the curve of the other one would reach into it.
    fn split(&self, corner: usize, axis: usize) -> f32 {
        let size = self.size[axis];
        let reach = |corner: usize| {
            let (radius, width) = (self.outer[corner][axis], self.corner_widths(corner)[axis]);
            (radius.max(width), radius > width)
        };
        // 0 and 1, 2 and 3 share a horizontal edge; 0 and 3, 1 and 2 a vertical one.
        let (own, curved) = reach(corner);
        let (other, _) = reach(if axis == 0 { corner ^ 1 } else { 3 - corner });
        let own = if curved { own.min(size - other) } else { own };
        let other = other.min(size - own);
        (own + size - other) / 2.
    }

    /// How far the join of `corner` goes beyond the padding box to reach the inner curve, as a share
    /// of the two widths. `None` when that corner is square or the padding box cuts the curves off.
    fn curve_share(&self, corner: usize) -> Option<f32> {
        let widths = self.corner_widths(corner);
        let radii: [f32; 2] = std::array::from_fn(|axis| self.outer[corner][axis] - widths[axis]);
        if !matches!(self.inner, InnerCurve::Rounded(_)) || radii[0] <= 0. || radii[1] <= 0. {
            return None;
        }
        // |1 - s * width / radius| on both axes is a point of the unit circle.
        let [u, v] = [widths[0] / radii[0], widths[1] / radii[1]];
        Some((u + v - (2. * u * v).sqrt()) / (u * u + v * v))
    }

    /// Where the join of `corner` reaches the inner curve.
    fn join_end(&self, corner: usize) -> [f32; 2] {
        let widths = self.corner_widths(corner);
        let padding_corner = self.from_corner(corner, widths);
        let radii: [f32; 2] = std::array::from_fn(|axis| self.outer[corner][axis] - widths[axis]);
        let round = radii[0] > 0. && radii[1] > 0.;
        match &self.inner {
            InnerCurve::Rounded(_) => match self.curve_share(corner) {
                Some(share) => self.from_corner(corner, widths.map(|width| width * (1. + share))),
                None => padding_corner,
            },
            InnerCurve::Cut { outline, .. } => {
                let direction = std::array::from_fn(|axis| INWARD[corner][axis] * widths[axis]);
                round
                    .then(|| first_hit(outline, padding_corner, direction))
                    .flatten()
                    .unwrap_or_else(|| self.nearest_inside(padding_corner))
            }
        }
    }

    fn nearest_inside(&self, point: [f32; 2]) -> [f32; 2] {
        match &self.inner {
            // Only asked for a point on the straight part of an edge without a border.
            InnerCurve::Rounded(_) => point,
            InnerCurve::Cut { outline, .. } => nearest(outline, point).unwrap_or(self.middle),
        }
    }
}

fn edges(polygon: &[[f32; 2]]) -> impl Iterator<Item = ([f32; 2], [f32; 2])> + '_ {
    (0..polygon.len()).map(|i| {
        let (a, b) = (polygon[i], polygon[(i + 1) % polygon.len()]);
        (a, [b[0] - a[0], b[1] - a[1]])
    })
}

/// The first point of `polygon` on the ray from `from` towards `direction`.
fn first_hit(polygon: &[[f32; 2]], from: [f32; 2], direction: [f32; 2]) -> Option<[f32; 2]> {
    let cross = |a: [f32; 2], b: [f32; 2]| a[0] * b[1] - a[1] * b[0];
    edges(polygon)
        .filter_map(|(a, edge)| {
            let to = [a[0] - from[0], a[1] - from[1]];
            let area = cross(direction, edge);
            let (ray, along) = (cross(to, edge) / area, cross(to, direction) / area);
            (area.abs() > 1e-9 && ray >= 0. && (0. ..=1.).contains(&along)).then_some(ray)
        })
        .min_by(f32::total_cmp)
        .map(|ray| [from[0] + direction[0] * ray, from[1] + direction[1] * ray])
}

fn nearest(polygon: &[[f32; 2]], [x, y]: [f32; 2]) -> Option<[f32; 2]> {
    let distance = |p: &[f32; 2]| (p[0] - x).hypot(p[1] - y);
    edges(polygon)
        .map(|(a, [dx, dy])| {
            let length = dx * dx + dy * dy;
            let at = if length > 0. {
                (((x - a[0]) * dx + (y - a[1]) * dy) / length).clamp(0., 1.)
            } else {
                0.
            };
            [a[0] + dx * at, a[1] + dy * at]
        })
        .min_by(|a, b| distance(a).total_cmp(&distance(b)))
}

/// A corner with a radius of 0 on one axis is square (§4.1).
fn square_unless_round(radii: [f32; 2]) -> [f32; 2] {
    if radii[0] > 0. && radii[1] > 0. {
        radii
    } else {
        [0.; 2]
    }
}

fn fits(r: [[f32; 2]; 4], padding: Frame) -> bool {
    let within = |a: f32, b: f32, side: f32| a + b <= side + 1e-3;
    within(r[0][0], r[1][0], padding.w)
        && within(r[3][0], r[2][0], padding.w)
        && within(r[0][1], r[3][1], padding.h)
        && within(r[1][1], r[2][1], padding.h)
}

fn cut_curve(padding: Frame, radii: [[f32; 2]; 4]) -> Vec<[f32; 2]> {
    let (x0, y0) = (padding.x, padding.y);
    let (x1, y1) = (x0 + padding.w, y0 + padding.h);
    let box_corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    let mut curve = box_corners.to_vec();
    for ([rx, ry], ([cx, cy], [sx, sy])) in
        radii.into_iter().zip(box_corners.into_iter().zip(INWARD))
    {
        if rx <= 0. {
            continue;
        }
        let center = [cx + sx * rx, cy + sy * ry];
        // Tangents `step` apart leave a circle of radius r by about r * step² / 8.
        let quarter = std::f32::consts::FRAC_PI_2;
        let step = (8. * FLATTEN_TOLERANCE / rx.max(ry)).sqrt();
        let count = (quarter / step).ceil().max(1.) as usize;
        for i in 0..=count {
            let (sin, cos) = (quarter * i as f32 / count as f32).sin_cos();
            curve = clip_convex(&curve, |[x, y]| {
                (center[0] - x) * sx * cos / rx + (center[1] - y) * sy * sin / ry - 1.
            });
        }
    }
    curve
}

/// Keep the part of a convex polygon where the linear function `outside` is not positive.
fn clip_convex(polygon: &[[f32; 2]], outside: impl Fn([f32; 2]) -> f32) -> Vec<[f32; 2]> {
    let mut kept = Vec::with_capacity(polygon.len() + 1);
    for (i, &a) in polygon.iter().enumerate() {
        let b = polygon[(i + 1) % polygon.len()];
        let (da, db) = (outside(a), outside(b));
        if da <= 0. {
            kept.push(a);
        }
        if (da < 0. && db > 0.) || (da > 0. && db < 0.) {
            let at = da / (da - db);
            kept.push([a[0] + (b[0] - a[0]) * at, a[1] + (b[1] - a[1]) * at]);
        }
    }
    kept
}

#[cfg(test)]
#[path = "border_sides_tests.rs"]
mod tests;
