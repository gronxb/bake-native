//! Skia's analytic anti-aliasing (`SkScan_AAAPath.cpp`) with its edges (`SkAnalyticEdge`) and
//! edge builder (`SkEdgeBuilder`), fixed point as Skia computes it.

mod alpha;
mod blitter;
mod builder;
mod clipper;
mod edge;
mod fixed;
mod tiles;
mod walk;

use super::{Pt, Seg, SkPath};
use blitter::{Blitter, MaskBlitter, RunBlitter};
use builder::Builder;
use clipper::Clipped;
use edge::{Edge, NONE};
use fixed::{Fixed, MAX_S32, MIN_S32, int_to_fixed};
use walk::{HEAD, List, TAIL, walk_convex_edges, walk_edges};

pub(crate) use blitter::Target;

/// `SkScan::AntiFillPath` for a device-space path under a rectangular clip (`target.clip`):
/// adds the path's coverage to `target`.
pub(crate) fn fill_path(path: &SkPath, target: &mut Target) {
    let clip = target.clip;
    fill_path_part(path, target, clip);
}

/// [`fill_path`] as if the clip were `clip`, of which `target` holds only a part. Where
/// edges are cut changes the steps they are walked in, so they are cut at `clip` only and all
/// walked, also outside `target`.
pub(crate) fn fill_path_part(path: &SkPath, target: &mut Target, clip: (i32, i32, i32, i32)) {
    let Some((bl, bt, br, bb)) = path.bounds() else { return };
    // safeRoundOut: the width and the height of the bounds must fit an `i32` too.
    const LIMIT: i32 = i32::MAX >> 2;
    let pin = |v: f32| (v as i32).clamp(-LIMIT, LIMIT);
    let ir = (pin(bl.floor()), pin(bt.floor()), pin(br.ceil()), pin(bb.ceil()));
    if ir.0 >= ir.2 || ir.1 >= ir.3 {
        return;
    }
    let shown = target.clip;
    let clipped = (ir.0.max(shown.0), ir.1.max(shown.1), ir.2.min(shown.2), ir.3.min(shown.3));
    if clipped.0 >= clipped.2 || clipped.1 >= clipped.3 {
        return;
    }
    let convex = path.known_convex || path.compute_convex();
    if tiles::fits(clip.0, clip.2) && tiles::fits(clip.1, clip.3) {
        fill_tile(path, target, clip, ir, convex, false);
    } else {
        fill_tiles(path, target, clip, ir, convex);
    }
}

/// [`fill_path_part`] in tiles, each moved to its own origin unless its coordinates fit as they
/// are. They depend on the path and `clip` only, so every part sees the same ones. `ir` are the
/// path's bounds.
fn fill_tiles(path: &SkPath, target: &mut Target, clip: (i32, i32, i32, i32), ir: (i32, i32, i32, i32), convex: bool) {
    let shown = target.clip;
    let (mut across, mut down) = (Vec::new(), Vec::new());
    for seg in path.segs() {
        let curve = match &seg {
            Seg::Quad(points) | Seg::Conic(points, _) => &points[..],
            Seg::Cubic(points) => &points[..],
            Seg::Move(_) | Seg::Line(..) | Seg::Close => continue,
        };
        let span = |of: fn(&Pt) -> f32| {
            let (from, to) = curve.iter().map(of).fold((f32::MAX, f32::MIN), |(from, to), v| (from.min(v), to.max(v)));
            (from.floor() as i32, to.ceil() as i32)
        };
        across.push(span(|p| p.x));
        down.push(span(|p| p.y));
    }
    let columns = tiles::cuts(ir.0.max(clip.0), ir.2.min(clip.2), across);
    let rows = tiles::cuts(ir.1.max(clip.1), ir.3.min(clip.3), down);
    let move_by = |from: i32, to: i32| if tiles::fits(from, to) { 0 } else { from };
    for row in rows.windows(2) {
        for column in columns.windows(2) {
            // What the target holds of this tile.
            let held = (column[0].max(shown.0), row[0].max(shown.1), column[1].min(shown.2), row[1].min(shown.3));
            if held.0 >= held.2 || held.1 >= held.3 {
                continue;
            }
            let (dx, dy) = (move_by(column[0], column[1]), move_by(row[0], row[1]));
            let mut moved = path.clone();
            for p in &mut moved.pts {
                *p = Pt::new(p.x - dx as f32, p.y - dy as f32);
            }
            let mut tile = Target {
                data: &mut *target.data,
                width: target.width,
                origin: (target.origin.0 - dx, target.origin.1 - dy),
                clip: (held.0 - dx, held.1 - dy, held.2 - dx, held.3 - dy),
                touched: target.touched.as_deref_mut(),
            };
            let clip = (column[0] - dx, row[0] - dy, column[1] - dx, row[1] - dy);
            let ir = (ir.0.saturating_sub(dx), ir.1.saturating_sub(dy), ir.2.saturating_sub(dx), ir.3.saturating_sub(dy));
            fill_tile(&moved, &mut tile, clip, ir, convex, true);
        }
    }
}

/// [`fill_path_part`] where every coordinate of `clip` fits. The path's bounds `ir` meet
/// `target.clip`. `cut`: `clip` is a part of a larger one, and what it holds is drawn as
/// without a clip.
fn fill_tile(path: &SkPath, target: &mut Target, clip: (i32, i32, i32, i32), ir: (i32, i32, i32, i32), convex: bool, cut: bool) {
    let shown = target.clip;
    let clipped = (ir.0.max(shown.0), ir.1.max(shown.1), ir.2.min(shown.2), ir.3.min(shown.3));
    // AAAFillPath
    let w = ir.2 - ir.0;
    let h = ir.3 - ir.1;
    let can_mask = w <= 32 && ((w + 3) & !3) as i64 * h as i64 <= 1024;
    if can_mask {
        if let Some(rect) = fat_rect(path, clip) {
            blit_fat_anti_rect(target, rect);
            return;
        }
        let mut kept = KEPT.take();
        let mut mask = core::mem::take(&mut kept.coverage);
        mask.clear();
        mask.resize((w * h + 2) as usize, 0);
        let mut b = MaskBlitter { target, mask, left: ir.0, top: ir.1, width: w, height: h };
        fill(path, clip, shown.3, &mut b, ir, convex, cut, &mut kept);
        kept.coverage = b.finish();
        kept.keep();
    } else {
        let left = clipped.0;
        let width = clipped.2 - clipped.0;
        // Rows above `target` are walked and dropped.
        let top = ir.1.max(clip.1);
        let mut kept = KEPT.take();
        let mut row = core::mem::take(&mut kept.coverage);
        row.clear();
        row.resize(width as usize, 0);
        let mut b = RunBlitter { target, row, dirty: (usize::MAX, 0), left, width, top, cur_y: top - 1, safe: !convex };
        fill(path, clip, shown.3, &mut b, ir, convex, cut, &mut kept);
        kept.coverage = b.finish();
        kept.keep();
    }
}

/// Most edges, and most bytes of a blitter's row or mask, a thread keeps storage for between
/// fills.
const KEPT_EDGES: usize = 4096;
const KEPT_COVERAGE: usize = 16 << 10;

/// The storage of the last fill on this thread, all of it empty. A stroke's outline is hundreds
/// of edges and a fill made a dozen lists for them and their pieces: without it every fill
/// grows, copies and frees them again.
struct Kept {
    /// The path's edges as built, and the sorted list the walkers go through.
    built: Vec<Edge>,
    listed: Vec<Edge>,
    /// The built edges' sort keys, each with its edge's place in `built`.
    order: Vec<u128>,
    /// One conic's quads, and what the clipper made of one segment.
    quads: Vec<Pt>,
    clipped: Vec<Clipped>,
    /// The blitter's row or mask.
    coverage: Vec<u8>,
}

impl Kept {
    const fn new() -> Self {
        Kept { built: Vec::new(), listed: Vec::new(), order: Vec::new(), quads: Vec::new(), clipped: Vec::new(), coverage: Vec::new() }
    }

    /// Back to the thread for its next fill, unless this fill was a large one.
    fn keep(mut self) {
        self.built.clear();
        self.listed.clear();
        self.order.clear();
        self.quads.clear();
        self.clipped.clear();
        self.coverage.clear();
        if self.built.capacity() <= KEPT_EDGES && self.listed.capacity() <= KEPT_EDGES + 2 && self.order.capacity() <= KEPT_EDGES && self.coverage.capacity() <= KEPT_COVERAGE {
            KEPT.set(self);
        }
    }
}

impl Default for Kept {
    fn default() -> Self {
        Kept::new()
    }
}

thread_local! {
    static KEPT: std::cell::Cell<Kept> = const { std::cell::Cell::new(Kept::new()) };
}

/// `SkScan::AAAFillPath`'s walk of `path`'s edges into `b`, with the storage in `kept`. Rows from
/// `end_y` on are not needed.
#[allow(clippy::too_many_arguments)]
fn fill(path: &SkPath, clip: (i32, i32, i32, i32), end_y: i32, b: &mut impl Blitter, ir: (i32, i32, i32, i32), convex: bool, cut: bool, kept: &mut Kept) {
    let contained = clip.0 <= ir.0 && clip.1 <= ir.1 && clip.2 >= ir.2 && clip.3 >= ir.3;
    let built = core::mem::take(&mut kept.built);
    let edges = if contained {
        Builder::build(path, convex, built, &mut kept.quads)
    } else {
        Builder::build_clipped(path, convex, cut, (clip.0 as f32, clip.1 as f32, clip.2 as f32, clip.3 as f32), built, &mut kept.quads, &mut kept.clipped)
    };
    let mut list = List { e: core::mem::take(&mut kept.listed) };
    walk(path, clip, end_y, b, ir, convex, contained, &edges, &mut kept.order, &mut list);
    kept.built = edges;
    kept.listed = list.e;
}

/// Adds `edges` to `list` by upper y, then x, then slope, equal edges in path order: the place
/// in the path is the last part of the key, so no two keys are equal. An edge is large and a
/// stroke's outline has hundreds: the keys are sorted (in `order`, storage for them) and each
/// edge copied once.
fn sort_into(edges: &[Edge], order: &mut Vec<u128>, list: &mut List) {
    order.clear();
    order.extend(edges.iter().enumerate().map(|(i, e)| sort_key(e.upper_y, e.x, e.dx, i as u32)));
    order.sort_unstable();
    list.e.extend(order.iter().map(|key| edges[*key as u32 as usize]));
}

/// `(upper_y, x, dx, place)` as one number that orders the same: signed values with the sign bit
/// flipped compare as unsigned ones.
#[inline]
fn sort_key(upper_y: Fixed, x: Fixed, dx: Fixed, place: u32) -> u128 {
    let biased = |v: Fixed| (v as u32 ^ 0x8000_0000) as u128;
    biased(upper_y) << 96 | biased(x) << 64 | biased(dx) << 32 | place as u128
}

/// Sorts `edges` into `list` (empty) and walks them. `order` is storage for the sort.
#[allow(clippy::too_many_arguments)]
fn walk<B: Blitter>(path: &SkPath, clip: (i32, i32, i32, i32), end_y: i32, b: &mut B, ir: (i32, i32, i32, i32), convex: bool, contained: bool, edges: &[Edge], order: &mut Vec<u128>, list: &mut List) {
    let count = edges.len();
    if count == 0 {
        return;
    }
    list.e.reserve(count + 2);
    list.e.push(Edge::default());
    list.e.push(Edge::default());
    sort_into(edges, order, list);
    let n = list.e.len();
    for i in 2..n {
        list.e[i].prev = if i == 2 { HEAD } else { i - 1 };
        list.e[i].next = if i + 1 == n { TAIL } else { i + 1 };
    }
    {
        let h = &mut list.e[HEAD];
        h.prev = NONE;
        h.next = 2;
        h.upper_y = MIN_S32;
        h.lower_y = MIN_S32;
        h.x = MIN_S32;
        h.dx = 0;
        h.dy = MAX_S32;
        h.upper_x = MIN_S32;
    }
    {
        let t = &mut list.e[TAIL];
        t.prev = n - 1;
        t.next = NONE;
        t.upper_y = MAX_S32;
        t.lower_y = MAX_S32;
        t.x = MAX_S32;
        t.dx = 0;
        t.dy = MAX_S32;
        t.upper_x = MAX_S32;
    }
    let (mut start_y, mut stop_y) = (ir.1, ir.3);
    if !contained {
        start_y = start_y.max(clip.1);
        stop_y = stop_y.min(clip.3);
    }
    let mut left_bound = int_to_fixed(clip.0);
    let mut right_bound = int_to_fixed(clip.2);
    if B::MASK {
        left_bound = left_bound.max(int_to_fixed(ir.0));
        right_bound = right_bound.min(int_to_fixed(ir.2));
    }
    if convex && count >= 2 {
        walk_convex_edges(list, b, start_y, stop_y, left_bound, right_bound);
    } else {
        let skip_intersect = path.pts.len() > ((stop_y - start_y) * 2) as usize;
        walk_edges(list, path.fill, b, start_y, stop_y.min(end_y), left_bound, right_bound, skip_intersect);
    }
}

/// `try_blit_fat_anti_rect`: a rect path at least 3 px wide (after the clip).
fn fat_rect(path: &SkPath, clip: (i32, i32, i32, i32)) -> Option<(f32, f32, f32, f32)> {
    let (r, _, _) = path.is_rect()?;
    let (l, t, rr, b) = (r.0.max(clip.0 as f32), r.1.max(clip.1 as f32), r.2.min(clip.2 as f32), r.3.min(clip.3 as f32));
    if !(l < rr && t < b) {
        return None;
    }
    if (rr.ceil() as i32) - (l.floor() as i32) < 3 {
        return None;
    }
    Some((l, t, rr, b))
}

fn scalar_to_alpha(a: f32) -> u8 {
    let alpha = (a * 255.0) as u8;
    if alpha > 247 { 255 } else if alpha < 8 { 0 } else { alpha }
}

/// `SkBlitter::blitFatAntiRect`.
fn blit_fat_anti_rect(t: &mut Target, (l, top, r, b): (f32, f32, f32, f32)) {
    let bl = l.floor() as i32;
    let bt = top.floor() as i32;
    let br = r.ceil() as i32;
    let bb = b.ceil() as i32;
    let bw = br - bl;
    let bh = bb - bt;
    if bh == 0 {
        return;
    }
    let partial_l = (bl + 1) as f32 - l;
    let partial_r = r - (br - 1) as f32;
    let mut partial_t = (bt + 1) as f32 - top;
    let partial_b = b - (bb - 1) as f32;
    if bh == 1 {
        partial_t = b - top;
    }
    let row = |t: &mut Target, y: i32, p: f32| {
        t.blend(bl, y, scalar_to_alpha(partial_l * p));
        let mid = scalar_to_alpha(p);
        for x in bl + 1..br - 1 {
            t.blend(x, y, mid);
        }
        t.blend(br - 1, y, scalar_to_alpha(partial_r * p));
    };
    row(t, bt, partial_t);
    if bh > 2 {
        t.blit_anti_rect(bl, bt + 1, bw - 2, bh - 2, scalar_to_alpha(partial_l), scalar_to_alpha(partial_r));
    }
    if bh > 1 {
        row(t, bb - 1, partial_b);
    }
}

#[cfg(test)]
mod large_tests;

#[cfg(test)]
mod tests {
    use super::*;

    fn next(seed: &mut u32) -> u32 {
        *seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
        *seed >> 8
    }

    /// Edges are walked by upper y, x and slope, and equal ones in the order the path gave.
    #[test]
    fn equal_edges_keep_the_paths_order() {
        // Many edges, few values: most have an equal, and a sort that is free to reorder
        // equals does so at this size.
        let mut seed = 11u32;
        let mut value = || (next(&mut seed) % 5) as Fixed - 2;
        let edges: Vec<Edge> = (0..500).map(|_| Edge { upper_y: value(), x: value(), dx: value(), ..Edge::default() }).collect();
        // `lower_y` tells the edges apart here; it is no part of the order.
        let edges: Vec<Edge> = edges.iter().enumerate().map(|(i, e)| Edge { lower_y: i as Fixed, ..*e }).collect();
        let mut expected = edges.clone();
        expected.sort_by_key(|e| (e.upper_y, e.x, e.dx));
        let mut order = Vec::new();
        let mut list = List { e: Vec::new() };
        sort_into(&edges, &mut order, &mut list);
        let places = |edges: &[Edge]| edges.iter().map(|e| e.lower_y).collect::<Vec<_>>();
        assert_eq!(places(&list.e), places(&expected));
    }

    /// The sort key orders as the tuple, signs and extremes included.
    #[test]
    fn sort_keys_order_as_their_parts() {
        let values = [Fixed::MIN, Fixed::MIN + 1, -65536, -1, 0, 1, 65536, Fixed::MAX - 1, Fixed::MAX];
        let mut keys = Vec::new();
        for &y in &values {
            for &x in &values {
                for &dx in &values {
                    for place in [0, 1, u32::MAX] {
                        keys.push(((y, x, dx, place), sort_key(y, x, dx, place)));
                    }
                }
            }
        }
        for a in &keys {
            for b in &keys {
                assert_eq!(a.0.cmp(&b.0), a.1.cmp(&b.1), "{:?} {:?}", a.0, b.0);
            }
        }
    }
}
