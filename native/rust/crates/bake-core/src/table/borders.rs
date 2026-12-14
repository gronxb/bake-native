//! Collapsed-border resolution (CSS 2.1 §17.6.2.1) and device-pixel paint splitting.

use taffy::prelude::Rect;

use super::model::{Cell, Row, Table};
use crate::node::Node;
use crate::tags::Tag;

/// One border on a line of a collapsed-border table, or the line's winner.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Edge {
    pub width: f32,
    pub color: u32,
    /// `border-style` priority: double 8, solid 7, dashed 6, dotted 5, ridge 4, outset 3,
    /// groove 2, inset 1; 0 for none (width 0).
    pub style: u8,
    pub hidden: bool,
    /// Whose border it is: cell 4, row 3, row group 2, table 0.
    pub origin: u8,
}

const TOP: usize = 0;
const RIGHT: usize = 1;
const BOTTOM: usize = 2;
const LEFT: usize = 3;

pub(super) const SOLID_STYLE_RANK: u8 = 7;

/// CSS 2.1 §17.6.2.1 style priority rank (`Some(rank)` for normal styles, `None` for `hidden`).
fn border_style_rank(style: &str) -> Option<u8> {
    match style.to_ascii_lowercase().as_str() {
        "double" => Some(8),
        "solid" => Some(SOLID_STYLE_RANK),
        "dashed" => Some(6),
        "dotted" => Some(5),
        "ridge" => Some(4),
        "outset" => Some(3),
        "groove" => Some(2),
        "inset" => Some(1),
        "hidden" => None,
        _ => Some(0),
    }
}

unsafe fn side(n: *const Node, s: usize, origin: u8) -> Edge {
    if n.is_null() {
        return Edge::default();
    }
    let Some(css) = (*n).css_computed.as_deref() else { return Edge::default() };
    let (style, width, color) = match s {
        TOP => (&css.border_style.top, css.border_width.top, (*n).computed.border_color_top),
        RIGHT => (&css.border_style.right, css.border_width.right, (*n).computed.border_color_right),
        BOTTOM => (&css.border_style.bottom, css.border_width.bottom, (*n).computed.border_color_bottom),
        _ => (&css.border_style.left, css.border_width.left, (*n).computed.border_color_left),
    };
    let Some(rank) = border_style_rank(style) else {
        return Edge { hidden: true, origin, ..Edge::default() };
    };
    let width = width as f32;
    if rank == 0 || width <= 0.0 {
        return Edge { origin, ..Edge::default() };
    }
    Edge { width, color, style: rank, hidden: false, origin }
}

/// CSS 2.1 §17.6.2.1: `hidden` wins, then the wider border, the stronger style, the cell over the
/// row over the row group over the table; on a tie the earlier (upper or left) one.
fn winner(edges: &[Edge]) -> Edge {
    let mut best = Edge::default();
    let mut first = true;
    for &e in edges {
        if e.hidden {
            return Edge { width: 0.0, ..e };
        }
        let better = first
            || e.width > best.width
            || (e.width == best.width
                && (e.style > best.style || (e.style == best.style && e.origin > best.origin)));
        if better {
            best = e;
        }
        first = false;
    }
    best
}

/// The winning border on every line of a collapsed-border table.
pub struct Lines {
    /// `h[r][c]`: the line above row `r` (`r == rows`: below the last row) in column `c`.
    pub h: Vec<Vec<Edge>>,
    /// `v[r][c]`: the line left of column `c` (`c == cols`: right of the last) in row `r`; a
    /// default edge inside a spanning cell.
    pub v: Vec<Vec<Edge>>,
}

impl Lines {
    /// # Safety
    /// The table's nodes must be live.
    pub unsafe fn of(t: &Table) -> Lines {
        struct R<'a> {
            row: &'a Row,
            group: *mut Node,
            first: bool,
            last: bool,
        }
        let mut rows: Vec<R> = Vec::new();
        for g in &t.groups {
            let n = g.rows.len();
            for (i, row) in g.rows.iter().enumerate() {
                rows.push(R { row, group: g.node, first: i == 0, last: i + 1 == n });
            }
        }
        let cols = t.cols;
        fn at<'a>(r: &R<'a>, c: usize) -> Option<&'a Cell> {
            r.row.cells.iter().find(|cell| cell.col <= c && c < cell.col + cell.span)
        }
        let mut h = Vec::with_capacity(rows.len() + 1);
        for i in 0..=rows.len() {
            let mut line = Vec::with_capacity(cols);
            for c in 0..cols {
                let mut cand: Vec<Edge> = Vec::with_capacity(6);
                if i == 0 {
                    cand.push(side(t.node, TOP, 0));
                } else {
                    let up = &rows[i - 1];
                    if let Some(cell) = at(up, c) {
                        cand.push(side(cell.node, BOTTOM, 4));
                    }
                    cand.push(side(up.row.node, BOTTOM, 3));
                    if up.last {
                        cand.push(side(up.group, BOTTOM, 2));
                    }
                }
                if i == rows.len() {
                    cand.push(side(t.node, BOTTOM, 0));
                } else {
                    let down = &rows[i];
                    if let Some(cell) = at(down, c) {
                        cand.push(side(cell.node, TOP, 4));
                    }
                    cand.push(side(down.row.node, TOP, 3));
                    if down.first {
                        cand.push(side(down.group, TOP, 2));
                    }
                }
                line.push(winner(&cand));
            }
            h.push(line);
        }
        let mut v = Vec::with_capacity(rows.len());
        for r in &rows {
            let mut line = Vec::with_capacity(cols + 1);
            for c in 0..=cols {
                let left = if c == 0 { None } else { at(r, c - 1) };
                let right = if c == cols { None } else { at(r, c) };
                if let (Some(a), Some(b)) = (left, right) {
                    if std::ptr::eq(a, b) {
                        line.push(Edge::default());
                        continue;
                    }
                }
                let mut cand: Vec<Edge> = Vec::with_capacity(6);
                if let Some(a) = left {
                    cand.push(side(a.node, RIGHT, 4));
                }
                if let Some(b) = right {
                    cand.push(side(b.node, LEFT, 4));
                }
                if c == 0 || c == cols {
                    let s = if c == 0 { LEFT } else { RIGHT };
                    cand.push(side(r.row.node, s, 3));
                    cand.push(side(r.group, s, 2));
                    cand.push(side(t.node, s, 0));
                }
                line.push(winner(&cand));
            }
            v.push(line);
        }
        Lines { h, v }
    }

    /// The layout border of the cell `cell` in row `r`: half of each of its lines (the widest
    /// along a spanned edge).
    pub fn cell(&self, r: usize, cell: &Cell) -> Rect<f32> {
        let span = cell.col..cell.col + cell.span;
        let widest = |line: &[Edge]| line[span.clone()].iter().fold(0.0f32, |m, e| m.max(e.width));
        Rect {
            top: widest(&self.h[r]) / 2.0,
            bottom: widest(&self.h[r + 1]) / 2.0,
            left: self.v[r][cell.col].width / 2.0,
            right: self.v[r][cell.col + cell.span].width / 2.0,
        }
    }

    /// The table's layout border: half of its widest outer line on each side.
    pub fn table(&self) -> Rect<f32> {
        let widest =
            |it: &mut dyn Iterator<Item = &Edge>| it.fold(0.0f32, |m, e| m.max(e.width)) / 2.0;
        Rect {
            top: self.h.first().map_or(0.0, |l| widest(&mut l.iter())),
            bottom: self.h.last().map_or(0.0, |l| widest(&mut l.iter())),
            left: widest(&mut self.v.iter().filter_map(|l| l.first())),
            right: widest(&mut self.v.iter().filter_map(|l| l.last())),
        }
    }
}

/// The borders a part of a collapsed-border table paints: per side (top, right, bottom, left)
/// and one color.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Sides {
    pub widths: [f32; 4],
    pub color: u32,
}

/// Every part of the table `table` with the lines it paints: in a collapsed-border table each
/// cell the full widths of the lines on its sides (the widest along a spanned side) in the color
/// of its widest one, the table, its row groups and rows nothing; in a `separate` one `None`
/// (each part paints its own border).
///
/// # Safety
/// The table's nodes must be live.
pub unsafe fn collapsed_sides(table: *mut Node) -> Vec<(*mut Node, Option<Sides>)> {
    let t = Table::of(table);
    let lines = t.collapse.then(|| Lines::of(&t));
    let none = lines.as_ref().map(|_| Sides::default());
    let mut out = vec![(table, none)];
    let mut r = 0;
    for g in &t.groups {
        if !g.node.is_null() {
            out.push((g.node, none));
        }
        for row in &g.rows {
            out.push((row.node, none));
            for cell in &row.cells {
                let sides = lines.as_ref().map(|l| {
                    let span = cell.col..cell.col + cell.span;
                    let widest = |line: &[Edge]| {
                        line[span.clone()].iter().copied().fold(Edge::default(), |m, e| {
                            if e.width > m.width {
                                e
                            } else {
                                m
                            }
                        })
                    };
                    let e = [
                        widest(&l.h[r]),
                        l.v[r][cell.col + cell.span],
                        widest(&l.h[r + 1]),
                        l.v[r][cell.col],
                    ];
                    let color = e
                        .iter()
                        .fold(Edge::default(), |m, e| if e.width > m.width { *e } else { m })
                        .color;
                    Sides { widths: e.map(|e| e.width), color }
                });
                out.push((cell.node, sides));
            }
            r += 1;
        }
    }
    out
}

/// Forgets the collapsed lines of `part` and of the table parts inside it.
///
/// # Safety
/// `part` and its children must be live.
pub unsafe fn forget_lines(part: *mut Node) {
    if (*part).table_lines.take().is_some()
        && matches!((*part).kind, Tag::Table | Tag::Thead | Tag::Tbody | Tag::Tfoot | Tag::Tr)
    {
        for &c in &(*part).children {
            forget_lines(c);
        }
    }
}

/// What of its lines `lines` a cell paints: Chromium paints a collapsed line of width `w` on the
/// boundary `b` (in the page, CSS px) at device-pixel-rounded `round((b - w / 2) * dpr) / dpr`,
/// and the cells on its two sides paint the parts of it inside their snapped frames.
/// `exact` and `snapped` are the cell's `[left, top, right, bottom]` edges in the page.
pub fn painted(lines: Sides, exact: [f32; 4], snapped: [f32; 4], dpr: f32) -> Sides {
    let [top, right, bottom, left] = lines.widths;
    let scale = if dpr > 0.0 && dpr.is_finite() { dpr } else { 1.0 };
    let line_start = |w: f32, e: f32| ((e - w / 2.0) * scale + 0.5).floor() / scale;
    let start = |w: f32, e: f32, s: f32| {
        if w > 0.0 {
            (line_start(w, e) + w - s).clamp(0.0, w)
        } else {
            0.0
        }
    };
    let end = |w: f32, e: f32, s: f32| {
        if w > 0.0 {
            (s - line_start(w, e)).clamp(0.0, w)
        } else {
            0.0
        }
    };
    Sides {
        widths: [
            start(top, exact[1], snapped[1]),
            end(right, exact[2], snapped[2]),
            end(bottom, exact[3], snapped[3]),
            start(left, exact[0], snapped[0]),
        ],
        color: lines.color,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn border_style_rank_orders_css_styles_and_marks_hidden() {
        assert_eq!(border_style_rank("double"), Some(8));
        assert_eq!(border_style_rank("SOLID"), Some(7));
        assert_eq!(border_style_rank("dashed"), Some(6));
        assert_eq!(border_style_rank("dotted"), Some(5));
        assert_eq!(border_style_rank("ridge"), Some(4));
        assert_eq!(border_style_rank("outset"), Some(3));
        assert_eq!(border_style_rank("groove"), Some(2));
        assert_eq!(border_style_rank("inset"), Some(1));
        assert_eq!(border_style_rank("none"), Some(0));
        assert_eq!(border_style_rank("hidden"), None);
    }

    #[test]
    fn winner_applies_css_conflict_resolution_precedence() {
        let thin_cell = Edge { width: 1.0, color: 1, style: 7, hidden: false, origin: 4 };
        let wide_table = Edge { width: 3.0, color: 2, style: 5, hidden: false, origin: 0 };
        assert_eq!(winner(&[thin_cell, wide_table]), wide_table);

        let same_w_solid = Edge { width: 2.0, color: 10, style: 7, hidden: false, origin: 2 };
        let same_w_dashed = Edge { width: 2.0, color: 11, style: 6, hidden: false, origin: 4 };
        assert_eq!(winner(&[same_w_dashed, same_w_solid]), same_w_solid);

        let row_edge = Edge { width: 2.0, color: 20, style: 7, hidden: false, origin: 3 };
        let cell_edge = Edge { width: 2.0, color: 21, style: 7, hidden: false, origin: 4 };
        assert_eq!(winner(&[row_edge, cell_edge]), cell_edge);

        // Tie keeps earlier edge
        let earlier = Edge { width: 2.0, color: 30, style: 7, hidden: false, origin: 4 };
        let later = Edge { width: 2.0, color: 31, style: 7, hidden: false, origin: 4 };
        assert_eq!(winner(&[earlier, later]), earlier);

        // Hidden suppresses all other borders
        let hidden = Edge { width: 10.0, color: 99, style: 0, hidden: true, origin: 0 };
        let w = winner(&[wide_table, hidden]);
        assert!(w.hidden);
        assert_eq!(w.width, 0.0);
    }

    #[test]
    fn lines_cell_and_table_return_halved_widest_edges() {
        let e = |width: f32| Edge { width, color: 0, style: 7, hidden: false, origin: 4 };
        let lines = Lines {
            h: vec![
                vec![e(2.0), e(4.0)],
                vec![e(1.0), e(3.0)],
            ],
            v: vec![vec![e(2.0), e(0.0), e(6.0)]],
        };
        let spanned = Cell { node: std::ptr::null_mut(), col: 0, span: 2 };
        assert_eq!(
            lines.cell(0, &spanned),
            Rect { top: 2.0, bottom: 1.5, left: 1.0, right: 3.0 }
        );
        assert_eq!(
            lines.table(),
            Rect { top: 2.0, bottom: 1.5, left: 1.0, right: 3.0 }
        );
    }

    #[test]
    fn collapsed_border_painted_rounds_on_device_pixels_across_dpr() {
        let top_cell_lines = Sides { widths: [0.0, 0.0, 1.0, 0.0], color: 0xFFE5_E5E5 };
        let bot_cell_lines = Sides { widths: [1.0, 0.0, 0.0, 0.0], color: 0xFFE5_E5E5 };
        let top_edges = [24.0, 168.0, 378.0, 208.0];
        let bot_edges = [24.0, 208.0, 378.0, 245.0];

        // 1x: boundary 208 - 0.5 = 207.5 rounds to 208 -> full 1px in bottom cell.
        assert!((painted(top_cell_lines, top_edges, top_edges, 1.0).widths[2] - 0.0).abs() < 1e-4);
        assert!((painted(bot_cell_lines, bot_edges, bot_edges, 1.0).widths[0] - 1.0).abs() < 1e-4);

        // 2x: 207.5 * 2 = 415 -> 0.5px in top cell + 0.5px in bottom cell.
        assert!((painted(top_cell_lines, top_edges, top_edges, 2.0).widths[2] - 0.5).abs() < 1e-4);
        assert!((painted(bot_cell_lines, bot_edges, bot_edges, 2.0).widths[0] - 0.5).abs() < 1e-4);

        // 3x: 207.5 * 3 = 622.5 rounds to 623 (207.667) -> 1/3 px in top cell + 2/3 px in bottom cell.
        assert!((painted(top_cell_lines, top_edges, top_edges, 3.0).widths[2] - (1.0 / 3.0)).abs() < 1e-4);
        assert!((painted(bot_cell_lines, bot_edges, bot_edges, 3.0).widths[0] - (2.0 / 3.0)).abs() < 1e-4);

        // Non-positive or non-finite DPR falls back to 1.0
        assert_eq!(painted(bot_cell_lines, bot_edges, bot_edges, 0.0), painted(bot_cell_lines, bot_edges, bot_edges, 1.0));
        assert_eq!(painted(bot_cell_lines, bot_edges, bot_edges, f32::NAN), painted(bot_cell_lines, bot_edges, bot_edges, 1.0));
    }
}
