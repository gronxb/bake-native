//! Text in a box that is narrower than one of its words (#532).
//!
//! CSS breaks such a text at its break opportunities only, and the word that does not fit sticks out of the
//! box. The line breakers of the hosts cut it instead, and take a width of 0 for no width at all. So the core
//! breaks these lines itself and sends the hosts finished pieces, as it does for a text with inline boxes.
//! Every other text stays with its host.
//!
//! Whether a word fits is mostly known without a measure: by the size of its font (`CharWidth`), or for a number by the
//! widths of its characters (`number_widths`). Only the words left over are measured. A box with a fixed width and height
//! gets no measure from the layout, so there the text is asked for once it is drawn.
use super::measurement::Measurement;
use super::number_widths::is_number;
use super::text::{each_token, laid_out_text};
use super::text_measure::{measurer, widest_token};
use super::*;
use std::cell::RefCell;

/// The content widths for which `Node::narrow_below` tells whether a word sticks out: `from` and all wider ones, with
/// the fonts of one generation. Another text or font size takes this back.
#[derive(Clone, Copy)]
pub(crate) struct NarrowKnown {
    from: f32,
    fonts: u32,
}

impl Default for NarrowKnown {
    fn default() -> Self {
        Self { from: f32::INFINITY, fonts: 0 }
    }
}

impl NarrowKnown {
    fn at(self, width: f32, fonts: u32, dpr: f32) -> bool {
        self.fonts == fonts && !is_narrow(width, self.from, dpr)
    }

    /// Notes that `narrow_below` now holds for `width`.
    fn note(n: &Node, width: f32, fonts: u32) {
        let known = n.narrow_known.get();
        let from = if known.fonts == fonts { known.from.min(width) } else { width };
        n.narrow_known.set(Self { from, fonts });
    }
}

/// Whether a line of `n` may only break between words. Otherwise a word is cut where the box ends
/// (`overflow-wrap`, `break-all`), or no line breaks at the box at all (`nowrap`, `pre`).
pub(super) fn keeps_words_whole(n: &Node) -> bool {
    let i = &n.computed.inherited;
    n.effective_view_kind() == VIEW_KIND_TEXT
        && !matches!(i.white_space, 1 | 2)
        && i.word_break != 1
        && i.overflow_wrap == 0
}

/// `widest`: the widest piece that no line breaks. A width of 0 is a width like any other. Both are whole units of
/// 1/64 device px, but their sums in `f32` have noise in the last bits. The half unit is only for that noise. It is
/// no tolerance towards Chromium: a word that is one whole unit too wide is narrow, because a host would cut it.
pub(super) fn is_narrow(width: f32, widest: f32, dpr: f32) -> bool {
    width + 0.5 / (64. * dpr) < widest
}

/// The whole text fits in `width`, and so does each word. This takes back what an older text or font needed.
pub(super) fn fits<H>(n: &Node, width: f32, metrics: &Measurement<'_, H>) {
    n.narrow_below.set(n.narrow_below.get().min(width));
    NarrowKnown::note(n, width, metrics.field_fonts.generation);
}

/// Gives `found` each word of `text` that could be wider than `width`. With `ask` the host is asked for "W" and for the
/// characters of a number, both once for each font. Without it nothing is asked and nothing is allocated.
unsafe fn doubtful<'a, H: NativeHostConfig>(
    n: &Node, text: &'a str, width: f32, metrics: &mut Measurement<'_, H>, styled: Option<StyledMeasureFn>, ask: bool,
    mut found: impl FnMut(&'a str),
) {
    let (i, dpr) = (&n.computed.inherited, metrics.dpr);
    let char_width = |w| CharWidth::new(i.font_size, w, i.letter_spacing);
    // "W" is asked only for a word that fits at 1 em.
    let (by_em, mut by_w) = (char_width(0.), None);
    // A measured width is rounded up to a layout unit.
    let room = width - 1. / (64. * dpr);
    each_token(text, false, i.word_break == 2, |word| {
        if by_em.surely_fits(word, room) {
            if by_w.is_none() {
                let w = if ask { Some(metrics.widest_letter(n, styled).0) } else { metrics.known_widest_letter(n) };
                by_w = w.map(char_width);
            }
            if by_w.is_some_and(|by_w| by_w.surely_fits(word, room)) {
                return;
            }
        }
        if !(is_number(word) && metrics.number_bound(n, word, ask).is_some_and(|bound| bound <= room)) {
            found(word);
        }
    });
}

/// Whether a word of `text` does not fit in `width`, for a text that does not fit on one line there. Most texts have no
/// word that could be too wide: they cost no measure and no allocation. Any other word is measured, so the answer is exact.
pub(super) unsafe fn settle<H: NativeHostConfig>(
    n: &Node, text: &str, width: f32, metrics: &mut Measurement<'_, H>, styled: Option<StyledMeasureFn>,
    measure: &impl Fn(&mut Measurement<'_, H>, &str, f32, u8) -> (f32, f32),
) -> bool {
    let mut words = Vec::new();
    doubtful(n, text, width, metrics, styled, true, |word| words.push(word));
    if words.is_empty() {
        fits(n, width, metrics);
        return false;
    }
    let widest = widest_token(words, &mut |word, width, lines| measure(metrics, word, width, lines));
    n.narrow_below.set(widest);
    NarrowKnown::note(n, width, metrics.field_fonts.generation);
    is_narrow(width, widest, metrics.dpr)
}

/// How wide a character of a font can be, to know without a measure that a word fits.
#[derive(Clone, Copy)]
struct CharWidth {
    /// The larger one of 1 em and the font's "W".
    widest: f32,
    spacing: f32,
}

impl CharWidth {
    /// `w`: the width of "W".
    fn new(em: f32, w: f32, spacing: f32) -> Self {
        Self { widest: em.max(w), spacing }
    }

    /// Whether `word` is no wider than `room` in any case. "No" says only that it has to be measured.
    ///
    /// Known limit, in every box: the average character of a word is taken to be no wider than 1 em and "W", twice that
    /// outside of ASCII. A word that breaks this, such as "mmmm" in a font with an "m" of 2 em, can stay with its host,
    /// which cuts it.
    /// Other scripts, ligature signs such as U+FDFD and the icons of a font have no such bound.
    fn surely_fits(self, word: &str, room: f32) -> bool {
        let mut width = 0.;
        for c in word.chars() {
            let bound = match c {
                '!'..='~' => self.widest,
                // Latin, Greek, Cyrillic and their marks; dashes, quotes and "…"; joined emoji.
                '\u{A1}'..='\u{52F}' | '\u{2010}'..='\u{2027}' | '\u{200D}' | '\u{FE0F}' | '\u{1F000}'..='\u{1FAFF}'
                // Kana, ideographs, Hangul and full-width forms.
                | '\u{3001}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{AC00}'..='\u{D7A3}'
                | '\u{F900}'..='\u{FAFF}' | '\u{FF01}'..='\u{FF60}' => 2. * self.widest,
                _ => return false,
            };
            width += bound + self.spacing;
        }
        width <= room
    }
}

/// The width in which the lines of `n` break, in a content box `width` wide. The text of a flex container is
/// its anonymous item, which is at least as wide as its widest word, unless a column stretches it
/// (`text_item_insets`).
pub(super) fn line_width(n: &Node, width: f32) -> f32 {
    let c = &n.computed;
    if is_flex_text(n) && (matches!(c.flex_direction, 0 | 2) || c.align_items != 0) {
        width.max(n.narrow_below.get())
    } else {
        width
    }
}

/// The text or its style changed. The width of its widest word stays until layout measures the text again:
/// a new color needs no layout and changes no width.
pub(super) unsafe fn refresh(node: *mut Node) {
    if let Some(state) = &mut (*node).paragraph {
        state.refresh = true;
    }
}

/// Lays out a narrow text. Its words are measured once: another width breaks the same pieces again.
pub(super) unsafe fn layout(
    ptr: *mut Node,
    width: MeasureWidth,
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled: Option<StyledMeasureFn>,
    font: Option<StyledFontMetricsFn>,
) -> (f32, f32) {
    state(ptr);
    inline_text::layout(ptr, width, metrics, styled, font)
}

unsafe fn state(ptr: *mut Node) {
    let state = (*ptr).paragraph.get_or_insert_with(Box::default);
    if !state.plain {
        (state.plain, state.refresh) = (true, true);
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// Decides for the final box who breaks the lines of a text, the core or its host.
    pub(super) unsafe fn settle_narrow_text(&mut self, node: *mut Node, vk: u32, frame: Frame, dirty: &mut u16) {
        if (*node).paragraph.as_ref().is_some_and(|p| !p.plain) {
            return;
        }
        let n = &*node;
        let narrow = vk == VIEW_KIND_TEXT
            && n.text.as_deref().is_some_and(|t| !t.is_empty())
            && n.shared_line_limit != Some(0)
            && keeps_words_whole(n)
            && {
                let [_, right, _, left] = self.text_insets(node);
                let width = (frame.w - left - right).max(0.);
                if width > 0. && !is_flex_text(n) && !n.narrow_known.get().at(width, self.field_fonts.generation, self.dpr) {
                    self.ask_whether_it_fits(node, width);
                }
                width == 0. || is_narrow(width, n.narrow_below.get(), self.dpr)
            };
        if narrow {
            state(node);
        } else if (*node).paragraph.take().is_some() && std::mem::take(&mut (*node).inline_items) != 0 {
            // The host still has the pieces: draw the node again in full.
            (*node).applied.visual = None;
            *dirty |= DIRTY_TEXT;
        }
    }

    /// The layout never measured this text at `width` or less: its box has a fixed width and height, or got its width
    /// from its neighbours.
    unsafe fn ask_whether_it_fits(&mut self, node: *mut Node, width: f32) {
        let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
        let metrics = &mut self.measurement();
        if !metrics.available() {
            return;
        }
        let mut whole = true;
        doubtful(&*node, &laid_out_text(&*node), width, metrics, styled, true, |_| whole = false);
        if whole {
            fits(&*node, width, metrics);
        } else {
            measurer(metrics, styled, fonts, &RefCell::default())(node, MeasureWidth::Definite(width));
        }
    }

    /// Whether the new text of a box that keeps its size may go to the host at once: no word can be wider than the box.
    /// Asks nothing. "No" says only that it has to be asked.
    pub(super) unsafe fn new_text_fits(&mut self, node: *mut Node) -> bool {
        let n = &*node;
        if !keeps_words_whole(n) || is_flex_text(n) || n.text.as_deref().is_none_or(str::is_empty) {
            return true;
        }
        let Some(frame) = n.applied.frame else { return false };
        let [_, right, _, left] = self.text_insets(node);
        let width = (frame.w - left - right).max(0.);
        let styled = self.styled_measure;
        let metrics = &mut self.measurement();
        if !metrics.available() {
            return true;
        }
        let mut whole = true;
        doubtful(n, &laid_out_text(n), width, metrics, styled, false, |_| whole = false);
        if whole {
            fits(n, width, metrics);
        }
        whole
    }
}

#[cfg(test)]
mod tests {
    use super::{CharWidth, is_narrow};

    /// The advances of Helvetica (its AFM file) from "!" to "~", in 1/1000 em.
    const HELVETICA: [u16; 94] = [
        278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
        556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
        778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
        278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260,
        334, 584,
    ];

    fn helvetica(c: u8) -> f32 {
        f32::from(HELVETICA[usize::from(c - b'!')]) / 1000.
    }

    #[test]
    fn a_word_surely_fits_by_its_characters() {
        // 1 em is 10px and "W" is 9px: 10px for each ASCII character, 20px for each other known one.
        let font = CharWidth::new(10., 9., 0.);
        for (word, width) in [
            ("Mina", 40.),
            ("a/b-c.d", 70.),
            ("Žluť", 60.),          // "l" and "u" are ASCII
            ("Ωμέγα", 100.),
            ("Щука", 80.),
            ("한국", 40.),
            ("合", 20.),
            ("カナ", 40.),
            ("ＡＢ", 40.),
            ("“a”…", 70.),
            ("e\u{301}", 30.),      // a combining mark
            ("a\u{1F600}", 30.),    // two UTF-16 units, one character
            ("\u{1F468}\u{200D}\u{1F469}", 60.),
        ] {
            assert!(font.surely_fits(word, width), "{word} in {width}px");
            assert!(!font.surely_fits(word, width - 0.1), "{word} in less than {width}px");
        }
        // A wide "W" counts for all characters.
        assert!(!CharWidth::new(10., 13., 0.).surely_fits("abc", 38.9));
        assert!(CharWidth::new(10., 13., 0.).surely_fits("abc", 39.));
    }

    #[test]
    fn a_character_without_a_bound_is_always_measured() {
        let font = CharWidth::new(10., 9., 0.);
        // A ligature sign, a no-break space, a tab, an icon of a font, Arabic, Hebrew, Devanagari, Thai, cuneiform.
        for c in ['\u{FDFD}', '\u{A0}', '\u{202F}', '\t', '\u{E001}', '\u{F0000}', 'ب', 'א', 'क', 'ก', '\u{1242B}'] {
            assert!(!font.surely_fits(&format!("a{c}"), 1e6), "{c:?}");
        }
    }

    #[test]
    fn letter_spacing_counts_for_each_character() {
        assert!(CharWidth::new(10., 9., 2.).surely_fits("abc", 36.));
        assert!(!CharWidth::new(10., 9., 2.).surely_fits("abc", 35.9));
        assert!(CharWidth::new(10., 9., -3.).surely_fits("abc", 21.));
        assert!(!CharWidth::new(10., 9., -3.).surely_fits("abc", 20.9));
        // More than the characters are wide: no word is wider than an empty box then.
        assert!(CharWidth::new(10., 9., -12.).surely_fits("abc", 0.));
    }

    /// Against the exact way: a word that surely fits is never wider than its box, as long as its average character is no
    /// wider than 1 em and "W". Random words, sizes, spacings and boxes with the advances of Helvetica.
    #[test]
    fn a_word_that_surely_fits_is_never_wider_than_its_box() {
        let mut seed = 0x532_u64;
        let mut random = |below: usize| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as usize % below
        };
        let (mut fits, mut spared, mut outside) = (0, 0, 0);
        for _ in 0..200_000 {
            // One word in four is of the widest letters only: "@" is wider than 1 em.
            let letters: &[u8] = if random(4) == 0 { b"@WM%m" } else { b"" };
            let word: String = (0..1 + random(24))
                .map(|_| char::from(if letters.is_empty() { b'!' + random(94) as u8 } else { letters[random(5)] }))
                .collect();
            let em = 8. + random(40) as f32 / 2.;
            let spacing = [0., 0., 1.5, -1.][random(4)];
            let measured = |word: &str| word.bytes().map(|c| helvetica(c) * em + spacing).sum::<f32>();
            let width = measured(&word);
            let room = random(400) as f32;
            fits += u32::from(width <= room);
            if !CharWidth::new(em, helvetica(b'W') * em, spacing).surely_fits(&word, room) {
                continue;
            }
            spared += 1;
            let average = width / word.len() as f32 - spacing;
            if average > em {
                outside += 1;
            } else {
                assert!(width <= room + 0.01, "{word:?}, {em}px, spacing {spacing}: {width}px in {room}px");
            }
        }
        println!("{fits} words fit, {spared} of them without a measure, {outside} outside the named limit");
        assert!(spared * 2 > fits, "it says so too rarely to test anything: {spared} of {fits}");
        assert!(outside > 0 && outside * 100 < spared, "the named limit: {outside} of {spared}");
        // The check catches a bound that is too small.
        assert!(CharWidth::new(5., 5., 0.).surely_fits("WWWW", 20.) && 4. * helvetica(b'W') * 10. > 20.);
    }

    #[test]
    fn a_box_is_narrow_when_the_widest_word_sticks_out_by_a_layout_unit() {
        for dpr in [1., 1.25, 1.5, 2., 2.625, 3.] {
            let narrow = |width| is_narrow(width, 24., dpr);
            assert!(narrow(0.) && narrow(0.5) && narrow(24. - 1. / (64. * dpr)), "{dpr}");
            assert!(!narrow(24.) && !narrow(23.999_998) && !narrow(100.), "{dpr}");
            // No word: nothing can stick out.
            assert!(!is_narrow(0., 0., dpr));
        }
    }
}
