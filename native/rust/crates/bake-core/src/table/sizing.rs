//! Pure column sizing, width distribution, and vertical alignment math for CSS automatic table layout.

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Col {
    pub min: f32,
    pub max: f32,
    pub constrained: bool,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct CellSizing {
    pub col: usize,
    pub span: usize,
    pub min: f32,
    pub max: f32,
    pub fixed: Option<f32>,
}

/// Computes each column's `(min, max, constrained)` from its single-column cells.
/// A fixed width makes a column constrained (constrained cells win over unconstrained ones for max).
pub(super) fn resolve_columns(num_cols: usize, cells: &[CellSizing]) -> Vec<Col> {
    let mut cols: Vec<Col> = (0..num_cols)
        .map(|_| Col { min: 0.0, max: 0.0, constrained: false })
        .collect();
    for b in cells.iter().filter(|b| b.span == 1) {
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
    cols
}

/// Validates that every column has a single-column cell and every spanning cell fits inside the
/// columns it spans (Chromium would otherwise distribute spanning widths over columns).
pub(super) fn validate_colspan_fit(cols: &[Col], cells: &[CellSizing]) -> Option<&'static str> {
    let mut reached = vec![false; cols.len()];
    for b in cells.iter().filter(|b| b.span == 1) {
        reached[b.col] = true;
    }
    if reached.contains(&false) {
        Some("has a column that only cells with `colSpan` reach")
    } else if cells.iter().filter(|b| b.span > 1).any(|b| {
        let cs = &cols[b.col..b.col + b.span];
        b.min > cs.iter().map(|c| c.min).sum::<f32>() + 0.01
            || b.max > cs.iter().map(|c| c.max).sum::<f32>() + 0.01
    }) {
        Some("has a cell with `colSpan` wider than the columns it spans")
    } else {
        None
    }
}

/// Chromium's distribution of `target` over the columns (`DistributeInlineSizeToComputedInlineSizeAuto`,
/// without percentage columns, which fail closed): the first guess at least as wide as the target
/// (all at min; constrained columns growing to their max; then the others; then everything
/// above max), each growing column's share truncated to a LayoutUnit and the last one taking the
/// remainder.
pub(super) fn distribute(cols: &[Col], target: f32) -> Vec<f32> {
    let lu = taffy::layout_unit;
    let g_min: f32 = cols.iter().map(|c| c.min).sum();
    let g_spec: f32 = cols.iter().map(|c| if c.constrained { c.max } else { c.min }).sum();
    let g_max: f32 = cols.iter().map(|c| c.max).sum();
    let target = target.max(g_min);
    let mut out: Vec<f32> = cols.iter().map(|c| c.min).collect();
    // Grows the columns `pick` selects from `from(c)` by their share (`weight(c)` of `total`) of
    // `increase`; the last one takes the remainder.
    let grow = |out: &mut Vec<f32>,
                pick: &dyn Fn(&Col) -> bool,
                from: &dyn Fn(&Col) -> f32,
                weight: &dyn Fn(&Col) -> f32,
                increase: f32| {
        let total: f32 = cols.iter().filter(|c| pick(c)).map(weight).sum();
        let count = cols.iter().filter(|c| pick(c)).count();
        let mut given = 0.0;
        let mut last = None;
        for (i, c) in cols.iter().enumerate() {
            if !pick(c) {
                continue;
            }
            let delta = if total > 0.0 {
                lu(increase * weight(c) / total)
            } else {
                lu(increase / count as f32)
            };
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

/// Cumulative x-offsets of columns (`len == widths.len() + 1`).
pub(super) fn column_offsets(widths: &[f32]) -> Vec<f32> {
    let mut col_x = Vec::with_capacity(widths.len() + 1);
    let mut x = 0.0;
    for w in widths {
        col_x.push(x);
        x += w;
    }
    col_x.push(x);
    col_x
}

/// Vertical offset for a cell's content box inside its row (`0 = top`, `1 = middle`, `2 = bottom`).
pub(super) fn cell_valign_offset(valign_kind: u8, row_h: f32, intrinsic: f32) -> f32 {
    match valign_kind {
        1 => taffy::layout_unit((row_h - intrinsic) / 2.0),
        2 => row_h - intrinsic,
        _ => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolve_columns_handles_constrained_and_unconstrained_cells() {
        let cells = [
            CellSizing { col: 0, span: 1, min: 40.0, max: 120.0, fixed: None },
            CellSizing { col: 0, span: 1, min: 50.0, max: 80.0, fixed: Some(70.0) },
            CellSizing { col: 1, span: 1, min: 60.0, max: 100.0, fixed: Some(30.0) }, // fixed < min
            CellSizing { col: 2, span: 1, min: 20.0, max: 90.0, fixed: None },
        ];
        let cols = resolve_columns(3, &cells);
        assert_eq!(cols[0], Col { min: 50.0, max: 70.0, constrained: true });
        assert_eq!(cols[1], Col { min: 60.0, max: 60.0, constrained: true });
        assert_eq!(cols[2], Col { min: 20.0, max: 90.0, constrained: false });
    }

    #[test]
    fn validate_colspan_fit_detects_unreached_and_overflowing_spans() {
        let cols = [
            Col { min: 40.0, max: 80.0, constrained: false },
            Col { min: 40.0, max: 80.0, constrained: false },
        ];
        // Column 1 has no single-column cell
        let unreached = [
            CellSizing { col: 0, span: 1, min: 40.0, max: 80.0, fixed: None },
            CellSizing { col: 0, span: 2, min: 50.0, max: 100.0, fixed: None },
        ];
        assert!(validate_colspan_fit(&cols, &unreached).is_some());

        // Spanning cell fits
        let fits = [
            CellSizing { col: 0, span: 1, min: 40.0, max: 80.0, fixed: None },
            CellSizing { col: 1, span: 1, min: 40.0, max: 80.0, fixed: None },
            CellSizing { col: 0, span: 2, min: 80.0, max: 160.0, fixed: None },
        ];
        assert_eq!(validate_colspan_fit(&cols, &fits), None);

        // Spanning cell exceeds spanned columns' max
        let too_wide = [
            CellSizing { col: 0, span: 1, min: 40.0, max: 80.0, fixed: None },
            CellSizing { col: 1, span: 1, min: 40.0, max: 80.0, fixed: None },
            CellSizing { col: 0, span: 2, min: 80.0, max: 200.0, fixed: None },
        ];
        assert!(validate_colspan_fit(&cols, &too_wide).is_some());
    }

    #[test]
    fn distribute_covers_all_four_chromium_regimes() {
        let cols = [
            Col { min: 20.0, max: 60.0, constrained: true },
            Col { min: 30.0, max: 100.0, constrained: false },
        ];
        // g_min = 50, g_spec = 90, g_max = 160
        assert_eq!(distribute(&cols, 40.0), vec![20.0, 30.0]); // clamped to g_min
        assert_eq!(distribute(&cols, 70.0), vec![40.0, 30.0]); // constrained grows first
        assert_eq!(distribute(&cols, 125.0), vec![60.0, 65.0]); // unconstrained grows to max
        // Beyond g_max: only unconstrained columns grow when any exist
        assert_eq!(distribute(&cols, 200.0), vec![60.0, 140.0]);

        // All constrained: beyond g_max grows proportionally by max
        let all_fixed = [
            Col { min: 20.0, max: 50.0, constrained: true },
            Col { min: 20.0, max: 150.0, constrained: true },
        ];
        let grown = distribute(&all_fixed, 300.0);
        assert_eq!(grown, vec![75.0, 225.0]);
    }

    #[test]
    fn column_offsets_and_valign_offset_math() {
        assert_eq!(column_offsets(&[10.0, 25.0, 15.0]), vec![0.0, 10.0, 35.0, 50.0]);
        assert_eq!(cell_valign_offset(0, 40.0, 20.0), 0.0);
        assert_eq!(cell_valign_offset(1, 40.0, 20.0), 10.0);
        assert_eq!(cell_valign_offset(2, 40.0, 20.0), 20.0);
    }
}
