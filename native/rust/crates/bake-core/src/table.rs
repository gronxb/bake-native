//! Table layout: a `<table>` and its parts, laid out by their tags as Chromium does (LayoutNG's
//! table algorithm: CSS 2.1 §17.5.2.2 automatic table layout, css-tables-3 §3.9 width
//! distribution). The user-agent sheet keeps every part `display: block`; taffy reaches a table
//! through the inline hook (vendored taffy patch 4: [`hook`]), which lays out its captions, row
//! groups, rows and cells itself. Each cell's children sit in an anonymous content box
//! ([`crate::layout::TaffyLayout`] makes it), so `vertical-align` moves the content box, never
//! the children a cached layout placed.
//!
//! - Columns: each column's min-content and max-content widths are the widest of its cells'
//!   (a cell with a fixed `width` makes its column constrained: its max is that width, at least
//!   its min). The table's width (its `width`, or the available width clamped to its min and max)
//!   is never below the columns' mins; it is distributed over the columns with Chromium's guesses
//!   (min, specified, max, above max), each column's share truncated to a LayoutUnit and the last
//!   growing column taking the remainder.
//! - Rows: as tall as their tallest cell (a cell's `height` is a minimum) or their own `height`;
//!   every cell fills its row, its content box placed by `vertical-align` (top, middle, bottom).
//! - Groups: the first `<thead>` on top, the first `<tfoot>` at the bottom, the rest in order;
//!   captions above or below the grid (`caption-side`), as wide as the table less their margins.
//! - `border-collapse: collapse`: each line between cells has the winning border of the cells,
//!   rows, row groups and table that meet on it (CSS 2.1 §17.6.2.1); each cell's layout border is
//!   half of its lines, the table's is half of its outer lines. The cells paint the lines, rows,
//!   groups and the table none ([`collapsed_sides`]); [`painted`] splits each line between the
//!   cells on its two sides where Chromium paints it.
//!
//! What is not laid out here fails closed instead ([`unsupported_reason`]): `separate` borders
//! (and their `border-spacing`), cells aligned by baseline, collapsed lines on the table's outer
//! edges or not solid, rowspan, percentage or min / max sizes on cells, a table height, cells
//! with `colSpan` that Chromium would widen columns for.
#![allow(unsafe_op_in_unsafe_fn)]

use taffy::prelude::{AvailableSpace, Dimension, Line, NodeId, Rect, Size};
use taffy::{
    BoxSizing, InlineHost, Layout, LayoutInput, LayoutOutput, MaybeResolve, OofPositioningArea, Point,
    RequestedAxis, ResolveOrZero, RunMode, SizingMode,
};

use crate::node::Node;
use crate::tags::{Tag, DISPLAY_BLOCK, DISPLAY_FLEX, DISPLAY_NONE};

/// A cell of the grid: `span` columns from `col`.
pub struct Cell {
    pub node: *mut Node,
    pub col: usize,
    pub span: usize,
}

pub struct Row {
    pub node: *mut Node,
    pub cells: Vec<Cell>,
}

/// A row group; `node` is null for rows written directly in the table (which fail closed).
pub struct Group {
    pub node: *mut Node,
    pub rows: Vec<Row>,
}

/// A table's parts as they are laid out.
pub struct Table {
    pub node: *mut Node,
    pub captions: Vec<*mut Node>,
    /// In layout order: the first `<thead>`, the other groups, the first `<tfoot>`.
    pub groups: Vec<Group>,
    pub cols: usize,
    /// Children that take no part in the table (hidden parts, or elements a table cannot hold).
    pub hidden: Vec<*mut Node>,
    pub collapse: bool,
}

unsafe fn shown(n: *const Node) -> bool {
    !(*n).removed && (*n).computed.display != DISPLAY_NONE
}

/// The columns a cell spans: its `colspan` (1 to 1000, as HTML clamps it; 0 or garbage is 1).
pub unsafe fn colspan(cell: *const Node) -> usize {
    (*cell)
        .get_attr("colspan")
        .and_then(|v| v.trim().parse::<u32>().ok())
        .map_or(1, |v| v.clamp(1, 1000) as usize)
}

impl Table {
    /// # Safety
    /// `table` and its subtree must be live.
    pub unsafe fn of(table: *mut Node) -> Table {
        let collapse = (*table)
            .css_computed
            .as_deref()
            .is_some_and(|c| c.c1.border_collapse == bake_css::CssBorderCollapse::Collapse);
        let mut t = Table { node: table, captions: Vec::new(), groups: Vec::new(), cols: 0, hidden: Vec::new(), collapse };
        let mut groups: Vec<Group> = Vec::new();
        for &c in &(*table).children {
            if (*c).removed {
                continue;
            }
            if !shown(c) {
                t.hidden.push(c);
                continue;
            }
            match (*c).kind {
                Tag::Caption => t.captions.push(c),
                Tag::Thead | Tag::Tbody | Tag::Tfoot => {
                    let rows = rows_of(c, &mut t.hidden);
                    groups.push(Group { node: c, rows });
                }
                Tag::Tr => {
                    let row = row_of(c, &mut t.hidden);
                    match groups.last_mut() {
                        Some(g) if g.node.is_null() => g.rows.push(row),
                        _ => groups.push(Group { node: std::ptr::null_mut(), rows: vec![row] }),
                    }
                }
                _ => t.hidden.push(c),
            }
        }
        let first = |groups: &[Group], kind: Tag| groups.iter().position(|g| !g.node.is_null() && (*g.node).kind == kind);
        if let Some(i) = first(&groups, Tag::Thead) {
            let g = groups.remove(i);
            groups.insert(0, g);
        }
        if let Some(i) = first(&groups, Tag::Tfoot) {
            let g = groups.remove(i);
            groups.push(g);
        }
        t.cols = groups
            .iter()
            .flat_map(|g| g.rows.iter())
            .map(|r| r.cells.last().map_or(0, |c| c.col + c.span))
            .max()
            .unwrap_or(0);
        t.groups = groups;
        t
    }

    pub fn rows(&self) -> impl Iterator<Item = &Row> {
        self.groups.iter().flat_map(|g| g.rows.iter())
    }
}

unsafe fn rows_of(group: *mut Node, hidden: &mut Vec<*mut Node>) -> Vec<Row> {
    let mut rows = Vec::new();
    for &r in &(*group).children {
        if (*r).removed {
            continue;
        }
        if shown(r) && (*r).kind == Tag::Tr {
            rows.push(row_of(r, hidden));
        } else {
            hidden.push(r);
        }
    }
    rows
}

unsafe fn row_of(row: *mut Node, hidden: &mut Vec<*mut Node>) -> Row {
    let mut cells = Vec::new();
    let mut col = 0;
    for &c in &(*row).children {
        if (*c).removed {
            continue;
        }
        if shown(c) && matches!((*c).kind, Tag::Td | Tag::Th) {
            let span = colspan(c);
            cells.push(Cell { node: c, col, span });
            col += span;
        } else {
            hidden.push(c);
        }
    }
    Row { node: row, cells }
}

// --- Collapsed borders ---------------------------------------------------------------------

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
    let rank = match style.to_ascii_lowercase().as_str() {
        "double" => 8,
        "solid" => 7,
        "dashed" => 6,
        "dotted" => 5,
        "ridge" => 4,
        "outset" => 3,
        "groove" => 2,
        "inset" => 1,
        "hidden" => return Edge { hidden: true, origin, ..Edge::default() },
        _ => 0,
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
            || (e.width == best.width && (e.style > best.style || (e.style == best.style && e.origin > best.origin)));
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
        let widest = |it: &mut dyn Iterator<Item = &Edge>| it.fold(0.0f32, |m, e| m.max(e.width)) / 2.0;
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
                    let widest = |line: &[Edge]| line[span.clone()].iter().copied().fold(Edge::default(), |m, e| if e.width > m.width { e } else { m });
                    let e = [widest(&l.h[r]), l.v[r][cell.col + cell.span], widest(&l.h[r + 1]), l.v[r][cell.col]];
                    let color = e.iter().fold(Edge::default(), |m, e| if e.width > m.width { *e } else { m }).color;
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
    if (*part).table_lines.take().is_some() && matches!((*part).kind, Tag::Table | Tag::Thead | Tag::Tbody | Tag::Tfoot | Tag::Tr) {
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
    let start = |w: f32, e: f32, s: f32| if w > 0.0 { (line_start(w, e) + w - s).clamp(0.0, w) } else { 0.0 };
    let end = |w: f32, e: f32, s: f32| if w > 0.0 { (s - line_start(w, e)).clamp(0.0, w) } else { 0.0 };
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

/// Why the table `table` cannot be laid out and painted as Chromium does, if it cannot: what
/// this module does not implement, for the build to fail closed on (`-bake-unsupported`).
///
/// # Safety
/// The table's nodes must be live.
/// True when every `<tr>` in `t` is laid out by flexbox (`display: flex`) instead of CSS table
/// row layout (e.g. shadcn/ui Calendar on `react-day-picker` v10 where `tr.weekdays` and `tr.week`
/// use `display: flex`). Such tables stack their row groups vertically without collapsing child
/// margins (matching Chromium's `table-row-group` BFC) and delegate each flex row to Taffy flexbox.
unsafe fn is_flex_rows_table(t: &Table) -> bool {
    if !t.captions.is_empty() || t.groups.is_empty() {
        return false;
    }
    let mut saw_row = false;
    for g in &t.groups {
        if g.node.is_null() {
            return false;
        }
        if (*g.node).computed.display != DISPLAY_BLOCK
            || (*g.node).computed.position != crate::sticky::POSITION_STATIC
        {
            return false;
        }
        for row in &g.rows {
            saw_row = true;
            if (*row.node).computed.display != DISPLAY_FLEX {
                return false;
            }
            for cell in &row.cells {
                if cell.span != 1 {
                    return false;
                }
            }
        }
    }
    saw_row
}

pub unsafe fn unsupported_reason(table: *const Node) -> Option<String> {
    use bake_css::{CssBorderCollapse, CssDirection, CssVerticalAlign, Length};
    let n = &*table;
    if n.kind != Tag::Table || n.removed || n.computed.is_hidden() {
        return None;
    }
    let css = n.css_computed.as_deref()?;
    let no = |what: &str, instead: &str| Some(format!("{what}, which native targets do not lay out. Instead: {instead}"));
    if css.c1.border_collapse == CssBorderCollapse::Separate {
        return no(
            "uses `border-collapse: separate` (with its `border-spacing`)",
            "set `border-collapse: collapse` (Tailwind's preflight does)",
        );
    }
    if css.direction == CssDirection::Rtl {
        return no("is right to left (`direction: rtl`)", "lay the table out left to right");
    }
    if n.computed.display != DISPLAY_BLOCK {
        return no("has a `display` of its own", "leave the table's `display` alone");
    }
    if !matches!(css.height, Length::Auto) || !matches!(css.min_width, Length::Auto | Length::Px(0.0)) || !matches!(css.max_width, Length::None) {
        return no("has a `height`, `min-width` or `max-width`", "size the table by its `width` and its rows");
    }
    let t = Table::of(table as *mut Node);
    let flex_rows = is_flex_rows_table(&t);
    let shown = |c: *mut Node| !(*c).removed && (*c).computed.display != DISPLAY_NONE;
    let part = |c: *mut Node, kinds: &[Tag]| kinds.contains(&(*c).kind);
    for &c in n.children.iter().filter(|&&c| shown(c)) {
        if !part(c, &[Tag::Caption, Tag::Thead, Tag::Tbody, Tag::Tfoot, Tag::Tr]) {
            return no("has a child that is no `<caption>`, row group or `<tr>`", "put content in cells");
        }
    }
    let mut parts: Vec<*mut Node> = t.captions.clone();
    for g in &t.groups {
        if !g.node.is_null() {
            parts.push(g.node);
            if (*g.node).children.iter().any(|&c| shown(c) && !part(c, &[Tag::Tr])) {
                return no("has a row group with a child that is no `<tr>`", "put rows in row groups");
            }
        }
        for row in &g.rows {
            if !flex_rows {
                parts.push(row.node);
            }
            if (*row.node).children.iter().any(|&c| shown(c) && !part(c, &[Tag::Td, Tag::Th])) {
                return no("has a row with a child that is no `<td>` or `<th>`", "put content in cells");
            }
            // Chromium exposes a <th> beside a <td> as a rowheader; native exposes every <th> as a
            // columnheader, so a row mixing them fails closed.
            let kinds = || row.cells.iter().map(|c| (*c.node).kind);
            if kinds().any(|k| k == Tag::Th) && kinds().any(|k| k == Tag::Td) {
                return no(
                    "has a header cell (`<th>`) in a row with data cells, which Chromium exposes as a row header",
                    "use `<th>` only in rows of header cells (shadcn's `TableHead` in `TableHeader`)",
                );
            }
            if !flex_rows {
                let height = (*row.node).css_computed.as_deref().map(|c| c.height);
                if !matches!(height, None | Some(Length::Auto | Length::Px(_))) {
                    return no("has a row with a percentage `height`", "give rows a fixed height");
                }
            }
            for cell in &row.cells {
                if !flex_rows {
                    parts.push(cell.node);
                    let Some(c) = (*cell.node).css_computed.as_deref() else { continue };
                    if !matches!(c.vertical_align, CssVerticalAlign::Top | CssVerticalAlign::Middle | CssVerticalAlign::Bottom) {
                        return no(
                            "aligns a cell by its baseline (`vertical-align`; a row outside a `<thead>`, `<tbody>` or `<tfoot>` inherits `baseline`)",
                            "put rows in row groups, or set `vertical-align: top`, `middle` or `bottom` on the cells",
                        );
                    }
                    if !matches!(c.width, Length::Auto | Length::Px(_)) || !matches!(c.height, Length::Auto | Length::Px(_)) {
                        return no("sizes a cell by a percentage", "give cells fixed sizes or none");
                    }
                    if !matches!(c.min_width, Length::Auto | Length::Px(0.0)) || !matches!(c.max_width, Length::None) {
                        return no("gives a cell a `min-width` or `max-width`", "give cells a fixed `width` or none");
                    }
                }
                if (*cell.node).get_attr("rowspan").is_some_and(|v| v.trim().parse::<u32>().map_or(true, |s| s != 1)) {
                    return no("spans rows (`rowSpan`)", "repeat the cell in each row");
                }
            }
        }
    }
    for &p in &parts {
        if (*p).computed.display != DISPLAY_BLOCK {
            return no("gives a table part a `display` of its own", "leave the `display` of captions, row groups, rows and cells alone");
        }
        if (*p).computed.position != crate::sticky::POSITION_STATIC {
            return no("positions a table part", "position the table, or what is in its cells");
        }
    }
    if let Some(why) = n.table_layout_reason {
        return no(why, "give every column a cell of its own, as wide as the cells that span it");
    }
    let lines = Lines::of(&t);
    let outer = lines.h.first().into_iter().chain(lines.h.last()).flatten()
        .chain(lines.v.iter().filter_map(|l| l.first()))
        .chain(lines.v.iter().filter_map(|l| l.last()));
    if outer.into_iter().any(|e| e.width > 0.0) {
        return no(
            "draws a collapsed border on the table's outer edge",
            "draw borders only between rows and cells (shadcn's `border-b` rows with a `border-0` last row)",
        );
    }
    let all = lines.h.iter().chain(&lines.v).flatten();
    if all.into_iter().any(|e| e.width > 0.0 && e.style != 7) {
        return no("draws a collapsed border that is not solid", "draw solid borders");
    }
    let mut r = 0;
    for g in &t.groups {
        for row in &g.rows {
            for cell in &row.cells {
                let span = cell.col..cell.col + cell.span;
                let mut colors = lines.h[r][span.clone()].iter().chain(&lines.h[r + 1][span])
                    .chain([&lines.v[r][cell.col], &lines.v[r][cell.col + cell.span]])
                    .filter(|e| e.width > 0.0)
                    .map(|e| e.color);
                if let Some(first) = colors.next() {
                    if colors.any(|c| c != first) {
                        return no("meets collapsed borders of different colors at one cell", "draw a table's borders in one color");
                    }
                }
            }
            r += 1;
        }
    }
    None
}

// --- Layout ----------------------------------------------------------------------------------

fn calc(h: taffy::CalcHandle, basis: f32) -> f32 {
    taffy::resolve_length_percentage_calc(h, basis)
}

/// A fixed length (not a percentage, calc or keyword).
fn fixed(d: Dimension) -> Option<f32> {
    let raw = d.into_raw();
    (raw.tag() == taffy::CompactLength::LENGTH_TAG).then(|| raw.value())
}

struct Col {
    min: f32,
    max: f32,
    constrained: bool,
}

/// Chromium's distribution of `target` over the columns (`DistributeInlineSizeToComputedInlineSizeAuto`,
/// without percentage columns, which fail closed): the first guess at least as wide as the target
/// (all at min; constrained columns growing to their max; then the others; then everything
/// above max), each growing column's share truncated to a LayoutUnit and the last one taking the
/// remainder.
fn distribute(cols: &[Col], target: f32) -> Vec<f32> {
    let lu = taffy::layout_unit;
    let g_min: f32 = cols.iter().map(|c| c.min).sum();
    let g_spec: f32 = cols.iter().map(|c| if c.constrained { c.max } else { c.min }).sum();
    let g_max: f32 = cols.iter().map(|c| c.max).sum();
    let target = target.max(g_min);
    let mut out: Vec<f32> = cols.iter().map(|c| c.min).collect();
    // Grows the columns `pick` selects from `from(c)` by their share (`weight(c)` of `total`) of
    // `increase`; the last one takes the remainder.
    let grow = |out: &mut Vec<f32>, pick: &dyn Fn(&Col) -> bool, from: &dyn Fn(&Col) -> f32, weight: &dyn Fn(&Col) -> f32, increase: f32| {
        let total: f32 = cols.iter().filter(|c| pick(c)).map(weight).sum();
        let count = cols.iter().filter(|c| pick(c)).count();
        let mut given = 0.0;
        let mut last = None;
        for (i, c) in cols.iter().enumerate() {
            if !pick(c) {
                continue;
            }
            let delta = if total > 0.0 { lu(increase * weight(c) / total) } else { lu(increase / count as f32) };
            out[i] = from(c) + delta;
            given += delta;
            last = Some(i);
        }
        if let Some(i) = last {
            out[i] += increase - given;
        }
    };
    if target <= g_min {
        return out;
    }
    if target <= g_spec {
        grow(&mut out, &|c| c.constrained, &|c| c.min, &|c| c.max - c.min, target - g_min);
        return out;
    }
    for (i, c) in cols.iter().enumerate() {
        if c.constrained {
            out[i] = c.max;
        }
    }
    if target <= g_max {
        grow(&mut out, &|c| !c.constrained, &|c| c.min, &|c| c.max - c.min, target - g_spec);
        return out;
    }
    for (i, c) in cols.iter().enumerate() {
        out[i] = c.max;
    }
    let extra = target - g_max;
    if cols.iter().any(|c| !c.constrained) {
        grow(&mut out, &|c| !c.constrained, &|c| c.max, &|c| c.max, extra);
    } else {
        grow(&mut out, &|_| true, &|c| c.max, &|c| c.max, extra);
    }
    out
}

fn size_input(width: AvailableSpace, known_width: Option<f32>, run_mode: RunMode) -> LayoutInput {
    LayoutInput {
        run_mode,
        sizing_mode: SizingMode::InherentSize,
        axis: if known_width.is_some() { RequestedAxis::Vertical } else { RequestedAxis::Horizontal },
        known_dimensions: Size { width: known_width, height: None },
        known_dimensions_are_definite: Size { width: true, height: true },
        parent_size: Size { width: known_width, height: None },
        available_space: Size { width, height: AvailableSpace::MaxContent },
        vertical_margins_are_collapsible: Line::FALSE,
    }
}

fn place(host: &mut dyn InlineHost<*mut Node>, id: NodeId, order: u32, x: f32, y: f32, w: f32, h: f32, border: Rect<f32>, padding: Rect<f32>, margin: Rect<f32>) {
    let layout = Layout {
        order,
        location: Point { x, y },
        size: Size { width: w, height: h },
        border,
        padding,
        margin,
        ..Layout::new()
    };
    host.set_child_layout(id, &layout);
}

/// `vertical-align` of a cell: 0 top (and baseline, which fails closed), 1 middle, 2 bottom.
unsafe fn valign(cell: *const Node) -> u8 {
    match (*cell).css_computed.as_deref().map(|c| c.vertical_align) {
        Some(bake_css::CssVerticalAlign::Middle) => 1,
        Some(bake_css::CssVerticalAlign::Bottom) => 2,
        _ => 0,
    }
}

/// The inline hook (vendored taffy patch 4): lays out a `<table>`, None for any other box.
pub fn hook(host: &mut dyn InlineHost<*mut Node>, id: NodeId, inputs: LayoutInput) -> Option<LayoutOutput> {
    let ptr = *host.node_context(id)?;
    // SAFETY: a layout node's context is its live document node (or null).
    if ptr.is_null() || unsafe { (*ptr).kind } != Tag::Table {
        return None;
    }
    Some(unsafe { layout(host, id, ptr, inputs) })
}

unsafe fn layout_flex_rows(
    host: &mut dyn InlineHost<*mut Node>,
    id: NodeId,
    t: &Table,
    inputs: LayoutInput,
) -> LayoutOutput {
    let style = host.node_style(id).clone();
    let pw = inputs.parent_size.width;
    let perform = inputs.run_mode == RunMode::PerformLayout;
    let tb = style.border.resolve_or_zero(pw, calc);
    let tp = style.padding.resolve_or_zero(pw, calc);
    let inset = Rect {
        top: tb.top + tp.top,
        right: tb.right + tp.right,
        bottom: tb.bottom + tp.bottom,
        left: tb.left + tp.left,
    };

    // Determine table outer width: explicit/known width if resolvable, else max intrinsic width
    // across all flex rows (e.g. `<table class="w-full">` inside `<div class="w-fit">`).
    let mut max_row_w = 0.0f32;
    for g in &t.groups {
        for row in &g.rows {
            let rlid = (*row.node).layout_id;
            let rstyle = host.node_style(rlid).clone();
            let rm = rstyle.margin.map(|m| m.maybe_resolve(pw, calc).unwrap_or(0.0));
            let avail_w = match inputs.known_dimensions.width {
                Some(w) => AvailableSpace::Definite((w - inset.left - inset.right - rm.left - rm.right).max(0.0)),
                None => match inputs.available_space.width {
                    AvailableSpace::Definite(w) => {
                        AvailableSpace::Definite((w - inset.left - inset.right - rm.left - rm.right).max(0.0))
                    }
                    other => other,
                },
            };
            let mut probe = size_input(avail_w, None, RunMode::ComputeSize);
            probe.sizing_mode = inputs.sizing_mode;
            let rw = host.layout_child(rlid, probe).size.width + rm.left + rm.right;
            if rw > max_row_w {
                max_row_w = rw;
            }
        }
    }
    let specified_w = inputs
        .known_dimensions
        .width
        .or_else(|| style.size.width.maybe_resolve(pw, calc));
    let width = match specified_w {
        Some(w) => w.max(max_row_w + inset.left + inset.right),
        None => {
            let natural = max_row_w + inset.left + inset.right;
            match inputs.available_space.width {
                AvailableSpace::Definite(aw) => natural.min(aw).max(max_row_w + inset.left + inset.right),
                _ => natural,
            }
        }
    };
    let content_w = (width - inset.left - inset.right).max(0.0);

    let mut y = inset.top;
    let mut oof = taffy::OofCandidates::new();
    for (gi, g) in t.groups.iter().enumerate() {
        let group_y = y;
        let mut gy = 0.0f32;
        for (ri, row) in g.rows.iter().enumerate() {
            let rlid = (*row.node).layout_id;
            let rstyle = host.node_style(rlid).clone();
            let rm = rstyle.margin.map(|m| m.maybe_resolve(Some(content_w), calc).unwrap_or(0.0));
            let rborder = rstyle.border.resolve_or_zero(Some(content_w), calc);
            let rpad = rstyle.padding.resolve_or_zero(Some(content_w), calc);
            let row_w = (content_w - rm.left - rm.right).max(0.0);
            let mut r_in = size_input(
                AvailableSpace::Definite(row_w),
                Some(row_w),
                if perform { RunMode::PerformLayout } else { RunMode::ComputeSize },
            );
            r_in.parent_size.width = Some(content_w);
            r_in.axis = RequestedAxis::Both;
            let mut r_out = host.layout_child(rlid, r_in);
            let row_h = r_out.size.height;
            gy += rm.top;
            if perform {
                place(host, rlid, ri as u32, rm.left, gy, r_out.size.width, row_h, rborder, rpad, rm);
                if !r_out.oof_candidates.is_empty() {
                    r_out.oof_candidates.translate(Point {
                        x: inset.left + rm.left,
                        y: group_y + gy,
                    });
                    oof.append(&mut r_out.oof_candidates);
                }
            }
            gy += row_h + rm.bottom;
        }
        if perform && !g.node.is_null() {
            place(
                host,
                (*g.node).layout_id,
                gi as u32,
                inset.left,
                group_y,
                content_w,
                gy,
                Rect::zero(),
                Rect::zero(),
                Rect::zero(),
            );
        }
        y += gy;
    }
    let height = y + inset.bottom;

    if perform {
        for &n in &t.hidden {
            host.hide_child((*n).layout_id);
            place(host, (*n).layout_id, 0, 0.0, 0.0, 0.0, 0.0, Rect::zero(), Rect::zero(), Rect::zero());
        }
    }

    let mut out = LayoutOutput::from_outer_size(Size { width, height });
    if perform {
        out.oof_candidates = oof;
        out.oof_positioning_area = Some(OofPositioningArea {
            size: Size { width: width - tb.left - tb.right, height: height - tb.top - tb.bottom },
            offset: Point { x: tb.left, y: tb.top },
        });
    }
    out
}

unsafe fn layout(host: &mut dyn InlineHost<*mut Node>, id: NodeId, table: *mut Node, inputs: LayoutInput) -> LayoutOutput {
    let t = Table::of(table);
    if is_flex_rows_table(&t) {
        return layout_flex_rows(host, id, &t, inputs);
    }
    let lines = t.collapse.then(|| Lines::of(&t));
    let style = host.node_style(id).clone();
    let pw = inputs.parent_size.width;
    let perform = inputs.run_mode == RunMode::PerformLayout;
    let (tb, tp) = match &lines {
        Some(l) => (l.table(), Rect::zero()),
        None => (style.border.resolve_or_zero(pw, calc), style.padding.resolve_or_zero(pw, calc)),
    };
    let inset = Rect { top: tb.top + tp.top, right: tb.right + tp.right, bottom: tb.bottom + tp.bottom, left: tb.left + tp.left };

    // Cells: their layout borders and intrinsic widths.
    struct Box {
        lid: NodeId,
        content: NodeId,
        border: Rect<f32>,
        min: f32,
        max: f32,
        fixed: Option<f32>,
        node: *mut Node,
        col: usize,
        span: usize,
    }
    let mut rows: Vec<Vec<Box>> = Vec::new();
    let mut r = 0;
    for g in &t.groups {
        for row in &g.rows {
            let mut boxes = Vec::with_capacity(row.cells.len());
            for cell in &row.cells {
                let lid = (*cell.node).layout_id;
                let cstyle = host.node_style(lid).clone();
                let border = match &lines {
                    Some(l) => l.cell(r, cell),
                    None => cstyle.border.resolve_or_zero(pw, calc),
                };
                let bh = border.left + border.right;
                let content = host.child_id(lid, 0);
                let min = host.layout_child(content, size_input(AvailableSpace::MinContent, None, RunMode::ComputeSize)).size.width + bh;
                let max = host.layout_child(content, size_input(AvailableSpace::MaxContent, None, RunMode::ComputeSize)).size.width + bh;
                let padding = cstyle.padding.resolve_or_zero(pw, calc);
                let fixed = fixed(cstyle.size.width).map(|w| match cstyle.box_sizing {
                    BoxSizing::BorderBox => w,
                    BoxSizing::ContentBox => w + padding.left + padding.right + bh,
                });
                boxes.push(Box { lid, content, border, min, max: max.max(min), fixed, node: cell.node, col: cell.col, span: cell.span });
            }
            rows.push(boxes);
            r += 1;
        }
    }

    // Columns: the widest of their single-column cells; a fixed width makes a column constrained
    // (constrained cells win over the others for its max).
    let mut cols: Vec<Col> = (0..t.cols).map(|_| Col { min: 0.0, max: 0.0, constrained: false }).collect();
    for b in rows.iter().flatten().filter(|b| b.span == 1) {
        let c = &mut cols[b.col];
        c.min = c.min.max(b.min);
        match b.fixed {
            Some(w) => {
                let w = w.max(b.min);
                c.max = if c.constrained { c.max.max(w) } else { w };
                c.constrained = true;
            }
            None if !c.constrained => c.max = c.max.max(b.max),
            None => {}
        }
        c.max = c.max.max(c.min);
    }
    for c in &mut cols {
        c.max = c.max.max(c.min);
    }
    // Chromium spreads a spanning cell's widths over its columns; here they must fit already.
    let mut reached = vec![false; t.cols];
    for b in rows.iter().flatten().filter(|b| b.span == 1) {
        reached[b.col] = true;
    }
    (*table).table_layout_reason = if reached.contains(&false) {
        Some("has a column that only cells with `colSpan` reach")
    } else if rows.iter().flatten().filter(|b| b.span > 1).any(|b| {
        let cs = &cols[b.col..b.col + b.span];
        b.min > cs.iter().map(|c| c.min).sum::<f32>() + 0.01 || b.max > cs.iter().map(|c| c.max).sum::<f32>() + 0.01
    }) {
        Some("has a cell with `colSpan` wider than the columns it spans")
    } else {
        None
    };
    let grid_min: f32 = cols.iter().map(|c| c.min).sum::<f32>() + inset.left + inset.right;
    let grid_max: f32 = cols.iter().map(|c| c.max).sum::<f32>() + inset.left + inset.right;
    let mut caption_min = 0.0f32;
    for &cap in &t.captions {
        let lid = (*cap).layout_id;
        let m = host.node_style(lid).margin.map(|m| m.maybe_resolve(pw, calc).unwrap_or(0.0));
        let w = host.layout_child(lid, size_input(AvailableSpace::MinContent, None, RunMode::ComputeSize)).size.width;
        caption_min = caption_min.max(w + m.left + m.right);
    }
    let min_w = grid_min.max(caption_min);
    let max_w = grid_max.max(caption_min);
    let width = if let Some(w) = inputs.known_dimensions.width {
        w.max(min_w)
    } else if let Some(w) = style.size.width.maybe_resolve(pw, calc) {
        let w = match style.box_sizing {
            BoxSizing::BorderBox => w,
            BoxSizing::ContentBox => w + inset.left + inset.right,
        };
        w.max(min_w)
    } else {
        match inputs.available_space.width {
            AvailableSpace::Definite(a) => max_w.min(a).max(min_w),
            AvailableSpace::MinContent => min_w,
            AvailableSpace::MaxContent => max_w,
        }
    };
    if inputs.run_mode == RunMode::ComputeSize && inputs.axis == RequestedAxis::Horizontal {
        return LayoutOutput::from_outer_size(Size { width, height: 0.0 });
    }

    let grid_w = (width - inset.left - inset.right).max(0.0);
    let widths = distribute(&cols, grid_w);
    let mut col_x = Vec::with_capacity(widths.len() + 1);
    let mut x = 0.0;
    for w in &widths {
        col_x.push(x);
        x += w;
    }
    col_x.push(x);

    // Captions.
    let mut y = 0.0f32;
    let mut caption_place: Vec<(NodeId, f32, f32, f32, f32, Rect<f32>)> = Vec::new();
    let side_of = |cap: *mut Node| {
        (*cap).css_computed.as_deref().is_some_and(|c| c.c1.caption_side == bake_css::CssCaptionSide::Bottom)
    };
    let mut lay_caption = |host: &mut dyn InlineHost<*mut Node>, cap: *mut Node, y: &mut f32| {
        let lid = (*cap).layout_id;
        let m = host.node_style(lid).margin.map(|m| m.maybe_resolve(Some(width), calc).unwrap_or(0.0));
        let w = (width - m.left - m.right).max(0.0);
        let h = host.layout_child(lid, size_input(AvailableSpace::Definite(w), Some(w), RunMode::ComputeSize)).size.height;
        *y += m.top;
        caption_place.push((lid, m.left, *y, w, h, m));
        *y += h + m.bottom;
    };
    for &cap in t.captions.iter().filter(|&&c| !side_of(c)) {
        lay_caption(host, cap, &mut y);
    }
    let grid_top = y;

    // Rows: heights from the cells laid out at their columns' widths.
    let mut y_grid = inset.top;
    let mut oof = taffy::OofCandidates::new();
    let mut r = 0;
    for (gi, g) in t.groups.iter().enumerate() {
        let group_y = y_grid;
        let mut y_row = 0.0f32;
        for (ri, row) in g.rows.iter().enumerate() {
            let boxes = &rows[r];
            let rstyle = host.node_style((*row.node).layout_id).clone();
            let mut row_h = fixed(rstyle.size.height).unwrap_or(0.0).max(0.0);
            let mut sized: Vec<(f32, f32, f32)> = Vec::with_capacity(boxes.len());
            for b in boxes {
                let w = col_x[b.col + b.span] - col_x[b.col];
                let cw = (w - b.border.left - b.border.right).max(0.0);
                let ch = host.layout_child(b.content, size_input(AvailableSpace::Definite(cw), Some(cw), RunMode::ComputeSize)).size.height;
                let intrinsic = ch + b.border.top + b.border.bottom;
                let cstyle = host.node_style(b.lid);
                let specified = fixed(cstyle.size.height).map_or(0.0, |h| match cstyle.box_sizing {
                    BoxSizing::BorderBox => h,
                    BoxSizing::ContentBox => {
                        let p = cstyle.padding.resolve_or_zero(Some(w), calc);
                        h + p.top + p.bottom + b.border.top + b.border.bottom
                    }
                });
                row_h = row_h.max(intrinsic).max(specified);
                sized.push((cw, ch, intrinsic));
            }
            if perform {
                for (i, (b, &(cw, ch, intrinsic))) in boxes.iter().zip(&sized).enumerate() {
                    let w = col_x[b.col + b.span] - col_x[b.col];
                    let offset = match valign(b.node) {
                        1 => taffy::layout_unit((row_h - intrinsic) / 2.0),
                        2 => row_h - intrinsic,
                        _ => 0.0,
                    };
                    let mut input = size_input(AvailableSpace::Definite(cw), Some(cw), RunMode::PerformLayout);
                    input.known_dimensions.height = Some(ch);
                    input.axis = RequestedAxis::Both;
                    let mut out = host.layout_child(b.content, input);
                    let content_style = host.node_style(b.content);
                    let padding = content_style.padding.resolve_or_zero(Some(cw), calc);
                    let cx = b.border.left;
                    let cy = b.border.top + offset;
                    place(host, b.content, 0, cx, cy, cw, ch, Rect::zero(), padding, Rect::zero());
                    place(host, b.lid, i as u32, col_x[b.col], 0.0, w, row_h, b.border, Rect::zero(), Rect::zero());
                    if !out.oof_candidates.is_empty() {
                        out.oof_candidates.translate(Point {
                            x: inset.left + col_x[b.col] + cx,
                            y: grid_top + group_y + y_row + cy,
                        });
                        oof.append(&mut out.oof_candidates);
                    }
                }
                if g.node.is_null() {
                    place(host, (*row.node).layout_id, (gi + ri) as u32, inset.left, grid_top + group_y + y_row, grid_w, row_h, Rect::zero(), Rect::zero(), Rect::zero());
                } else {
                    place(host, (*row.node).layout_id, ri as u32, 0.0, y_row, grid_w, row_h, Rect::zero(), Rect::zero(), Rect::zero());
                }
            }
            y_row += row_h;
            r += 1;
        }
        if perform && !g.node.is_null() {
            place(host, (*g.node).layout_id, gi as u32, inset.left, grid_top + group_y, grid_w, y_row, Rect::zero(), Rect::zero(), Rect::zero());
        }
        y_grid += y_row;
    }
    let mut y = grid_top + y_grid + inset.bottom;
    for &cap in t.captions.iter().filter(|&&c| side_of(c)) {
        lay_caption(host, cap, &mut y);
    }
    let height = y;

    if perform {
        for (i, &(lid, x, cy, w, h, m)) in caption_place.iter().enumerate() {
            let mut input = size_input(AvailableSpace::Definite(w), Some(w), RunMode::PerformLayout);
            input.known_dimensions.height = Some(h);
            input.axis = RequestedAxis::Both;
            let mut out = host.layout_child(lid, input);
            let cstyle = host.node_style(lid);
            let border = cstyle.border.resolve_or_zero(Some(w), calc);
            let padding = cstyle.padding.resolve_or_zero(Some(w), calc);
            place(host, lid, i as u32, x, cy, w, h, border, padding, m);
            if !out.oof_candidates.is_empty() {
                out.oof_candidates.translate(Point { x, y: cy });
                oof.append(&mut out.oof_candidates);
            }
        }
        for &n in &t.hidden {
            host.hide_child((*n).layout_id);
            place(host, (*n).layout_id, 0, 0.0, 0.0, 0.0, 0.0, Rect::zero(), Rect::zero(), Rect::zero());
        }
    }

    let mut out = LayoutOutput::from_outer_size(Size { width, height });
    if perform {
        out.oof_candidates = oof;
        out.oof_positioning_area = Some(OofPositioningArea {
            size: Size { width: width - tb.left - tb.right, height: height - tb.top - tb.bottom },
            offset: Point { x: tb.left, y: tb.top },
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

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
    }
}
