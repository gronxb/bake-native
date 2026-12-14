//! DOM representation of a `<table>` and its structural parts (captions, row groups, rows, cells).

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

pub(super) unsafe fn shown(n: *const Node) -> bool {
    !(*n).removed && (*n).computed.display != DISPLAY_NONE
}

/// Parses an HTML `colspan` attribute value (clamped to `1..=1000`; missing, 0, or invalid -> `1`).
pub(super) fn parse_colspan(raw: Option<&str>) -> usize {
    raw.and_then(|v| v.trim().parse::<u32>().ok())
        .map_or(1, |v| v.clamp(1, 1000) as usize)
}

/// The columns a cell spans: its `colspan` (1 to 1000, as HTML clamps it; 0 or garbage is 1).
pub unsafe fn colspan(cell: *const Node) -> usize {
    parse_colspan((*cell).get_attr("colspan"))
}

impl Table {
    /// # Safety
    /// `table` and its subtree must be live.
    pub unsafe fn of(table: *mut Node) -> Table {
        let collapse = (*table)
            .css_computed
            .as_deref()
            .is_some_and(|c| c.c1.border_collapse == bake_css::CssBorderCollapse::Collapse);
        let mut t = Table {
            node: table,
            captions: Vec::new(),
            groups: Vec::new(),
            cols: 0,
            hidden: Vec::new(),
            collapse,
        };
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
        let first = |groups: &[Group], kind: Tag| {
            groups.iter().position(|g| !g.node.is_null() && (*g.node).kind == kind)
        };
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

/// True when every `<tr>` in `t` is laid out by flexbox (`display: flex`) instead of CSS table
/// row layout (e.g. shadcn/ui Calendar on `react-day-picker` v10 where `tr.weekdays` and `tr.week`
/// use `display: flex`). Such tables stack their row groups vertically without collapsing child
/// margins (matching Chromium's `table-row-group` BFC) and delegate each flex row to Taffy flexbox.
pub(super) unsafe fn is_flex_rows_table(t: &Table) -> bool {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_colspan_clamps_and_handles_invalid_values() {
        assert_eq!(parse_colspan(None), 1);
        assert_eq!(parse_colspan(Some("")), 1);
        assert_eq!(parse_colspan(Some("0")), 1);
        assert_eq!(parse_colspan(Some("-3")), 1);
        assert_eq!(parse_colspan(Some("abc")), 1);
        assert_eq!(parse_colspan(Some("  3 ")), 3);
        assert_eq!(parse_colspan(Some("1000")), 1000);
        assert_eq!(parse_colspan(Some("5000")), 1000);
    }
}
