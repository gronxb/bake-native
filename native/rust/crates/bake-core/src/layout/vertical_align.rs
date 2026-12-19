//! Pure CSS 2.2 §10.8.1 & Blink `InlineBoxState::ComputeShift` vertical-alignment math.
//!
//! Shared across Taffy single-line / anonymous-run baseline alignment, strut overhang estimation,
//! and multi-run `inline_ifc` line-box alignment so every inline path produces identical geometry.

use bake_css::{CssVerticalAlign, Length};

#[inline]
fn round_dev(v: f32, dpr: f32) -> f32 {
    let s = if dpr > 0.0 && dpr.is_finite() { f64::from(dpr) } else { 1.0 };
    ((f64::from(v) * s).round() / s) as f32
}

/// Blink `InlineBoxState::ComputeShift` subscript drop in CSS px (zoomed in device px).
#[inline]
pub(crate) fn blink_sub_shift(parent_font_size: f32, dpr: f32) -> f32 {
    let dpr = dpr.max(1.0);
    ((parent_font_size * dpr / 5.0 + 1.0) * 64.0).trunc() / (64.0 * dpr)
}

/// Blink `InlineBoxState::ComputeShift` superscript rise in CSS px (zoomed in device px).
#[inline]
pub(crate) fn blink_super_shift(parent_font_size: f32, dpr: f32) -> f32 {
    let dpr = dpr.max(1.0);
    ((parent_font_size * dpr / 3.0 + 1.0) * 64.0).trunc() / (64.0 * dpr)
}

/// Computes the shifted baseline (measured from the box's border-box top) for CSS `vertical-align`
/// values (`sub`, `super`, `text-top`, `text-bottom`, `middle`, `<length>`/`<percentage>`) inside
/// a Taffy baseline-aligned inline row (`InlineRole::Paragraph` or anonymous inline run).
///
/// Accounts for vertical margins (`margin_top`, `margin_bottom`) because CSS 2.2 §10.8.1 aligns
/// an atomic inline's **margin box** (`mt + box_height + mb`), while Taffy adds `margin_top` to
/// the border-box-relative baseline it reads from each child.
#[allow(clippy::too_many_arguments)]
pub(crate) fn vertical_align_baseline_shift(
    va: CssVerticalAlign,
    va_length: Length,
    base_b: f32,
    box_height: f32,
    margin_top: f32,
    margin_bottom: f32,
    own_line_h: f32,
    parent_font_size: f32,
    parent_ascent_descent: Option<(f32, f32)>,
    dpr: f32,
) -> f32 {
    match va {
        CssVerticalAlign::Sub => base_b - blink_sub_shift(parent_font_size, dpr),
        CssVerticalAlign::Super => base_b + blink_super_shift(parent_font_size, dpr),
        CssVerticalAlign::TextTop => {
            parent_ascent_descent.map_or(base_b, |(asc, _)| asc - margin_top)
        }
        CssVerticalAlign::TextBottom => {
            parent_ascent_descent.map_or(base_b, |(_, desc)| box_height + margin_bottom - desc)
        }
        CssVerticalAlign::Middle => {
            // Margin-box midpoint `y_margin + (mt + h + mb) / 2 = line_baseline - x_height / 2`
            // => border-box-top baseline = (h + mb - mt) / 2 + x_height / 2.
            (box_height + margin_bottom - margin_top) * 0.5 + parent_font_size * 0.25
        }
        CssVerticalAlign::Length => {
            let lh = if own_line_h > 0.0 { own_line_h } else { parent_font_size * 1.25 };
            let delta = match va_length {
                Length::Px(px) => px as f32,
                Length::Percent(pct) => (pct as f32 / 100.0) * lh,
                _ => 0.0,
            };
            base_b + delta
        }
        _ => base_b,
    }
}

/// Computes the y-down shift of an item's own baseline relative to its parent's baseline
/// (`> 0` moves lower on screen, `< 0` moves higher) for `inline_ifc` line-box layout.
///
/// `above` and `below` are the distances from the item's own baseline up to its margin/line top
/// and down to its margin/line bottom (`H = above + below`).
#[allow(clippy::too_many_arguments)]
pub(crate) fn vertical_align_delta(
    va: CssVerticalAlign,
    va_length: Length,
    above: f32,
    below: f32,
    own_line_h: f32,
    parent_font_size: f32,
    parent_ascent_descent: (f32, f32),
    dpr: f32,
) -> f32 {
    match va {
        CssVerticalAlign::Baseline | CssVerticalAlign::Top | CssVerticalAlign::Bottom => 0.0,
        CssVerticalAlign::Sub => blink_sub_shift(parent_font_size, dpr),
        CssVerticalAlign::Super => -blink_super_shift(parent_font_size, dpr),
        CssVerticalAlign::TextTop => above - parent_ascent_descent.0,
        CssVerticalAlign::TextBottom => parent_ascent_descent.1 - below,
        CssVerticalAlign::Middle => {
            // Align midpoint `(y_top + H / 2)` with `parent_baseline - x_height / 2`:
            // `(parent_baseline + delta - above) + (above + below) / 2 = parent_baseline - x_height / 2`
            // => `delta = (above - below) / 2 - x_height / 2`.
            (above - below) * 0.5 - parent_font_size * 0.25
        }
        CssVerticalAlign::Length => {
            let lh = if own_line_h > 0.0 { own_line_h } else { parent_font_size * 1.25 };
            let raise = match va_length {
                Length::Px(px) => px as f32,
                Length::Percent(pct) => (pct as f32 / 100.0) * lh,
                _ => 0.0,
            };
            -raise
        }
    }
}

/// Font and line-box metrics of a root paragraph or non-atomic inline ancestor box.
#[derive(Clone, Copy, Debug)]
pub(crate) struct IfcFontRef {
    pub font_size: f32,
    pub ascent: f32,
    pub descent: f32,
    pub above: f32,
    pub below: f32,
    pub line_height: f32,
}

/// Vertical-alignment metadata for one non-atomic inline ancestor box present on a line.
/// Must be ordered outer-to-inner so every `parent_box` index is `< bx`.
#[derive(Clone, Copy, Debug)]
pub(crate) struct IfcBoxSpec {
    pub parent_box: Option<usize>,
    pub va: CssVerticalAlign,
    pub va_len: Length,
    pub font: IfcFontRef,
}

/// Vertical-alignment metadata for one chunk (`TextRun`, `Atomic`, or `Break`) on a line.
#[derive(Clone, Copy, Debug)]
pub(crate) struct IfcChunkVSpec {
    pub parent_box: Option<usize>,
    pub va: CssVerticalAlign,
    pub va_len: Length,
    pub above: f32,
    pub below: f32,
    pub own_line_h: f32,
    /// False for zero-impact tokens (`Break`) that do not expand line extents.
    pub contributes: bool,
}

/// Resolved line-box height, root baseline, and absolute baseline for every inline ancestor box
/// and chunk on a single IFC line.
#[derive(Clone, Debug)]
pub(crate) struct ResolvedLineVertical {
    pub line_h: f32,
    #[cfg_attr(not(test), allow(dead_code))]
    pub line_baseline: f32,
    pub box_baselines: Vec<f32>,
    pub chunk_baselines: Vec<f32>,
}

/// Pure CSS 2.2 §10.8.1 line-box vertical alignment solver for one IFC line.
///
/// Handles baseline-relative alignments (`baseline`, `middle`, `sub`, `super`, `text-top`,
/// `text-bottom`, `<length>`, `<percentage>`) and line-relative alignments (`top`, `bottom`),
/// including nested inline ancestor chains.
pub(crate) fn resolve_line_vertical(
    cursor_y: f32,
    root: IfcFontRef,
    boxes: &[IfcBoxSpec],
    chunks: &[IfcChunkVSpec],
    dpr: f32,
) -> ResolvedLineVertical {
    let n_boxes = boxes.len();
    let mut box_rel = vec![0.0f32; n_boxes];
    let mut box_group: Vec<Option<usize>> = vec![None; n_boxes];

    // (min_y, max_y) relative to the root baseline (`0.0`).
    let mut line_ext = (-root.above, root.below);
    // Line-relative `top` / `bottom` alignment groups: `(is_top, min_y, max_y)` relative to each
    // group's own reference baseline.
    let mut groups: Vec<(bool, f32, f32)> = Vec::new();

    let extend_group = |line_ext: &mut (f32, f32),
                        groups: &mut Vec<(bool, f32, f32)>,
                        g: Option<usize>,
                        top_y: f32,
                        bot_y: f32| {
        match g {
            None => {
                line_ext.0 = line_ext.0.min(top_y);
                line_ext.1 = line_ext.1.max(bot_y);
            }
            Some(gi) => {
                groups[gi].1 = groups[gi].1.min(top_y);
                groups[gi].2 = groups[gi].2.max(bot_y);
            }
        }
    };

    for (bx, spec) in boxes.iter().enumerate() {
        let parent_font = spec.parent_box.map_or(root, |pb| boxes[pb].font);
        let (base, g) = match spec.parent_box {
            Some(pb) => (box_rel[pb], box_group[pb]),
            None => (0.0, None),
        };
        if matches!(spec.va, CssVerticalAlign::Top | CssVerticalAlign::Bottom) {
            let gi = groups.len();
            groups.push((spec.va == CssVerticalAlign::Top, -spec.font.above, spec.font.below));
            box_rel[bx] = 0.0;
            box_group[bx] = Some(gi);
            continue;
        }
        let delta = vertical_align_delta(
            spec.va,
            spec.va_len,
            spec.font.above,
            spec.font.below,
            spec.font.line_height,
            parent_font.font_size,
            (parent_font.ascent, parent_font.descent),
            dpr,
        );
        box_rel[bx] = base + delta;
        box_group[bx] = g;
        extend_group(
            &mut line_ext,
            &mut groups,
            g,
            box_rel[bx] - spec.font.above,
            box_rel[bx] + spec.font.below,
        );
    }

    let mut chunk_rel = vec![0.0f32; chunks.len()];
    let mut chunk_group: Vec<Option<usize>> = vec![None; chunks.len()];

    for (ci, ch) in chunks.iter().enumerate() {
        let parent_font = ch.parent_box.map_or(root, |pb| boxes[pb].font);
        let (base, g) = match ch.parent_box {
            Some(pb) => (box_rel[pb], box_group[pb]),
            None => (0.0, None),
        };
        if !ch.contributes {
            chunk_rel[ci] = base;
            chunk_group[ci] = g;
            continue;
        }
        if matches!(ch.va, CssVerticalAlign::Top | CssVerticalAlign::Bottom) {
            let gi = groups.len();
            groups.push((ch.va == CssVerticalAlign::Top, -ch.above, ch.below));
            chunk_rel[ci] = 0.0;
            chunk_group[ci] = Some(gi);
            continue;
        }
        let delta = vertical_align_delta(
            ch.va,
            ch.va_len,
            ch.above,
            ch.below,
            ch.own_line_h,
            parent_font.font_size,
            (parent_font.ascent, parent_font.descent),
            dpr,
        );
        let r = base + delta;
        chunk_rel[ci] = r;
        chunk_group[ci] = g;
        extend_group(&mut line_ext, &mut groups, g, r - ch.above, r + ch.below);
    }

    // CSS 2.2 §10.8.1: `top` and `bottom` subtrees expand the line box only when taller than the
    // baseline-aligned group (`top` grows downward; `bottom` grows upward).
    for &(is_top, gmin, gmax) in &groups {
        let gh = gmax - gmin;
        if gh > line_ext.1 - line_ext.0 {
            if is_top {
                line_ext.1 = line_ext.0 + gh;
            } else {
                line_ext.0 = line_ext.1 - gh;
            }
        }
    }

    let line_h = round_dev(line_ext.1 - line_ext.0, dpr);
    let line_baseline = cursor_y - line_ext.0;
    let group_baseline = |g: Option<usize>| -> f32 {
        match g {
            None => line_baseline,
            Some(gi) => {
                let (is_top, gmin, gmax) = groups[gi];
                if is_top {
                    cursor_y - gmin
                } else {
                    cursor_y + line_h - gmax
                }
            }
        }
    };

    let box_baselines = (0..n_boxes)
        .map(|bx| group_baseline(box_group[bx]) + box_rel[bx])
        .collect();
    let chunk_baselines = (0..chunks.len())
        .map(|ci| group_baseline(chunk_group[ci]) + chunk_rel[ci])
        .collect();

    ResolvedLineVertical {
        line_h,
        line_baseline,
        box_baselines,
        chunk_baselines,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vertical_align_baseline_shift_computes_all_variants_and_margins() {
        let sub = vertical_align_baseline_shift(
            CssVerticalAlign::Sub,
            Length::Auto,
            14.0,
            20.0,
            0.0,
            0.0,
            20.0,
            15.0,
            Some((12.0, 4.0)),
            1.0,
        );
        // shift = floor((15/5 + 1)*64)/64 = 4.0 -> 14 - 4 = 10
        assert!((sub - 10.0).abs() < 1e-4);

        let sup = vertical_align_baseline_shift(
            CssVerticalAlign::Super,
            Length::Auto,
            14.0,
            20.0,
            0.0,
            0.0,
            20.0,
            15.0,
            Some((12.0, 4.0)),
            1.0,
        );
        // shift = floor((15/3 + 1)*64)/64 = 6.0 -> 14 + 6 = 20
        assert!((sup - 20.0).abs() < 1e-4);

        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::TextTop,
                Length::Auto,
                14.0,
                20.0,
                2.0,
                0.0,
                20.0,
                16.0,
                Some((12.0, 4.0)),
                1.0
            ),
            10.0 // asc(12) - mt(2)
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::TextBottom,
                Length::Auto,
                14.0,
                20.0,
                0.0,
                3.0,
                20.0,
                16.0,
                Some((12.0, 4.0)),
                1.0
            ),
            19.0 // h(20) + mb(3) - desc(4)
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::Middle,
                Length::Auto,
                16.0,
                16.0,
                0.0,
                0.0,
                24.0,
                16.0,
                None,
                1.0
            ),
            12.0 // 16/2 + 16*0.25 = 8 + 4
        );
        // With vertical margins (mt=2, mb=6, h=16 => H=24): reported_b = (16+6-2)/2 + 4 = 14
        // so child.baseline = reported_b + mt = 16 = H/2 + x_height/2.
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::Middle,
                Length::Auto,
                22.0,
                16.0,
                2.0,
                6.0,
                24.0,
                16.0,
                None,
                1.0
            ),
            14.0
        );
        assert_eq!(
            vertical_align_baseline_shift(
                CssVerticalAlign::Length,
                Length::Percent(50.0),
                14.0,
                20.0,
                0.0,
                0.0,
                20.0,
                16.0,
                None,
                1.0
            ),
            24.0
        );
    }

    #[test]
    fn resolve_line_vertical_middle_aligns_svg_box_below_baseline_and_handles_top_bottom() {
        // Parent: font-size 16px, line-height 24px, asc 14, desc 4 -> above=17, below=7.
        let root = IfcFontRef {
            font_size: 16.0,
            ascent: 14.0,
            descent: 4.0,
            above: 17.0,
            below: 7.0,
            line_height: 24.0,
        };
        let chunks = vec![
            // Text run on baseline
            IfcChunkVSpec {
                parent_box: None,
                va: CssVerticalAlign::Baseline,
                va_len: Length::Auto,
                above: 17.0,
                below: 7.0,
                own_line_h: 24.0,
                contributes: true,
            },
            // 16px atomic box with `vertical-align: baseline` (above=16, below=0)
            IfcChunkVSpec {
                parent_box: None,
                va: CssVerticalAlign::Baseline,
                va_len: Length::Auto,
                above: 16.0,
                below: 0.0,
                own_line_h: 24.0,
                contributes: true,
            },
            // 16px atomic box with `vertical-align: middle` (above=16, below=0)
            IfcChunkVSpec {
                parent_box: None,
                va: CssVerticalAlign::Middle,
                va_len: Length::Auto,
                above: 16.0,
                below: 0.0,
                own_line_h: 24.0,
                contributes: true,
            },
            // 12px atomic box with `vertical-align: top`
            IfcChunkVSpec {
                parent_box: None,
                va: CssVerticalAlign::Top,
                va_len: Length::Auto,
                above: 12.0,
                below: 0.0,
                own_line_h: 24.0,
                contributes: true,
            },
            // 12px atomic box with `vertical-align: bottom`
            IfcChunkVSpec {
                parent_box: None,
                va: CssVerticalAlign::Bottom,
                va_len: Length::Auto,
                above: 12.0,
                below: 0.0,
                own_line_h: 24.0,
                contributes: true,
            },
        ];

        let res = resolve_line_vertical(24.0, root, &[], &chunks, 1.0);
        assert_eq!(res.line_h, 24.0);
        assert_eq!(res.line_baseline, 41.0); // cursor_y(24) + above(17)

        let base_box_y = res.chunk_baselines[1] - 16.0;
        let mid_box_y = res.chunk_baselines[2] - 16.0;
        let top_box_y = res.chunk_baselines[3] - 12.0;
        let bot_box_y = res.chunk_baselines[4] - 12.0;

        // Baseline box sits at 41 - 16 = 25; middle box sits at 41 - (8 + 4) = 29 (+4px lower!).
        assert_eq!(base_box_y, 25.0);
        assert_eq!(mid_box_y, 29.0);
        assert_eq!(mid_box_y + 8.0, res.line_baseline - 4.0); // midpoint == baseline - x_height/2
        assert_eq!(top_box_y, 24.0); // line top
        assert_eq!(bot_box_y + 12.0, 48.0); // line bottom
    }

    #[test]
    fn resolve_line_vertical_expands_line_for_tall_top_and_bottom_items() {
        let root = IfcFontRef {
            font_size: 16.0,
            ascent: 14.0,
            descent: 4.0,
            above: 17.0,
            below: 7.0,
            line_height: 24.0,
        };
        // A 30px tall `vertical-align: bottom` item expands the line upward by 6px so baseline shifts down.
        let chunks = vec![IfcChunkVSpec {
            parent_box: None,
            va: CssVerticalAlign::Bottom,
            va_len: Length::Auto,
            above: 30.0,
            below: 0.0,
            own_line_h: 24.0,
            contributes: true,
        }];
        let res = resolve_line_vertical(0.0, root, &[], &chunks, 1.0);
        assert_eq!(res.line_h, 30.0);
        assert_eq!(res.line_baseline, 23.0); // shifted down by 6px
        assert_eq!(res.chunk_baselines[0] - 30.0, 0.0);
    }
}
