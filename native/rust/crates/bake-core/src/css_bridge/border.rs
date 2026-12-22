//! W3C CSS Backgrounds & Borders Level 3 border-style and used border-width resolution.
//!
//! Per CSS Backgrounds & Borders Level 3 §3.2–3.3:
//! - Initial `border-*-style` is `none`.
//! - Computed/used `border-*-width` is `0` whenever the corresponding side's `border-*-style` is
//!   `none` or `hidden` (so an undeclared border draws nothing and takes zero layout space).

pub const BORDER_STYLE_SOLID: u8 = 0;
pub const BORDER_STYLE_DASHED: u8 = 1;
pub const BORDER_STYLE_DOTTED: u8 = 2;
pub const BORDER_STYLE_NONE: u8 = 3;

/// Map a CSS `border-*-style` keyword to the host's border-style encoding (`0=solid`, `1=dashed`,
/// `2=dotted`, `3=none/hidden`). Unset or unrecognized keywords default to [`BORDER_STYLE_NONE`].
pub fn border_style_to_u8(s: &str) -> u8 {
    match s.trim().to_ascii_lowercase().as_str() {
        "solid" | "double" | "groove" | "ridge" | "inset" | "outset" => BORDER_STYLE_SOLID,
        "dashed" => BORDER_STYLE_DASHED,
        "dotted" => BORDER_STYLE_DOTTED,
        _ => BORDER_STYLE_NONE,
    }
}

/// W3C used border width for one side: `0.0` when `style` is [`BORDER_STYLE_NONE`], else
/// `width.max(0.0)`.
#[inline]
pub fn used_border_width(style: u8, width: f32) -> f32 {
    if style == BORDER_STYLE_NONE {
        0.0
    } else {
        width.max(0.0)
    }
}

/// Resolve the 4 per-side CSS border styles `[top, right, bottom, left]` and raw widths into
/// `(effective_border_style, used_widths, side_styles)`.
///
/// Any side whose style is `none`/`hidden` (including undeclared initial `none`) computes to
/// `0.0` used width. When all 4 sides are `none`/`hidden`, `effective_border_style` is
/// [`BORDER_STYLE_NONE`].
pub fn resolve_css_borders(
    side_styles: [&str; 4],
    raw_widths: [f32; 4],
) -> (u8, [f32; 4], [u8; 4]) {
    let mut styles = [BORDER_STYLE_NONE; 4];
    let mut widths = [0.0f32; 4];
    let mut active = BORDER_STYLE_NONE;
    for i in 0..4 {
        let st = border_style_to_u8(side_styles[i]);
        styles[i] = st;
        if st != BORDER_STYLE_NONE {
            if active == BORDER_STYLE_NONE {
                active = st;
            }
            widths[i] = raw_widths[i].max(0.0);
        }
    }
    (active, widths, styles)
}

/// Resolve final `(border_style, [top, right, bottom, left])` after layering inline style
/// overrides onto CSS per-side styles.
///
/// - When inline explicitly declares `StyleKey::BorderStyle`, that style governs all 4 sides.
/// - Otherwise each side retains its CSS side style (`css_side_styles[i]`), so an inline
///   `borderTopWidth` without an explicit `borderStyle` still computes to `0.0` when CSS
///   `border-top-style` is `none`.
pub fn resolve_merged_border_widths(
    css_side_styles: [u8; 4],
    inline_border_style: Option<u8>,
    candidate_widths: [f32; 4],
) -> (u8, [f32; 4]) {
    if let Some(st) = inline_border_style {
        let widths = [
            used_border_width(st, candidate_widths[0]),
            used_border_width(st, candidate_widths[1]),
            used_border_width(st, candidate_widths[2]),
            used_border_width(st, candidate_widths[3]),
        ];
        return (st, widths);
    }
    let mut active = BORDER_STYLE_NONE;
    let mut widths = [0.0f32; 4];
    for i in 0..4 {
        let st = css_side_styles[i];
        if st != BORDER_STYLE_NONE {
            if active == BORDER_STYLE_NONE {
                active = st;
            }
            widths[i] = candidate_widths[i].max(0.0);
        }
    }
    (active, widths)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn border_style_to_u8_defaults_undeclared_and_none_hidden_to_none() {
        assert_eq!(border_style_to_u8("solid"), BORDER_STYLE_SOLID);
        assert_eq!(border_style_to_u8(" SOLID "), BORDER_STYLE_SOLID);
        assert_eq!(border_style_to_u8("double"), BORDER_STYLE_SOLID);
        assert_eq!(border_style_to_u8("dashed"), BORDER_STYLE_DASHED);
        assert_eq!(border_style_to_u8("dotted"), BORDER_STYLE_DOTTED);
        assert_eq!(border_style_to_u8("none"), BORDER_STYLE_NONE);
        assert_eq!(border_style_to_u8("hidden"), BORDER_STYLE_NONE);
        assert_eq!(border_style_to_u8(""), BORDER_STYLE_NONE);
        assert_eq!(border_style_to_u8("bogus"), BORDER_STYLE_NONE);
    }

    #[test]
    fn used_border_width_zeroes_none_and_clamps_negative_widths() {
        assert_eq!(used_border_width(BORDER_STYLE_NONE, 4.0), 0.0);
        assert_eq!(used_border_width(BORDER_STYLE_NONE, -2.0), 0.0);
        assert_eq!(used_border_width(BORDER_STYLE_SOLID, 4.0), 4.0);
        assert_eq!(used_border_width(BORDER_STYLE_DASHED, 2.5), 2.5);
        assert_eq!(used_border_width(BORDER_STYLE_DOTTED, 1.0), 1.0);
        assert_eq!(used_border_width(BORDER_STYLE_SOLID, -3.0), 0.0);
    }

    #[test]
    fn resolve_css_borders_zeroes_undeclared_sides_and_preserves_declared_sides() {
        // Undeclared / none on all sides: zero width, BORDER_STYLE_NONE.
        assert_eq!(
            resolve_css_borders(["none", "none", "none", "none"], [4.0, 4.0, 4.0, 4.0]),
            (BORDER_STYLE_NONE, [0.0, 0.0, 0.0, 0.0], [BORDER_STYLE_NONE; 4])
        );

        // Per-side: top has width 4 with style none, bottom has width 2 with style dashed,
        // left has width 3 with style dotted (first active side determines active style).
        assert_eq!(
            resolve_css_borders(["none", "hidden", "dashed", "dotted"], [4.0, 5.0, 2.0, 3.0]),
            (
                BORDER_STYLE_DASHED,
                [0.0, 0.0, 2.0, 3.0],
                [
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_DASHED,
                    BORDER_STYLE_DOTTED,
                ]
            )
        );

        // Negative raw width on an active side clamps to 0.0.
        assert_eq!(
            resolve_css_borders(["solid", "none", "none", "none"], [-1.0, 0.0, 0.0, 0.0]),
            (
                BORDER_STYLE_SOLID,
                [0.0, 0.0, 0.0, 0.0],
                [
                    BORDER_STYLE_SOLID,
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_NONE,
                ]
            )
        );
    }

    #[test]
    fn resolve_merged_border_widths_honors_inline_override_and_css_side_styles() {
        // No CSS border-style + no inline borderStyle -> zeroed even when inline sets width.
        assert_eq!(
            resolve_merged_border_widths([BORDER_STYLE_NONE; 4], None, [4.0, 4.0, 4.0, 4.0]),
            (BORDER_STYLE_NONE, [0.0, 0.0, 0.0, 0.0])
        );

        // RN compat / inline explicit borderStyle: solid activates all non-negative widths.
        assert_eq!(
            resolve_merged_border_widths(
                [BORDER_STYLE_NONE; 4],
                Some(BORDER_STYLE_SOLID),
                [2.0, 0.0, 1.0, -1.0]
            ),
            (BORDER_STYLE_SOLID, [2.0, 0.0, 1.0, 0.0])
        );

        // Inline borderStyle: none overrides CSS solid and zeroes all 4 sides.
        assert_eq!(
            resolve_merged_border_widths(
                [BORDER_STYLE_SOLID; 4],
                Some(BORDER_STYLE_NONE),
                [3.0, 3.0, 3.0, 3.0]
            ),
            (BORDER_STYLE_NONE, [0.0, 0.0, 0.0, 0.0])
        );

        // CSS border-bottom-style: solid + inline borderTopWidth: 6 (no inline borderStyle):
        // top stays 0.0 (none), bottom keeps 2.0 (solid), active style is solid.
        assert_eq!(
            resolve_merged_border_widths(
                [
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_NONE,
                    BORDER_STYLE_SOLID,
                    BORDER_STYLE_DOTTED,
                ],
                None,
                [6.0, 0.0, 2.0, -4.0]
            ),
            (BORDER_STYLE_SOLID, [0.0, 0.0, 2.0, 0.0])
        );
    }
}
