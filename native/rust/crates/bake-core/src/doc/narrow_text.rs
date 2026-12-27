//! Text in a box that is narrower than one of its words (#532).
//!
//! CSS breaks such a text at its break opportunities only, and the word that does not fit sticks out of the
//! box. The line breakers of the hosts cut it instead, and take a width of 0 for no width at all. So the core
//! breaks these lines itself and sends the hosts finished pieces, as it does for a text with inline boxes.
//! Every other text stays with its host.
//!
//! Whether a word fits is mostly known without a measure: by the size of its font (`CharWidth`), or for a number by the
//! widths of its characters (`number_widths`). Only the words left over are measured.
use super::fixed_text::has_fixed_size;
use super::font_cache::Font;
use super::letter_spacing::counted;
use super::measurement::Measurement;
use super::number_widths::is_number;
use super::text::laid_out_text;
use super::text_measure::{measurer, node_font_families};
use super::*;
use bake_services::TextMeasureCache;
use bake_text::{WordBreak, unbroken_pieces};
use std::cell::RefCell;

/// How many words of one text get a place among the measured texts of the page (2,048, the oldest goes first). So a very
/// long text does not push out all the others. Each pass asks for its other words again.
const KEPT_WORDS: usize = 256;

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
pub(super) fn fits(n: &Node, width: f32) {
    // `min` with a width that nobody knows is the other one.
    n.narrow_below.set(n.narrow_below.get().min(width));
}

/// Whether `family` is a generic family, or the one of a page that names none (`ComputedStyle::default`).
fn is_system_font(family: &str) -> bool {
    family == "Times" || bake_css::is_generic_family(family)
}

/// The most that a host can answer for a word whose letters add up to `sum`. It rounds up to a layout unit, and so does the
/// core after it added `spacing`. Both add letter by letter in `f32`, so the noise grows with the letters. Too much here only
/// asks for one word more; too little would cut one.
fn largest_answer(sum: f64, letters: f64, spacing: f32, unit: f64) -> f64 {
    let rounded = if spacing == 0. { unit } else { 2. * unit };
    sum + rounded + (letters + 4.) * f64::from(f32::EPSILON) * (sum.abs() + 2. * letters * f64::from(spacing.abs()))
}

/// How much wider a letter can be than an advance measured at `size` says. Android (Skia) cuts a font size to 1/64 device px,
/// which is `unit`, but measures a whole word at 64 times its size, where next to nothing is cut. So this is the most that
/// the cut can take. `None`: it can take all.
fn growth(size: f64, unit: f64) -> Option<f64> {
    (size > unit).then(|| size / (size - unit))
}

/// The most that `letters` characters of a number can be wide in a word, of the advances they have in other texts, which add
/// up to `sum`. Android also cuts each advance and each kerning to 1/256 device px, a quarter of `unit`.
fn uncut(sum: f64, letters: f64, unit: f64, growth: f64) -> f64 {
    (sum + letters * 2. * unit / 4.) * growth
}

/// The pieces of `text` that no line breaks, as wide as they have to fit: a U+3000 hangs at the end of a line.
fn words(text: &str, word_break: u8) -> impl Iterator<Item = &str> {
    let hangs = |c: char| u16::try_from(u32::from(c)).is_ok_and(bake_text::hangs);
    let pieces = unbroken_pieces(text, WordBreak::from_code(word_break));
    pieces.map(move |word| word.trim_end_matches(hangs)).filter(|word| !word.is_empty())
}

/// Gives `found` each word of `text` that could be wider than `width`, how wide it can be, and whether a table knows its
/// characters. Asks nothing and allocates nothing.
unsafe fn doubtful<'a>(
    n: &Node, text: &'a str, width: f32, fonts: &RefCell<FontCache>, dpr: f32, mut found: impl FnMut(&'a str, f64, bool),
) {
    let i = &n.computed.inherited;
    let (room, unit, spacing) = (f64::from(width), bake_text::layout_unit(dpr.into()), counted(i.letter_spacing));
    let fonts = fonts.borrow();
    let (w, tables) = fonts.letters(Font::of(n, dpr));
    let growth = growth(i.font_size.into(), unit);
    let grown = |width: f32, growth: f64| (f64::from(width) * growth) as f32;
    let by_w = w.zip(growth).map(|(w, growth)| CharWidth::new(grown(i.font_size, growth), grown(w, growth), spacing));
    // The digits of an app's own font can be wider than 1 em and "W". An auto height leaves that out, see `CharWidth`.
    let own_font = has_fixed_size(n) && node_font_families(n).first().is_some_and(|name| !is_system_font(name));
    for word in words(text, i.word_break) {
        let any_digit = own_font && word.bytes().any(|byte| byte.is_ascii_digit());
        let letters = word.chars().count() as f64;
        let by_w = by_w.filter(|_| !any_digit).map_or(f64::INFINITY, |by_w| by_w.bound(word));
        let by_w = largest_answer(by_w, letters, spacing, unit);
        if by_w <= room {
            continue;
        }
        let by_table = if tables.is_empty() || !is_number(word) {
            None
        } else {
            let numeric = crate::text_extras::inherited_font_variant_numeric(n);
            let table = tables.iter().find(|table| table.numeric == numeric);
            table.and_then(|table| table.bound(word)).zip(growth).map(|(sum, growth)| {
                let sum = uncut(sum, letters, unit, growth) + letters * f64::from(spacing);
                largest_answer(sum, letters, spacing, unit)
            })
        };
        let bound = by_table.map_or(by_w, |by_table| by_table.min(by_w));
        if bound > room {
            found(word, bound, by_table.is_some());
        }
    }
}

/// Whether the core has to know the widest word of `n`.
fn asks_for_words(n: &Node) -> bool {
    keeps_words_whole(n) && n.shared_line_limit != Some(0) && n.text.as_deref().is_some_and(|text| !text.is_empty())
}

/// Whether no word of the text that `n` has now can be wider than its box, `width` wide. Asks nothing. "No" says only that
/// the text has to be measured.
pub(super) unsafe fn surely_fits(n: &Node, width: f32, fonts: &RefCell<FontCache>, dpr: f32) -> bool {
    if !asks_for_words(n) {
        return true;
    }
    let mut whole = true;
    doubtful(n, &laid_out_text(n), width, fonts, dpr, |_, _, _| whole = false);
    if whole {
        fits(n, width);
    }
    whole
}

/// The same, and asks the host for the characters of a number that are new: once for each font.
pub(super) unsafe fn learns_that_it_fits<H: NativeHostConfig>(n: &Node, width: f32, metrics: &mut Measurement<'_, H>) -> bool {
    if !asks_for_words(n) {
        return true;
    }
    let text = laid_out_text(n);
    let (mut whole, mut new_numbers) = (true, Vec::new());
    doubtful(n, &text, width, metrics.fonts, metrics.dpr, |word, _, known| {
        whole = false;
        if !known && is_number(word) {
            new_numbers.push(word);
        }
    });
    if whole {
        fits(n, width);
        return true;
    }
    let mut learned = false;
    for word in new_numbers {
        learned |= metrics.learn_number(n, word);
    }
    learned && surely_fits(n, width, metrics.fonts, metrics.dpr)
}

/// The font of `n` changed, and nobody measured its words yet. The next layout does, or the next commit without one.
pub(super) fn forget_width(n: &Node) {
    n.narrow_below.set(f32::NAN);
}

/// A layout measures a text in a box of fixed width and height. The next text there is written without one, so what tells
/// that it fits is asked for now: "W", once for each font. A number gets its table with a later text.
pub(super) unsafe fn prepare<H: NativeHostConfig>(
    n: &Node, text: &str, metrics: &mut Measurement<'_, H>, styled: Option<StyledMeasureFn>,
) {
    if has_fixed_size(n) && keeps_words_whole(n) {
        metrics.widest_letter(n, styled);
        if text.bytes().any(|byte| byte.is_ascii_digit()) {
            metrics.fonts.borrow_mut().note_number(Font::of(n, metrics.dpr));
        }
    }
}

/// Whether a word of `text` does not fit in `width`, for a text that does not fit on one line there. Most texts have no
/// word that could be too wide: they cost no measure and no allocation. Any other word counts, however many there are, so the
/// answer is exact. What the core keeps of a font or of older texts saves questions and never changes the answer.
pub(super) unsafe fn settle<H: NativeHostConfig>(
    n: &Node, text: &str, width: f32, metrics: &mut Measurement<'_, H>, styled: Option<StyledMeasureFn>,
    measure: &impl Fn(&mut Measurement<'_, H>, &str, f32, u8) -> (f32, f32),
) -> bool {
    let (i, dpr) = (&n.computed.inherited, metrics.dpr);
    // "W" is asked only when a word fits at 1 em, and once for each font.
    let by_em = CharWidth::new(i.font_size, 0., counted(i.letter_spacing));
    let room = width - 1. / (64. * dpr);
    let any = words(text, i.word_break).any(|word| by_em.surely_fits(word, room));
    if any {
        metrics.widest_letter(n, styled);
    }
    // Most texts here have one such word, which needs no list.
    let (mut first, mut more) = (None, Vec::new());
    // Without a word that fits at 1 em, "W" is known only if another text asked for it. Then nothing is left out by it.
    doubtful(n, text, width, metrics.fonts, dpr, |word, bound, _| {
        let found = (if any { bound } else { f64::INFINITY }, word);
        if first.is_none() {
            first = Some(found);
        } else if first != Some(found) {
            more.push(found);
        }
    });
    let ask = |metrics: &mut Measurement<'_, H>, word: &str| measure(metrics, word, f32::INFINITY, 1).0;
    let widest = match first {
        None => {
            fits(n, width);
            return false;
        }
        Some((_, word)) if more.is_empty() => ask(metrics, word),
        Some(found) => {
            more.push(found);
            widest_word(more, metrics, ask)
        }
    };
    n.narrow_below.set(widest);
    is_narrow(width, widest, dpr)
}

/// The width of the widest of `words`, each with the most it can be. A word is asked for alone and once, the one that can be
/// widest first, until none is left that can be wider than an answer.
fn widest_word<H>(
    mut words: Vec<(f64, &str)>, metrics: &mut Measurement<'_, H>,
    ask: impl Fn(&mut Measurement<'_, H>, &str) -> f32,
) -> f32 {
    words.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then_with(|| a.1.cmp(b.1)));
    words.dedup();
    let mut widest = 0_f32;
    let mut of_the_page = None;
    for (at, (bound, word)) in words.into_iter().enumerate() {
        if bound <= f64::from(widest) {
            break;
        }
        if at == KEPT_WORDS {
            of_the_page = Some(std::mem::replace(metrics.cache, TextMeasureCache::new(0)));
        }
        widest = widest.max(ask(metrics, word));
    }
    if let Some(cache) = of_the_page {
        *metrics.cache = cache;
    }
    widest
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
    fn surely_fits(self, word: &str, room: f32) -> bool {
        self.bound(word) <= f64::from(room)
    }

    /// The most that `word` can be wide, before anyone rounds. Infinite: only a measure tells.
    ///
    /// Known limit, in every box: the average character of a word is taken to be no wider than 1 em and "W", twice that
    /// outside of ASCII. A word that breaks this, such as "mmmm" in a font with an "m" of 2 em, can stay with its host,
    /// which cuts it. Only the digits of an app's own font are measured, and only in a box of fixed width and height.
    /// Other scripts, ligature signs such as U+FDFD and the icons of a font have no such bound.
    fn bound(self, word: &str) -> f64 {
        let (widest, spacing) = (f64::from(self.widest), f64::from(self.spacing));
        let mut width = 0.;
        for c in word.chars() {
            let bound = match c {
                '!'..='~' => widest,
                // Latin, Greek, Cyrillic and their marks; dashes, quotes and "…"; joined emoji.
                '\u{A1}'..='\u{52F}' | '\u{2010}'..='\u{2027}' | '\u{200D}' | '\u{FE0F}' | '\u{1F000}'..='\u{1FAFF}'
                // Kana, ideographs, Hangul and full-width forms.
                | '\u{3001}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{AC00}'..='\u{D7A3}'
                | '\u{F900}'..='\u{FAFF}' | '\u{FF01}'..='\u{FF60}' => 2. * widest,
                _ => return f64::INFINITY,
            };
            width += bound + spacing;
        }
        width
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
                if width > 0. && n.narrow_below.get().is_nan() {
                    let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
                    measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(node, MeasureWidth::Definite(width));
                    // A text whose words nobody asked for fits. `max` with a width that nobody knows is the other one.
                    n.narrow_below.set(n.narrow_below.get().max(0.));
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
}

#[cfg(test)]
mod widest_word_tests;

#[cfg(test)]
pub(super) mod tests {
    use super::{CharWidth, growth, is_narrow, largest_answer, uncut};

    /// The advances of Helvetica (its AFM file) from "!" to "~", in 1/1000 em.
    const HELVETICA: [u16; 94] = [
        278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
        556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722,
        778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556,
        278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260,
        334, 584,
    ];

    pub(in crate::doc) fn helvetica(c: u8) -> f32 {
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

    /// Android's rounding, with letters of random widths and kerning: the real width is never more than the bound.
    #[test]
    fn a_number_is_never_wider_than_its_cut_advances_allow() {
        let mut seed = 0x1498_u64;
        let mut random = || {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as f64 / f64::from(1_u32 << 31)
        };
        let cut = |value: f64, steps: f64| (value * steps).floor() / steps;
        let (mut only_letters, mut only_size) = (0, 0);
        for _ in 0..100_000 {
            let (size, letters) = (6. + 60. * random(), 1 + (random() * 30.) as usize);
            let (mut real, mut sum) = (0., 0.);
            for _ in 0..letters {
                let (advance, kerning) = (0.2 + 0.8 * random(), 0.1 * (random() - 0.5));
                real += (advance + kerning) * size;
                sum += cut(advance * cut(size, 64.), 256.) + cut(kerning * cut(size, 64.), 256.);
            }
            let letters = letters as f64;
            let grows = growth(size, 1. / 64.).unwrap();
            assert!(real <= uncut(sum, letters, 1. / 64., grows), "{letters} letters at {size}px: {real}px, cut {sum}px");
            // The check sees a bound that leaves out one of the two.
            only_letters += u32::from(real > sum + letters * 2. / 256.);
            only_size += u32::from(real > sum * grows);
        }
        assert!(only_letters > 1000 && only_size > 1000, "{only_letters}, {only_size}");
        assert_eq!((growth(1. / 64., 1. / 64.), growth(0., 1. / 64.)), (None, None));
    }

    /// A host that adds up hundreds of letters in `f32`, one after the other, and rounds up to a layout unit.
    #[test]
    fn the_noise_of_a_long_sum_is_in_the_largest_answer() {
        let (advance, unit) = (8.37_f32, 1. / 96.);
        for letters in [10_u16, 100, 465, 5000] {
            let answer = (f64::from((0..letters).fold(0_f32, |sum, _| sum + advance)) / unit).ceil() * unit;
            let sum = f64::from(advance) * f64::from(letters);
            assert!(answer <= largest_answer(sum, letters.into(), 0., unit), "{letters} letters: {answer}px of {sum}px");
            // The check sees an allowance that does not grow with the letters.
            if letters == 465 {
                assert!(answer > sum + unit + 4. * f64::from(f32::EPSILON) * sum);
            }
        }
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
