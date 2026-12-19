//! Grid property parsers and track resolution (`grid-template-*`, `grid-auto-*`, `grid-row/column-*`).

use crate::lengths::{self, LenCtx, NON_NEG};
use crate::text::{self, parse_int};
use crate::types::{CssGridArea, CssGridAreas, CssGridAutoFlow, CssGridLine, GridTrack};

use super::spec::{TrackSpec, wide};

/// A `<custom-ident>` usable as a grid line name (`span` and `auto` excluded, case kept).
fn grid_ident(w: &str) -> Option<String> {
    let mut chars = w.chars();
    let f = chars.next()?;
    let second = chars.next();
    let starts = f.is_alphabetic()
        || f == '_'
        || !f.is_ascii()
        || f == '-' && second.is_some_and(|c| c.is_alphabetic() || c == '_' || c == '-' || !c.is_ascii());
    if !starts || !w.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_' || !c.is_ascii()) {
        return None;
    }
    let l = text::lowercased(w);
    if matches!(l.as_str(), "span" | "auto" | "default") || wide(&l).is_some() {
        return None;
    }
    Some(w.to_owned())
}

/// `grid-auto-flow: [row | column] || dense` (`t` lowercased).
pub(crate) fn grid_auto_flow(t: &str) -> Option<CssGridAutoFlow> {
    let words = text::split_spaces(t);
    let dense = words.iter().filter(|w| **w == "dense").count();
    let axis: Vec<&str> = words.iter().copied().filter(|w| *w != "dense").collect();
    if words.is_empty() || words.len() > 2 || axis.len() > 1 || dense > 1 {
        return None;
    }
    let column = match axis.first().copied() {
        None | Some("row") => false,
        Some("column") => true,
        _ => return None,
    };
    Some(match (column, dense == 1) {
        (false, false) => CssGridAutoFlow::Row,
        (true, false) => CssGridAutoFlow::Column,
        (false, true) => CssGridAutoFlow::RowDense,
        (true, true) => CssGridAutoFlow::ColumnDense,
    })
}

/// `[name ...]`.
fn line_names(c: &str) -> Option<Vec<String>> {
    let inner = c.strip_prefix('[')?.strip_suffix(']')?;
    text::split_spaces(inner).iter().map(|w| grid_ident(w)).collect()
}

fn is_fixed_track_size(t: &TrackSpec) -> bool {
    match t {
        TrackSpec::Len(_) => true,
        TrackSpec::Minmax(a, b) => matches!(a.as_ref(), TrackSpec::Len(_)) || matches!(b.as_ref(), TrackSpec::Len(_)),
        _ => false,
    }
}

fn all_fixed_track_sizes(tracks: &[TrackSpec]) -> bool {
    tracks.iter().all(|t| match t {
        TrackSpec::LineNames(_) => true,
        TrackSpec::RepeatCount(_, inner) => all_fixed_track_sizes(inner),
        TrackSpec::RepeatAutoFill(inner) | TrackSpec::RepeatAutoFit(inner) => all_fixed_track_sizes(inner),
        other => is_fixed_track_size(other),
    })
}

pub(crate) fn grid_track_list(value: &str) -> Option<Vec<TrackSpec>> {
    let mut out: Vec<TrackSpec> = Vec::new();
    let mut auto_repeat_count = 0usize;
    for c in text::components_ex(value, false) {
        if c.starts_with('[') {
            // Two adjacent `[...]` do not parse (as in browsers).
            if matches!(out.last(), Some(TrackSpec::LineNames(_))) {
                return None;
            }
            let names = line_names(&c)?;
            out.push(TrackSpec::LineNames(names));
            continue;
        }
        if c == "," {
            return None;
        }
        if text::lowercased(&c).starts_with("repeat(")
            && let Some((_, args)) = text::function(&c)
        {
            let parts = text::split_top_level(args, b',');
            if parts.len() != 2 {
                return None;
            }
            let inner = grid_track_list(&parts[1])?;
            if inner.iter().any(|t| matches!(t, TrackSpec::RepeatCount(..) | TrackSpec::RepeatAutoFill(_) | TrackSpec::RepeatAutoFit(_))) {
                return None;
            }
            match text::lowercased(&parts[0]).as_str() {
                "auto-fill" => {
                    auto_repeat_count += 1;
                    out.push(TrackSpec::RepeatAutoFill(inner));
                }
                "auto-fit" => {
                    auto_repeat_count += 1;
                    out.push(TrackSpec::RepeatAutoFit(inner));
                }
                _ => {
                    let n = parse_int(&parts[0])?;
                    if n <= 0 {
                        return None;
                    }
                    out.push(TrackSpec::RepeatCount(n, inner));
                }
            }
            continue;
        }
        out.push(grid_track(&c)?);
    }
    if out.iter().all(|t| matches!(t, TrackSpec::LineNames(_))) {
        return None;
    }
    // CSS Grid 1 §7.2.3.2 (<auto-track-list>): at most one auto-fill/auto-fit repeat, and
    // every track in an auto-repeat list (both inside and outside repeat()) must be <fixed-size>.
    if auto_repeat_count > 1 || (auto_repeat_count == 1 && !all_fixed_track_sizes(&out)) {
        return None;
    }
    Some(out)
}

/// `grid-template-areas: "a a b" ". c c"`: every row a string of the same number of
/// cells, each named area a rectangle; anything else does not parse (as in browsers).
pub(crate) fn grid_areas(value: &str) -> Option<CssGridAreas> {
    let mut rows: Vec<Vec<Option<String>>> = Vec::new();
    for c in text::components_ex(value, false) {
        let q = c.chars().next()?;
        if !(q == '"' || q == '\'') || c.len() < 2 || !c.ends_with(q) {
            return None;
        }
        let s = text::unquote(&c);
        let mut cells: Vec<Option<String>> = Vec::new();
        let chars: Vec<char> = s.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            let ch = chars[i];
            if ch.is_whitespace() {
                i += 1;
            } else if ch == '.' {
                while i < chars.len() && chars[i] == '.' {
                    i += 1;
                }
                cells.push(None);
            } else if ch.is_alphanumeric() || ch == '-' || ch == '_' || !ch.is_ascii() {
                let start = i;
                while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '-' || chars[i] == '_' || !chars[i].is_ascii()) {
                    i += 1;
                }
                cells.push(Some(chars[start..i].iter().collect()));
            } else {
                return None; // a trash token
            }
        }
        if cells.is_empty() || rows.first().is_some_and(|r| r.len() != cells.len()) {
            return None;
        }
        rows.push(cells);
    }
    if rows.is_empty() || rows.len() > 1000 || rows[0].len() > 1000 {
        return None;
    }
    let mut areas: Vec<CssGridArea> = Vec::new();
    for (r, row) in rows.iter().enumerate() {
        for (c, cell) in row.iter().enumerate() {
            let Some(name) = cell else { continue };
            if areas.iter().any(|a| &a.name == name) {
                continue;
            }
            // The rectangle starting at its first (top-left) cell.
            let mut w = 1;
            while c + w < row.len() && row[c + w].as_ref() == Some(name) {
                w += 1;
            }
            let mut h = 1;
            while r + h < rows.len() && rows[r + h][c].as_ref() == Some(name) {
                h += 1;
            }
            // Exactly that rectangle carries the name.
            for (rr, rrow) in rows.iter().enumerate() {
                for (cc, x) in rrow.iter().enumerate() {
                    let inside = rr >= r && rr < r + h && cc >= c && cc < c + w;
                    if (x.as_ref() == Some(name)) != inside {
                        return None;
                    }
                }
            }
            areas.push(CssGridArea {
                name: name.clone(),
                row_start: r as u16 + 1,
                row_end: (r + h) as u16 + 1,
                column_start: c as u16 + 1,
                column_end: (c + w) as u16 + 1,
            });
        }
    }
    Some(CssGridAreas { rows: rows.len() as u16, columns: rows[0].len() as u16, areas })
}

fn grid_track_breadth(raw: &str, allow_flex: bool) -> Option<TrackSpec> {
    let t = text::lower(raw);
    match t.as_str() {
        "auto" => return Some(TrackSpec::Auto),
        "min-content" => return Some(TrackSpec::MinContent),
        "max-content" => return Some(TrackSpec::MaxContent),
        _ => {}
    }
    if allow_flex
        && let Some((v, u)) = text::dimension(&t)
        && u == "fr"
    {
        return if v >= 0.0 { Some(TrackSpec::Fr(v)) } else { None };
    }
    lengths::spec(raw, NON_NEG).map(TrackSpec::Len)
}

fn grid_track(raw: &str) -> Option<TrackSpec> {
    if let Some((name, args)) = text::function(raw) {
        if name == "minmax" {
            let p = text::split_top_level(args, b',');
            if p.len() != 2 {
                return None;
            }
            // CSS Grid 1 §7.2.1: minmax(<inflexible-breadth>, <track-breadth>)
            let a = grid_track_breadth(&p[0], false)?;
            let b = grid_track_breadth(&p[1], true)?;
            return Some(TrackSpec::Minmax(Box::new(a), Box::new(b)));
        }
        if name == "fit-content" {
            return lengths::spec(args, NON_NEG).map(TrackSpec::FitContent);
        }
    }
    grid_track_breadth(raw, true)
}

/// `grid-row-start` etc.: `auto | <custom-ident> | [<integer> && <custom-ident>?] |
/// [span && [<integer> || <custom-ident>]]`. Names keep their case.
pub(crate) fn grid_line(value: &str) -> Option<CssGridLine> {
    let words = text::split_spaces(value);
    if words.len() == 1 && text::lowercased(words[0]) == "auto" {
        return Some(CssGridLine::Auto);
    }
    if words.is_empty() || words.len() > 3 {
        return None;
    }
    let mut span = false;
    let mut int: Option<i64> = None;
    let mut name: Option<String> = None;
    for w in &words {
        if text::lowercased(w) == "span" {
            if span {
                return None;
            }
            span = true;
        } else if let Some(n) = parse_int(w) {
            if int.is_some() {
                return None;
            }
            int = Some(n);
        } else if let Some(id) = grid_ident(w) {
            if name.is_some() {
                return None;
            }
            name = Some(id);
        } else {
            return None;
        }
    }
    // `span` is first or last (`span 2 a`, `a 2 span`), never between the integer and the name.
    if span && words.len() == 3 && text::lowercased(words[1]) == "span" {
        return None;
    }
    match (span, int, name) {
        (true, Some(n), None) if n > 0 => Some(CssGridLine::Span(n)),
        (true, n, Some(id)) if n.is_none_or(|n| n > 0) => Some(CssGridLine::NamedSpan(id, n.unwrap_or(1))),
        (false, Some(n), None) if n != 0 => Some(CssGridLine::Line(n)),
        // 0: no integer (the name may then be an area: `hd` is `hd-start` / `hd-end`).
        (false, n, Some(id)) if n != Some(0) => Some(CssGridLine::Named(id, n.unwrap_or(0))),
        _ => None,
    }
}

pub(crate) fn grid_resolve(t: &TrackSpec, c: &LenCtx) -> GridTrack {
    match t {
        TrackSpec::Len(l) => GridTrack::Length(c.length(l)),
        TrackSpec::Fr(v) => GridTrack::Fr(*v),
        TrackSpec::Auto => GridTrack::Auto,
        TrackSpec::MinContent => GridTrack::MinContent,
        TrackSpec::MaxContent => GridTrack::MaxContent,
        TrackSpec::Minmax(a, b) => GridTrack::Minmax(Box::new(grid_resolve(a, c)), Box::new(grid_resolve(b, c))),
        TrackSpec::FitContent(l) => GridTrack::FitContent(c.length(l)),
        TrackSpec::RepeatCount(n, l) => GridTrack::RepeatCount(*n, l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::RepeatAutoFill(l) => GridTrack::RepeatAutoFill(l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::RepeatAutoFit(l) => GridTrack::RepeatAutoFit(l.iter().map(|x| grid_resolve(x, c)).collect()),
        TrackSpec::LineNames(n) => GridTrack::LineNames(n.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_auto_flow_combinations_and_rejections() {
        assert_eq!(grid_auto_flow("row"), Some(CssGridAutoFlow::Row));
        assert_eq!(grid_auto_flow("column"), Some(CssGridAutoFlow::Column));
        assert_eq!(grid_auto_flow("dense"), Some(CssGridAutoFlow::RowDense));
        assert_eq!(grid_auto_flow("dense column"), Some(CssGridAutoFlow::ColumnDense));
        assert_eq!(grid_auto_flow("column dense"), Some(CssGridAutoFlow::ColumnDense));
        assert_eq!(grid_auto_flow("row column"), None);
        assert_eq!(grid_auto_flow("dense dense"), None);
    }

    #[test]
    fn grid_track_list_and_line_validation() {
        // Adjacent line-name blocks and nested repeat() are rejected.
        assert_eq!(grid_track_list("[a] [b] 1fr"), None);
        assert_eq!(grid_track_list("[only-names]"), None);
        assert_eq!(grid_track_list("repeat(2, repeat(2, 1fr))"), None);
        assert_eq!(grid_track_list("repeat(0, 1fr)"), None);
        assert!(grid_track_list("[start] repeat(auto-fill, minmax(100px, 1fr)) [end]").is_some());

        // Grid line placement edge cases.
        assert_eq!(grid_line("auto"), Some(CssGridLine::Auto));
        assert_eq!(grid_line("0"), None);
        assert_eq!(grid_line("span 0"), None);
        assert_eq!(grid_line("2 span Header"), None);
        assert_eq!(grid_line("span 2 Header"), Some(CssGridLine::NamedSpan("Header".into(), 2)));
        assert_eq!(grid_line("Header 2 span"), Some(CssGridLine::NamedSpan("Header".into(), 2)));
        assert_eq!(grid_line("Header"), Some(CssGridLine::Named("Header".into(), 0)));
    }

    #[test]
    fn grid_areas_requires_rectangular_regions_and_uniform_rows() {
        let valid = grid_areas(r#""hd hd" "nav main" "... main""#).unwrap();
        assert_eq!((valid.rows, valid.columns), (3, 2));
        assert_eq!(valid.areas.len(), 3);
        assert_eq!(valid.areas[0].name, "hd");
        assert_eq!((valid.areas[0].row_start, valid.areas[0].row_end, valid.areas[0].column_start, valid.areas[0].column_end), (1, 2, 1, 3));

        // L-shaped area rejected.
        assert_eq!(grid_areas(r#""a a" "a b""#), None);
        // Mismatched column counts rejected.
        assert_eq!(grid_areas(r#""a b" "a""#), None);
    }
}
