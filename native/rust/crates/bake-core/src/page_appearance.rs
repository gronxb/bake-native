//! Whether what is drawn over a page (a header's title, the status bar's text) stands on a dark
//! page. The hosts get this answer and decide nothing themselves.
//!
//! In order: the header's own background, the opaque colour behind the text, `color-scheme`.
//! A gradient, an image or a partly transparent colour says nothing reliable about what is behind
//! the text, so `color-scheme` decides there too, and the system's mode when the page names none.
//! A page with no background and no `color-scheme` is the white canvas, also in a dark system.

use bake_css::{ColorScheme, ComputedStyle as CssComputed};

/// What one box puts behind the text over it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Surface {
    /// It paints nothing: what is behind it shows.
    Clear,
    /// One opaque colour (ARGB).
    Color(u32),
    /// A gradient, an image or a partly transparent colour.
    Unknown,
}

impl Surface {
    pub(crate) fn of(argb: u32, has_image: bool) -> Self {
        match argb >> 24 {
            _ if has_image => Self::Unknown,
            0 => Self::Clear,
            0xff => Self::Color(argb),
            _ => Self::Unknown,
        }
    }

    pub(crate) fn of_css(css: &CssComputed) -> Self {
        let argb = css.background_color.map_or(0, crate::css_bridge::rgba_to_argb);
        Self::of(argb, css.bg.background_image.is_some())
    }

    /// This box's surface with `behind` behind it.
    pub(crate) fn over(self, behind: Self) -> Self {
        if self == Self::Clear { behind } else { self }
    }

    /// `scheme`: what `color-scheme` makes of the page, None when the page names none.
    pub(crate) fn is_dark(self, scheme: Option<ColorScheme>, system_dark: bool) -> bool {
        match self {
            Self::Color(argb) => is_dark_argb(argb),
            Self::Clear => scheme == Some(ColorScheme::Dark),
            Self::Unknown => scheme.map_or(system_dark, |s| s == ColorScheme::Dark),
        }
    }
}

/// The scheme an author named for this box, on it or around it (`inherited`). `normal`, the initial
/// value, names none, and the used value alone (light) does not tell it from `light`.
pub(crate) fn named_scheme(css: &CssComputed, inherited: Option<ColorScheme>) -> Option<ColorScheme> {
    let named = match css.declared.get("color-scheme") {
        None => inherited.is_some(),
        Some(raw) => {
            let says = |words: &[&str]| {
                raw.split_ascii_whitespace().any(|w| words.iter().any(|word| w.eq_ignore_ascii_case(word)))
            };
            says(&["light", "dark"])
                || (inherited.is_some() && says(&["inherit", "unset", "revert", "revert-layer"]))
        }
    };
    named.then_some(css.color_scheme)
}

fn is_dark_argb(argb: u32) -> bool {
    let channel = |shift: u32| ((argb >> shift) & 0xff) as f32 / 255.0;
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0) < 0.5
}

/// Whether a box at `top` with this size is the page's background rather than a card in it.
pub(crate) fn covers_page(top: f32, size: (f32, f32), page: (f32, f32)) -> bool {
    page.0 > 1.0 && page.1 > 1.0 && top <= 16.0 && size.0 >= page.0 * 0.9 && size.1 >= page.1 * 0.75
}

#[cfg(test)]
mod tests {
    use super::*;
    use ColorScheme::{Dark, Light};

    #[test]
    fn an_opaque_color_decides_whatever_the_scheme_is() {
        for scheme in [None, Some(Light), Some(Dark)] {
            for system_dark in [false, true] {
                let is_dark = |argb| Surface::of(argb, false).is_dark(scheme, system_dark);
                assert!(is_dark(0xff0b_0e14));
                assert!(!is_dark(0xfff3_f7f7));
                // Green looks light and blue looks dark at the same channel value.
                assert!(!is_dark(0xff00_ff00));
                assert!(is_dark(0xff00_00ff));
            }
        }
    }

    #[test]
    fn a_named_scheme_decides_over_everything_else() {
        for surface in [
            Surface::of(0, false),
            Surface::of(0xfe00_0000, false),
            Surface::of(0x01ff_ffff, false),
            Surface::of(0xff00_0000, true),
            Surface::of(0, true),
        ] {
            for system_dark in [false, true] {
                assert!(surface.is_dark(Some(Dark), system_dark), "{surface:?}");
                assert!(!surface.is_dark(Some(Light), system_dark), "{surface:?}");
            }
        }
    }

    #[test]
    fn without_a_scheme_the_system_decides_only_where_something_is_painted() {
        for system_dark in [false, true] {
            assert_eq!(Surface::Unknown.is_dark(None, system_dark), system_dark);
            assert!(!Surface::Clear.is_dark(None, system_dark), "the canvas is white");
        }
    }

    #[test]
    fn only_a_clear_box_shows_what_is_behind_it() {
        let behind = Surface::Color(0xff00_0000);
        assert_eq!(Surface::Clear.over(behind), behind);
        assert_eq!(Surface::Unknown.over(behind), Surface::Unknown);
        assert_eq!(Surface::Color(0xffff_ffff).over(behind), Surface::Color(0xffff_ffff));
    }

    #[test]
    fn a_card_or_a_box_lower_down_is_not_the_page() {
        let page = (400.0, 800.0);
        assert!(covers_page(0.0, page, page));
        assert!(covers_page(16.0, (360.0, 600.0), page));
        assert!(!covers_page(17.0, page, page));
        assert!(!covers_page(0.0, (359.0, 800.0), page));
        assert!(!covers_page(0.0, (400.0, 599.0), page));
        assert!(!covers_page(0.0, (0.0, 0.0), (0.0, 0.0)));
    }
}
