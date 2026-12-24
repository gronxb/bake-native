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

    /// This box's surface, with everything in it, at an opacity.
    pub(crate) fn seen_at(self, opacity: Opacity) -> Self {
        match opacity {
            Opacity::Full => self,
            Opacity::Partial if self != Self::Clear => Self::Unknown,
            Opacity::Partial | Opacity::Zero => Self::Clear,
        }
    }

    /// The colour, 0 when it is not known.
    pub(crate) fn color(self) -> u32 {
        if let Self::Color(argb) = self { argb } else { 0 }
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

/// What a box's `opacity` says about the colour behind the text over it. A fade changes it twice.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Opacity {
    /// The box and what is in it are not there.
    Zero,
    /// What is behind the box shows through all of it.
    Partial,
    Full,
}

impl Opacity {
    pub(crate) fn of(opacity: f32) -> Self {
        match opacity {
            o if o >= 1.0 => Self::Full,
            o if o > 0.0 => Self::Partial,
            _ => Self::Zero,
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

type Size = (f32, f32);

/// The size from which a box fills a page. None: the page is not laid out, so nothing does.
fn fill_size(page: Size) -> Option<Size> {
    (page.0 > 1.0 && page.1 > 1.0).then_some((page.0 * 0.9, page.1 * 0.75))
}

/// Whether a box at `top` with this size is the page's background rather than a card in it.
pub(crate) fn covers_page(top: f32, size: Size, page: Size) -> bool {
    fill_size(page).is_some_and(|fill| top <= 16.0 && size.0 >= fill.0 && size.1 >= fill.1)
}

/// The smallest and the largest size that fills one of the pages somebody asked about. It tells a
/// new frame that may change an answer from one that cannot, without a look at the page: a list
/// row is too small for every page, and a page's content that grows further fills it as before.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct FillRange {
    min: Size,
    max: Size,
}

impl FillRange {
    /// `range` and this page.
    pub(crate) fn with(range: Option<Self>, page: Size) -> Option<Self> {
        let Some(fill) = fill_size(page) else { return range };
        let Self { min, max } = range.unwrap_or(Self { min: fill, max: fill });
        Some(Self {
            min: (min.0.min(fill.0), min.1.min(fill.1)),
            max: (max.0.max(fill.0), max.1.max(fill.1)),
        })
    }

    /// What `covers_page` can tell of a box with these pages. Equal values have equal answers.
    pub(crate) fn seen(self, top: f32, size: Size) -> Option<(f32, Size)> {
        (size.0 >= self.min.0 && size.1 >= self.min.1)
            .then(|| (top, (size.0.min(self.max.0), size.1.min(self.max.1))))
    }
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
    fn only_full_opacity_keeps_a_color() {
        let black = Surface::Color(0xff00_0000);
        for (opacity, seen) in [
            (1.0, black),
            (0.999, Surface::Unknown),
            (0.001, Surface::Unknown),
            (0.0, Surface::Clear),
        ] {
            assert_eq!(black.seen_at(Opacity::of(opacity)), seen, "{opacity}");
            assert_eq!(Surface::Clear.seen_at(Opacity::of(opacity)), Surface::Clear, "{opacity}");
        }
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

    #[test]
    fn a_frame_seen_as_the_same_fills_the_same_pages() {
        let pages = [(400.0, 800.0), (300.0, 400.0), (0.0, 0.0)];
        let range = pages.iter().fold(None, |range, &page| FillRange::with(range, page)).unwrap();
        let mut boxes = Vec::new();
        for top in [0.0, 16.0, 17.0] {
            for w in [0.0, 269.0, 270.0, 359.0, 360.0, 400.0] {
                for h in [0.0, 299.0, 300.0, 599.0, 600.0, 800.0, 5000.0] {
                    boxes.push((top, (w, h)));
                }
            }
        }
        for &a in &boxes {
            for &b in &boxes {
                if range.seen(a.0, a.1) == range.seen(b.0, b.1) {
                    for page in pages {
                        assert_eq!(covers_page(a.0, a.1, page), covers_page(b.0, b.1, page), "{a:?} {b:?} {page:?}");
                    }
                }
            }
        }
        assert_eq!(range.seen(0.0, (400.0, 60.0)), range.seen(900.0, (400.0, 90.0)), "list rows");
        assert_eq!(range.seen(0.0, (400.0, 900.0)), range.seen(0.0, (400.0, 5000.0)), "content that grows");
        assert_eq!(FillRange::with(None, (0.0, 0.0)), None);
    }
}
