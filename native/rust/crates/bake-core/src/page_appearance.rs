//! Which box is the background of a page, and whether text over a colour has to be light. The colour itself
//! comes from `doc::page_background`; the hosts get both answers and decide nothing themselves.

/// The colour, when nothing shows through it.
pub(crate) fn opaque(argb: u32) -> Option<u32> {
    (argb >> 24 == 0xff).then_some(argb)
}

/// `front` over the opaque `behind`, as CSS draws a partly clear `background-color` (source-over).
pub(crate) fn over(front: u32, behind: u32) -> u32 {
    let alpha = front >> 24;
    [16, 8, 0].into_iter().fold(0xff00_0000, |out, shift| {
        let channel = |argb: u32| (argb >> shift) & 0xff;
        out | ((channel(front) * alpha + channel(behind) * (255 - alpha) + 127) / 255) << shift
    })
}

/// Whether text over this opaque colour has to be light.
pub(crate) fn is_dark(argb: u32) -> bool {
    let channel = |shift: u32| ((argb >> shift) & 0xff) as f32 / 255.0;
    0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0) < 0.5
}

/// What one box says about its page, as the host's view shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub(crate) struct PagePaint {
    /// Its opaque colour (ARGB). 0: it has none, or a picture lies over it.
    pub(crate) argb: u32,
    /// Something shows through the box and through all that is in it.
    pub(crate) faded: bool,
}

type Size = (f32, f32);

/// The size from which a box fills a page. None: the page has no size, so nothing does.
fn fill_size(page: Size) -> Option<Size> {
    (page.0 > 0. && page.1 > 0.).then_some((page.0 * 0.9, page.1 * 0.75))
}

/// Whether a box is the background of a page of this size rather than a card in it. `top`: how far below
/// the top of the page the box begins.
pub(crate) fn fills_page(top: f32, size: Size, page: Size) -> bool {
    fill_size(page).is_some_and(|fill| top <= 16. && size.0 >= fill.0 && size.1 >= fill.1)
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

    /// What `fills_page` can tell of a box with these pages. Equal values have equal answers.
    pub(crate) fn seen(self, top: f32, size: Size) -> Option<(f32, Size)> {
        (size.0 >= self.min.0 && size.1 >= self.min.1)
            .then(|| (top, (size.0.min(self.max.0), size.1.min(self.max.1))))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_over_a_dark_colour_is_light() {
        for (argb, dark) in [
            (0xff0b_0e14, true),
            (0xfff3_f7f7, false),
            // Green looks light and blue looks dark at the same channel value.
            (0xff00_ff00, false),
            (0xff00_00ff, true),
        ] {
            assert_eq!(is_dark(argb), dark, "{argb:08x}");
        }
    }

    #[test]
    fn a_partly_clear_colour_lies_over_the_one_behind_it() {
        const WHITE: u32 = 0xffff_ffff;
        const BLACK: u32 = 0xff00_0000;
        for (front, behind, seen) in [
            (0, 0xff12_3456, 0xff12_3456),
            (0xff12_3456, WHITE, 0xff12_3456),
            (0xcc00_0000, WHITE, 0xff33_3333),
            (0x1a00_0000, WHITE, 0xffe5_e5e5),
            (0x8000_0000, BLACK, BLACK),
            (0x80ff_0000, 0xff00_00ff, 0xff80_007f),
        ] {
            assert_eq!(over(front, behind), seen, "{front:08x} over {behind:08x}");
        }
    }

    #[test]
    fn only_alpha_255_is_opaque() {
        assert_eq!(opaque(0xff00_0000), Some(0xff00_0000));
        assert_eq!(opaque(0xfeff_ffff), None);
        assert_eq!(opaque(0), None);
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
                        assert_eq!(fills_page(a.0, a.1, page), fills_page(b.0, b.1, page), "{a:?} {b:?} {page:?}");
                    }
                }
            }
        }
        assert_eq!(range.seen(0.0, (400.0, 60.0)), range.seen(900.0, (400.0, 90.0)), "list rows");
        assert_eq!(range.seen(0.0, (400.0, 900.0)), range.seen(0.0, (400.0, 5000.0)), "content that grows");
        assert_eq!(FillRange::with(None, (0.0, 0.0)), None);
    }
}
