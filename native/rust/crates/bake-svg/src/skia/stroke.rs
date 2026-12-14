//! `SkStroke` / `SkPathStroker` / `SkStrokerPriv`: the outline Skia fills for a stroke, with
//! conics stroked as conics (the true arc offset into quadratics).

mod caps_joins;
mod curve;
mod stroker;

use super::{Dir, Pt, Seg, SkPath, Verb};
use stroker::Stroker;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Cap {
    Butt,
    Round,
    Square,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Join {
    Miter,
    Round,
    Bevel,
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct StrokeRec {
    pub width: f32,
    pub miter_limit: f32,
    pub cap: Cap,
    pub join: Join,
    pub res_scale: f32,
}

/// `SkStroke::strokePath` (stroke only, no fill): the outline to fill (non-zero).
pub(crate) fn stroke_path(src: &SkPath, rec: &StrokeRec) -> SkPath {
    let radius = rec.width / 2.0;
    if radius <= 0.0 {
        return SkPath::new();
    }
    if let Some((rect, true, dir)) = src.is_rect() {
        return stroke_rect(rect, dir, rec);
    }
    let mut s = Stroker::new(radius, rec.miter_limit, rec.cap, rec.join, rec.res_scale);
    // `SkPathStroker`'s estimate, so the two sides do not grow point by point: the outline is
    // the inner side, the outer side and the joins.
    s.outer.pts.reserve(src.pts.len() * 3);
    s.outer.verbs.reserve(src.verbs.len() * 3);
    s.inner.pts.reserve(src.pts.len());
    s.inner.verbs.reserve(src.verbs.len());
    let segs = src.iter_segments();
    let mut last_segment = Verb::Move;
    for (i, seg) in segs.iter().enumerate() {
        match *seg {
            Seg::Move(p) => s.move_to(p),
            Seg::Line(_, p) => {
                let rest = &segs[i + 1..];
                let tangent = || has_valid_tangent(rest);
                s.line_to(p, Some(&tangent));
                last_segment = Verb::Line;
            }
            Seg::Quad(q) => {
                s.quad_to(q[1], q[2]);
                last_segment = Verb::Quad;
            }
            Seg::Conic(q, w) => {
                s.conic_to(q[1], q[2], w);
                last_segment = Verb::Conic;
            }
            Seg::Cubic(c) => {
                s.cubic_to(c[1], c[2], c[3]);
                last_segment = Verb::Cubic;
            }
            Seg::Close => {
                if rec.cap != Cap::Butt {
                    if s.has_only_move_to() {
                        let p = s.first_pt;
                        s.line_to(p, None);
                        last_segment = Verb::Line;
                        continue;
                    }
                    if s.is_current_contour_empty() {
                        last_segment = Verb::Line;
                        continue;
                    }
                }
                s.finish_contour(true, last_segment == Verb::Line);
            }
        }
    }
    s.finish_contour(false, last_segment == Verb::Line);
    let mut out = core::mem::take(&mut s.outer);
    if src.pts.len() == 2 {
        out.known_convex = true;
    }
    out
}

fn has_valid_tangent(rest: &[Seg]) -> bool {
    for seg in rest {
        match *seg {
            Seg::Move(_) | Seg::Close => return false,
            Seg::Line(a, b) => {
                if a == b {
                    continue;
                }
                return true;
            }
            Seg::Quad(q) | Seg::Conic(q, _) => {
                if q[0] == q[1] && q[0] == q[2] {
                    continue;
                }
                return true;
            }
            Seg::Cubic(c) => {
                if c[0] == c[1] && c[0] == c[2] && c[0] == c[3] {
                    continue;
                }
                return true;
            }
        }
    }
    false
}

/// `SkStroke::strokeRect`.
fn stroke_rect((l, t, r, b): (f32, f32, f32, f32), mut dir: Dir, rec: &StrokeRec) -> SkPath {
    let mut dst = SkPath::new();
    let radius = rec.width / 2.0;
    let rw = r - l;
    let rh = b - t;
    if (rw < 0.0) ^ (rh < 0.0) {
        dir = if dir == Dir::Cw { Dir::Ccw } else { Dir::Cw };
    }
    let (l, r) = (l.min(r), l.max(r));
    let (t, b) = (t.min(b), t.max(b));
    let rw = r - l;
    let rh = b - t;
    let outer = (l - radius, t - radius, r + radius, b + radius);
    let mut join = rec.join;
    if join == Join::Miter && rec.miter_limit < core::f32::consts::SQRT_2 {
        join = Join::Bevel;
    }
    match join {
        Join::Miter => dst.add_rect(outer, dir, 0),
        Join::Bevel => {
            let (ol, ot, or, ob) = outer;
            let mut pts = [
                Pt::new(l, ot),
                Pt::new(r, ot),
                Pt::new(or, t),
                Pt::new(or, b),
                Pt::new(r, ob),
                Pt::new(l, ob),
                Pt::new(ol, b),
                Pt::new(ol, t),
            ];
            if dir == Dir::Ccw {
                pts.reverse();
            }
            dst.move_to(pts[0]);
            for p in &pts[1..] {
                dst.line_to(*p);
            }
            dst.close();
        }
        Join::Round => dst.add_rrect(outer, radius, radius, dir, if dir == Dir::Cw { 6 } else { 7 }),
    }
    if rec.width < rw.min(rh) {
        let inner = (l + radius, t + radius, r - radius, b - radius);
        dst.add_rect(inner, if dir == Dir::Cw { Dir::Ccw } else { Dir::Cw }, 0);
    }
    dst
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stroke_rect_emits_outer_and_inner_contours() {
        let mut rect = SkPath::new();
        rect.add_rect((10.0, 10.0, 30.0, 30.0), Dir::Cw, 0);
        let rec = StrokeRec { width: 4.0, miter_limit: 4.0, cap: Cap::Butt, join: Join::Miter, res_scale: 1.0 };
        let outline = stroke_path(&rect, &rec);
        assert_eq!(outline.bounds(), Some((8.0, 8.0, 32.0, 32.0)));
        assert_eq!(outline.verbs.iter().filter(|&&v| v == Verb::Close).count(), 2);

        // Stroke wider than rect collapses the hole (single outer contour).
        let thick = StrokeRec { width: 24.0, ..rec };
        let solid = stroke_path(&rect, &thick);
        assert_eq!(solid.verbs.iter().filter(|&&v| v == Verb::Close).count(), 1);
    }

    #[test]
    fn zero_width_stroke_is_empty() {
        let mut line = SkPath::new();
        line.move_to(Pt::new(0.0, 0.0));
        line.line_to(Pt::new(10.0, 0.0));
        let rec = StrokeRec { width: 0.0, miter_limit: 4.0, cap: Cap::Butt, join: Join::Miter, res_scale: 1.0 };
        assert!(stroke_path(&line, &rec).is_empty());
    }
}
