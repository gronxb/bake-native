//! The width of a border side (CSS Backgrounds 3 §3.3). The cascade here and the `style` prop in
//! `bake-core` both use this.

/// `medium` in px, the initial `border-width` and `outline-width`.
pub const MEDIUM_LINE_WIDTH: f64 = 3.0;

/// Whether a side with this `border-style` has a line. `none` and `hidden` have none: they mean the
/// same outside a table.
pub fn border_has_line(style: &str) -> bool {
    !(style.eq_ignore_ascii_case("none") || style.eq_ignore_ascii_case("hidden"))
}

/// The used width of one side: 0 without a line, so it is not drawn and takes no space. `width` is
/// asked for only when there is a line.
pub fn used_border_width<W: Default>(has_line: bool, width: impl FnOnce() -> W) -> W {
    if has_line { width() } else { W::default() }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_side_without_a_line_has_no_width() {
        for style in ["none", "hidden", "HIDDEN"] {
            assert_eq!(used_border_width(border_has_line(style), || 4.0), 0.0, "{style}");
        }
        for style in crate::properties::BORDER_STYLES.iter().filter(|s| !["none", "hidden"].contains(s)) {
            assert_eq!(used_border_width(border_has_line(style), || 4.0), 4.0, "{style}");
        }
    }
}
