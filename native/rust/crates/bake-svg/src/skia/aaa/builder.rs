//! `SkEdgeBuilder`: turns an `SkPath` (optionally clipped) into analytic edges and merges
//! adjacent vertical segments.

use super::super::{Pt, Seg, SkPath, geometry};
use super::clipper::{Clipped, EdgeClipper, Rect, clip_line, holds, inside};
use super::edge::{Edge, EdgeType};
use super::fixed::Fixed;

enum EdgeSeg {
    Line(Pt),
    Quad(Pt, Pt),
    Conic(Pt, Pt, f32),
    Cubic(Pt, Pt, Pt),
}

/// `SkPathEdgeIter`: every segment with its start, contours closed by a line, given to `each`
/// in path order.
fn edge_iter(path: &SkPath, mut each: impl FnMut(Pt, EdgeSeg)) {
    let mut needs_close = false;
    let mut move_pt = Pt::default();
    let mut last = Pt::default();
    for seg in path.segs() {
        match seg {
            Seg::Move(p) => {
                if needs_close {
                    each(last, EdgeSeg::Line(move_pt));
                    needs_close = false;
                }
                move_pt = p;
                last = p;
            }
            Seg::Close => {
                if needs_close {
                    each(last, EdgeSeg::Line(move_pt));
                    needs_close = false;
                }
            }
            Seg::Line(a, p) => {
                each(a, EdgeSeg::Line(p));
                last = p;
                needs_close = true;
            }
            Seg::Quad(q) => {
                each(q[0], EdgeSeg::Quad(q[1], q[2]));
                last = q[2];
                needs_close = true;
            }
            Seg::Conic(q, w) => {
                each(q[0], EdgeSeg::Conic(q[1], q[2], w));
                last = q[2];
                needs_close = true;
            }
            Seg::Cubic(c) => {
                each(c[0], EdgeSeg::Cubic(c[1], c[2], c[3]));
                last = c[3];
                needs_close = true;
            }
        }
    }
    if needs_close {
        each(last, EdgeSeg::Line(move_pt));
    }
}

pub(super) struct Builder {
    list: Vec<Edge>,
    can_cull_to_the_right: bool,
}

enum Combine {
    No,
    Partial,
    Total,
}

impl Builder {
    fn combine_vertical(can_cull_to_the_right: bool, edge: &Edge, last: &mut Edge) -> Combine {
        let approx = |a: Fixed, b: Fixed| (a.wrapping_sub(b)).wrapping_abs() < 0x100;
        if last.edge_type != EdgeType::Line || last.dx != 0 || edge.x != last.x {
            return Combine::No;
        }
        if edge.winding == last.winding {
            if edge.lower_y == last.upper_y {
                last.upper_y = edge.upper_y;
                last.y = last.upper_y;
                return Combine::Partial;
            }
            if approx(edge.upper_y, last.lower_y) {
                last.lower_y = edge.lower_y;
                return Combine::Partial;
            }
            return Combine::No;
        }
        if !can_cull_to_the_right {
            return Combine::No;
        }
        if approx(edge.upper_y, last.upper_y) {
            if approx(edge.lower_y, last.lower_y) {
                return Combine::Total;
            }
            if edge.lower_y < last.lower_y {
                last.upper_y = edge.lower_y;
                last.y = last.upper_y;
                return Combine::Partial;
            }
            last.upper_y = last.lower_y;
            last.y = last.upper_y;
            last.lower_y = edge.lower_y;
            last.winding = edge.winding;
            return Combine::Partial;
        }
        if approx(edge.lower_y, last.lower_y) {
            if edge.upper_y > last.upper_y {
                last.lower_y = edge.upper_y;
                return Combine::Partial;
            }
            last.lower_y = last.upper_y;
            last.upper_y = edge.upper_y;
            last.y = last.upper_y;
            last.winding = edge.winding;
            return Combine::Partial;
        }
        Combine::No
    }

    /// A new edge set up in place at the end of the list, and kept when `set` takes it.
    fn add(&mut self, set: impl FnOnce(&mut Edge) -> bool) {
        self.list.push(Edge::default());
        if !set(self.list.last_mut().expect("just pushed")) {
            self.list.pop();
        }
    }

    fn add_line(&mut self, a: Pt, b: Pt) {
        let n = self.list.len();
        self.list.push(Edge::default());
        let (before, new) = self.list.split_at_mut(n);
        let e = &mut new[0];
        if !e.set_line(a, b) {
            self.list.pop();
            return;
        }
        // A vertical line next to a vertical line: one edge for both, or none.
        let vertical = e.dx == 0 && e.edge_type == EdgeType::Line;
        let Some(last) = before.last_mut().filter(|_| vertical) else { return };
        match Self::combine_vertical(self.can_cull_to_the_right, e, last) {
            Combine::Total => self.list.truncate(n - 1),
            Combine::Partial => self.list.truncate(n),
            Combine::No => {}
        }
    }

    fn add_quad(&mut self, q: &[Pt; 3]) {
        self.add(|e| e.set_quadratic(q));
    }

    fn add_cubic(&mut self, c: &[Pt; 4]) {
        self.add(|e| e.set_cubic(c));
    }

    /// A curve that needs no clip.
    fn add_whole_quad(&mut self, q: &[Pt; 3]) {
        let (mono, n) = geometry::chop_quad_at_y_extrema(q);
        for m in &mono[..n] {
            self.add_quad(m);
        }
    }

    fn add_whole_conic(&mut self, q: [Pt; 3], w: f32, quads: &mut Vec<Pt>) {
        geometry::conic_to_quads(q, w, 0.25, quads);
        let mut i = 0;
        while i + 2 < quads.len() {
            self.add_whole_quad(&[quads[i], quads[i + 1], quads[i + 2]]);
            i += 2;
        }
    }

    fn add_whole_cubic(&mut self, c: &[Pt; 4]) {
        for m in geometry::chop_cubic_at_y_extrema(c) {
            self.add_cubic(&m);
        }
    }

    /// `buildEdges(path, clip)` with `SkEdgeClipper::ClipPath` (`SkPathEdgeIter`). `quads` and
    /// `clipped` are storage for one segment's pieces (what they hold is dropped).
    ///
    /// Skia's clipper drops what is on the right border of the clip or beyond it, and splits
    /// curves that it does not have to clip: the walker then takes other steps. A `cut` must
    /// not show, so there a segment that the clip holds is added as [`Builder::build`] adds it.
    pub(super) fn build_clipped(
        path: &SkPath,
        convex: bool,
        cut: bool,
        clip: Rect,
        list: Vec<Edge>,
        quads: &mut Vec<Pt>,
        clipped: &mut Vec<Clipped>,
    ) -> Vec<Edge> {
        let mut b = Builder { list, can_cull_to_the_right: !convex };
        clipped.clear();
        let cull_right = !convex && !cut;
        let mut ec = EdgeClipper { out: clipped, cull_right };
        let whole = |points: &[Pt]| cut && points.iter().all(|&p| holds(clip, p));
        edge_iter(path, |a, seg| {
            match seg {
                EdgeSeg::Line(p) => {
                    // A line inside the clip is what the clipper would return.
                    if (inside(a, clip) && inside(p, clip)) || whole(&[a, p]) {
                        b.add_line(a, p);
                        return;
                    }
                    let pts = clip_line([a, p], clip, cull_right);
                    for w in pts.as_slice().windows(2) {
                        b.add_line(w[0], w[1]);
                    }
                    return;
                }
                EdgeSeg::Quad(c, p) if whole(&[a, c, p]) => return b.add_whole_quad(&[a, c, p]),
                EdgeSeg::Conic(c, p, w) if whole(&[a, c, p]) => return b.add_whole_conic([a, c, p], w, quads),
                EdgeSeg::Cubic(c1, c2, p) if whole(&[a, c1, c2, p]) => return b.add_whole_cubic(&[a, c1, c2, p]),
                EdgeSeg::Quad(c, p) => ec.clip_quad([a, c, p], clip),
                EdgeSeg::Conic(c, p, w) => {
                    geometry::conic_to_quads([a, c, p], w, 0.25, quads);
                    let mut i = 0;
                    while i + 2 < quads.len() {
                        ec.clip_quad([quads[i], quads[i + 1], quads[i + 2]], clip);
                        i += 2;
                    }
                }
                EdgeSeg::Cubic(c1, c2, p) => ec.clip_cubic([a, c1, c2, p], clip),
            }
            for e in ec.out.drain(..) {
                match e {
                    Clipped::Line(p, q) => b.add_line(p, q),
                    Clipped::Quad(q) => b.add_quad(&q),
                    Clipped::Cubic(c) => b.add_cubic(&c),
                }
            }
        });
        b.list
    }

    /// `buildEdges(path, nullptr)` (no clip), with `SkPathEdgeIter`. `quads` is storage for one
    /// conic's quads (what it holds is dropped).
    pub(super) fn build(path: &SkPath, convex: bool, list: Vec<Edge>, quads: &mut Vec<Pt>) -> Vec<Edge> {
        let mut b = Builder { list, can_cull_to_the_right: !convex };
        let mut needs_close = false;
        let mut move_pt = Pt::default();
        let mut last = Pt::default();
        for seg in path.segs() {
            match seg {
                Seg::Move(p) => {
                    if needs_close {
                        b.add_line(last, move_pt);
                        needs_close = false;
                    }
                    move_pt = p;
                    last = p;
                }
                Seg::Close => {
                    if needs_close {
                        b.add_line(last, move_pt);
                        needs_close = false;
                    }
                }
                Seg::Line(a, p) => {
                    b.add_line(a, p);
                    last = p;
                    needs_close = true;
                }
                Seg::Quad(q) => {
                    b.add_whole_quad(&q);
                    last = q[2];
                    needs_close = true;
                }
                Seg::Conic(q, w) => {
                    b.add_whole_conic(q, w, quads);
                    last = q[2];
                    needs_close = true;
                }
                Seg::Cubic(c) => {
                    b.add_whole_cubic(&c);
                    last = c[3];
                    needs_close = true;
                }
            }
        }
        if needs_close {
            b.add_line(last, move_pt);
        }
        b.list
    }
}

#[cfg(test)]
mod tests {
    use super::super::fixed::ONE;
    use super::*;

    #[test]
    fn adjacent_vertical_edges_combine_and_cancel() {
        let mut b = Builder { list: Vec::new(), can_cull_to_the_right: true };
        b.add_line(Pt::new(5.0, 0.0), Pt::new(5.0, 4.0));
        b.add_line(Pt::new(5.0, 4.0), Pt::new(5.0, 9.0));
        assert_eq!(b.list.len(), 1);
        assert_eq!((b.list[0].upper_y, b.list[0].lower_y), (0, 9 * ONE));

        // Opposite-winding identical vertical edge cancels completely.
        b.add_line(Pt::new(5.0, 9.0), Pt::new(5.0, 0.0));
        assert!(b.list.is_empty());
    }
}
