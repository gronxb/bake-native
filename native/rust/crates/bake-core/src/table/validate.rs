//! Fail-closed validation for table features not supported by native table layout.

use super::borders::{Lines, SOLID_STYLE_RANK};
use super::model::{is_flex_rows_table, Table};
use crate::node::Node;
use crate::tags::{Tag, DISPLAY_BLOCK, DISPLAY_NONE};

fn is_unsupported_rowspan(raw: Option<&str>) -> bool {
    raw.is_some_and(|v| v.trim().parse::<u32>().map_or(true, |s| s != 1))
}

/// Why the table `table` cannot be laid out and painted as Chromium does, if it cannot: what
/// this module does not implement, for the build to fail closed on (`-bake-unsupported`).
///
/// # Safety
/// The table's nodes must be live.
pub unsafe fn unsupported_reason(table: *const Node) -> Option<String> {
    use bake_css::{CssBorderCollapse, CssDirection, CssVerticalAlign, Length};
    let n = &*table;
    if n.kind != Tag::Table || n.removed || n.computed.is_hidden() {
        return None;
    }
    let css = n.css_computed.as_deref()?;
    let no = |what: &str, instead: &str| {
        Some(format!("{what}, which native targets do not lay out. Instead: {instead}"))
    };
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
    if !matches!(css.height, Length::Auto)
        || !matches!(css.min_width, Length::Auto | Length::Px(0.0))
        || !matches!(css.max_width, Length::None)
    {
        return no(
            "has a `height`, `min-width` or `max-width`",
            "size the table by its `width` and its rows",
        );
    }
    let t = Table::of(table as *mut Node);
    let flex_rows = is_flex_rows_table(&t);
    let shown = |c: *mut Node| !(*c).removed && (*c).computed.display != DISPLAY_NONE;
    let part = |c: *mut Node, kinds: &[Tag]| kinds.contains(&(*c).kind);
    for &c in n.children.iter().filter(|&&c| shown(c)) {
        if !part(c, &[Tag::Caption, Tag::Thead, Tag::Tbody, Tag::Tfoot, Tag::Tr]) {
            return no(
                "has a child that is no `<caption>`, row group or `<tr>`",
                "put content in cells",
            );
        }
    }
    let mut parts: Vec<*mut Node> = t.captions.clone();
    for g in &t.groups {
        if !g.node.is_null() {
            parts.push(g.node);
            if (*g.node).children.iter().any(|&c| shown(c) && !part(c, &[Tag::Tr])) {
                return no(
                    "has a row group with a child that is no `<tr>`",
                    "put rows in row groups",
                );
            }
        }
        for row in &g.rows {
            if !flex_rows {
                parts.push(row.node);
            }
            if (*row.node).children.iter().any(|&c| shown(c) && !part(c, &[Tag::Td, Tag::Th])) {
                return no(
                    "has a row with a child that is no `<td>` or `<th>`",
                    "put content in cells",
                );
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
                    if !matches!(
                        c.vertical_align,
                        CssVerticalAlign::Top | CssVerticalAlign::Middle | CssVerticalAlign::Bottom
                    ) {
                        return no(
                            "aligns a cell by its baseline (`vertical-align`; a row outside a `<thead>`, `<tbody>` or `<tfoot>` inherits `baseline`)",
                            "put rows in row groups, or set `vertical-align: top`, `middle` or `bottom` on the cells",
                        );
                    }
                    if !matches!(c.width, Length::Auto | Length::Px(_))
                        || !matches!(c.height, Length::Auto | Length::Px(_))
                    {
                        return no(
                            "sizes a cell by a percentage",
                            "give cells fixed sizes or none",
                        );
                    }
                    if !matches!(c.min_width, Length::Auto | Length::Px(0.0))
                        || !matches!(c.max_width, Length::None)
                    {
                        return no(
                            "gives a cell a `min-width` or `max-width`",
                            "give cells a fixed `width` or none",
                        );
                    }
                }
                if is_unsupported_rowspan((*cell.node).get_attr("rowspan")) {
                    return no("spans rows (`rowSpan`)", "repeat the cell in each row");
                }
            }
        }
    }
    for &p in &parts {
        if (*p).computed.display != DISPLAY_BLOCK {
            return no(
                "gives a table part a `display` of its own",
                "leave the `display` of captions, row groups, rows and cells alone",
            );
        }
        if (*p).computed.position != crate::sticky::POSITION_STATIC {
            return no("positions a table part", "position the table, or what is in its cells");
        }
    }
    if let Some(why) = n.table_layout_reason {
        return no(why, "give every column a cell of its own, as wide as the cells that span it");
    }
    let lines = Lines::of(&t);
    let outer = lines
        .h
        .first()
        .into_iter()
        .chain(lines.h.last())
        .flatten()
        .chain(lines.v.iter().filter_map(|l| l.first()))
        .chain(lines.v.iter().filter_map(|l| l.last()));
    if outer.into_iter().any(|e| e.width > 0.0) {
        return no(
            "draws a collapsed border on the table's outer edge",
            "draw borders only between rows and cells (shadcn's `border-b` rows with a `border-0` last row)",
        );
    }
    let all = lines.h.iter().chain(&lines.v).flatten();
    if all.into_iter().any(|e| e.width > 0.0 && e.style != SOLID_STYLE_RANK) {
        return no("draws a collapsed border that is not solid", "draw solid borders");
    }
    let mut r = 0;
    for g in &t.groups {
        for row in &g.rows {
            for cell in &row.cells {
                let span = cell.col..cell.col + cell.span;
                let mut colors = lines.h[r][span.clone()]
                    .iter()
                    .chain(&lines.h[r + 1][span])
                    .chain([&lines.v[r][cell.col], &lines.v[r][cell.col + cell.span]])
                    .filter(|e| e.width > 0.0)
                    .map(|e| e.color);
                if let Some(first) = colors.next() {
                    if colors.any(|c| c != first) {
                        return no(
                            "meets collapsed borders of different colors at one cell",
                            "draw a table's borders in one color",
                        );
                    }
                }
            }
            r += 1;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rowspan_validation_accepts_missing_or_one_only() {
        assert!(!is_unsupported_rowspan(None));
        assert!(!is_unsupported_rowspan(Some("1")));
        assert!(!is_unsupported_rowspan(Some(" 1 ")));
        assert!(is_unsupported_rowspan(Some("2")));
        assert!(is_unsupported_rowspan(Some("0")));
        assert!(is_unsupported_rowspan(Some("invalid")));
    }
}
