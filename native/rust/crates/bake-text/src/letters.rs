//! Letters as a reader sees them (UAX #29, extended grapheme clusters): which characters belong to the one before them,
//! and where one ends.

use crate::letter_marks::LETTER_MARKS;

#[cfg(test)]
thread_local! {
    pub(crate) static RI_CHECKS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn ri(c: u32) -> bool {
    #[cfg(test)]
    RI_CHECKS.set(RI_CHECKS.get() + 1);
    (0x1F1E6..=0x1F1FF).contains(&c)
}

/// Whether `c` belongs to the letter before it: a combining mark, a dependent vowel sign, a joiner, a variation selector,
/// an emoji modifier or tag, or a vowel or final consonant of a Hangul syllable.
pub(crate) fn extends(c: u32) -> bool {
    match c {
        // Latin, and the letters and syllables of Chinese, Japanese and Korean: no mark is among them.
        0..=0x02FF | 0x3400..=0x9FFF | 0xAC00..=0xD7AF => false,
        // Hangul vowels and finals. After a letter that is not Hangul they are letters by the standard, but such a text
        // has no meaning.
        0x1160..=0x11FF | 0xD7B0..=0xD7FF => true,
        _ => {
            let at = LETTER_MARKS.partition_point(|&(_, last)| last < c);
            LETTER_MARKS.get(at).is_some_and(|&(first, _)| first <= c)
        }
    }
}

/// The code point at UTF-16 offset `i` (a lone surrogate as itself).
pub(crate) fn char_at(text: &[u16], i: usize) -> u32 {
    let c = text[i] as u32;
    if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() && (0xDC00..0xE000).contains(&(text[i + 1] as u32)) {
        0x10000 + ((c - 0xD800) << 10) + (text[i + 1] as u32 - 0xDC00)
    } else {
        c
    }
}

/// The code point that ends just before UTF-16 offset `i`.
pub(crate) fn char_before(text: &[u16], i: usize) -> u32 {
    let c = text[i - 1] as u32;
    if (0xDC00..0xE000).contains(&c) && i >= 2 && (0xD800..0xDC00).contains(&(text[i - 2] as u32)) {
        char_at(text, i - 2)
    } else {
        c
    }
}

/// The character that the marks before UTF-16 offset `i` belong to, as a mark itself has no say in `word-break`. Without
/// marks it is the character before `i`.
pub(crate) fn base_before(text: &[u16], mut i: usize) -> u32 {
    loop {
        let c = char_before(text, i);
        i -= if c > 0xFFFF { 2 } else { 1 };
        if i == 0 || !extends(c) {
            return c;
        }
    }
}

/// A grapheme cluster boundary before UTF-16 offset `i` (0 < i < len) as far as line breaking
/// needs one: not inside a surrogate pair, a combining sequence, an emoji ZWJ sequence or a
/// regional indicator pair, nor inside a shaped cluster (a unit with no advance of its own).
pub fn cluster_boundary(text: &[u16], advances: &[f64], i: usize) -> bool {
    boundary(text, advances, i, || !inside_flag(text, i))
}

/// Whether a flag that starts in the run of regional indicators before `i` still misses its second one there.
fn inside_flag(text: &[u16], i: usize) -> bool {
    let mut j = i;
    while j >= 2 && ri(char_before(text, j)) {
        j -= 2;
    }
    (i - j) % 4 != 0
}

/// Each `i` with `start < i < end` where [`cluster_boundary`] holds. It looks back for the start of a run of flags once.
pub(crate) fn cluster_boundaries<'a>(text: &'a [u16], advances: &'a [f64], start: usize, end: usize) -> impl Iterator<Item = usize> + 'a {
    // `start` can be between the halves of a surrogate pair.
    let first = if start > 0 && start < text.len() && char_before(text, start + 1) > 0xFFFF { start - 1 } else { start };
    // At adjacent indicators, allow a break only where the previous pair ends. The second indicator of a flag always
    // occupies two UTF-16 units.
    let mut flag_end = if inside_flag(text, first) { first + 2 } else { 0 };
    (start + 1..end.min(text.len())).filter(move |&i| {
        boundary(text, advances, i, || {
            if i == flag_end {
                return true;
            }
            flag_end = i + 2;
            false
        })
    })
}

/// Whether a letter ends between two characters. `between_flags`: the same between two regional indicators, where it is the
/// whole answer. `between_others`: the same between two others that no rule holds together.
#[inline]
fn letters_apart(prev: u32, cur: u32, between_flags: impl FnOnce() -> bool, between_others: impl FnOnce() -> bool) -> bool {
    if extends(cur) || prev == 0x200D || (prev == 0x0D && cur == 0x0A) {
        return false;
    }
    if ri(prev) && ri(cur) { between_flags() } else { between_others() }
}

/// Where each letter of `text` ends, in bytes: [`cluster_boundary`] without advances, in one pass.
pub fn cluster_ends(text: &str) -> Vec<usize> {
    let mut ends = Vec::with_capacity(text.len() / 2);
    // The regional indicators in a row before the character. Two of them are a flag.
    let (mut prev, mut indicators) = (None, 0);
    for (at, c) in text.char_indices() {
        let c = c as u32;
        if prev.is_some_and(|prev| letters_apart(prev, c, || indicators % 2 == 0, || true)) {
            ends.push(at);
        }
        indicators = if ri(c) { indicators + 1 } else { 0 };
        prev = Some(c);
    }
    if !text.is_empty() {
        ends.push(text.len());
    }
    ends
}

fn boundary(text: &[u16], advances: &[f64], i: usize, between_flags: impl FnOnce() -> bool) -> bool {
    if i == 0 || i >= text.len() {
        return false;
    }
    let unit = text[i] as u32;
    if (0xDC00..0xE000).contains(&unit) {
        return false;
    }
    let (prev, cur) = (char_before(text, i), char_at(text, i));
    // A shaped cluster's later units carry no advance (a ligature, a conjunct); a zero-width
    // space is a boundary of its own.
    letters_apart(prev, cur, between_flags, || advances.get(i).is_none_or(|&a| a != 0.0) || cur == 0x200B || prev == 0x200B)
}

#[test]
fn forward_scan_matches_random_access_at_every_utf16_offset() {
    for sample in [
        "🇰🇷🇯🇵🇦",
        "🇦🇧🇨x🇩🇪🇫🇬",
        "😀🇦🇧\u{301}🇨🇩",
        "a\r\nb👩‍🚀🇦🇧🇨",
        "fi\u{200B}🇰🇷🇰🇷",
    ] {
        let text: Vec<_> = sample.encode_utf16().collect();
        for advances in [vec![], vec![0.0; text.len()], vec![1.0; text.len()]] {
            for start in 0..=text.len() {
                for end in start..=text.len() {
                    let expected: Vec<_> = (start + 1..end).filter(|&i| cluster_boundary(&text, &advances, i)).collect();
                    let found: Vec<_> = cluster_boundaries(&text, &advances, start, end).collect();
                    assert_eq!(found, expected, "{sample:?} {start}..{end}");
                }
            }
        }
    }
}

#[test]
fn a_flag_is_a_letter_also_where_its_first_half_has_no_advance() {
    for sample in ["🇰🇷🇯🇵🇩🇪", "🇦🇩🇪🇩🇪", "x🇰🇷🇯🇵y🇩🇪🇫🇷🇪"] {
        let text: Vec<_> = sample.encode_utf16().collect();
        // The font has put the whole flag on its second half.
        let mut advances = vec![0.0; text.len()];
        let mut indicators = 0;
        for i in (0..text.len()).filter(|&i| !(0xDC00..0xE000).contains(&text[i])) {
            indicators = if ri(char_at(&text, i)) { indicators + 1 } else { 0 };
            advances[i] = if indicators % 2 == 1 { 0.0 } else { 22.0 };
        }
        // A letter ends before the first flag of a run only when that flag has an advance there.
        let flag_after_other = |i: usize| ri(char_at(&text, i)) && !ri(char_before(&text, i));
        let offset = |byte: usize| sample[..byte].encode_utf16().count();
        let expected: Vec<_> = cluster_ends(sample).into_iter().map(offset).filter(|&i| i < text.len() && !flag_after_other(i)).collect();
        let found: Vec<_> = (0..=text.len()).filter(|&i| cluster_boundary(&text, &advances, i)).collect();
        assert_eq!(found, expected, "{sample:?}");
        let found: Vec<_> = cluster_boundaries(&text, &advances, 0, text.len()).collect();
        assert_eq!(found, expected, "{sample:?}, in one pass");
    }
}

#[test]
fn the_ends_of_all_letters_are_the_boundaries_at_every_offset() {
    for sample in [
        "", "a", "안녕하세요 세계", "각\u{1100}\u{1161}\u{11A8}", "السَّلام", "e\u{301}x\u{301}", "a\r\nb\n\rc\r", "\r\n", "🇰🇷🇯🇵🇦", "🇦x🇧🇨🇩",
        "🇦\u{301}🇧🇨", "\u{200D}🇦🇧\u{200D}🇨🇩", "👩‍🚀👍🏽a\u{200B}b\u{FE0F}", "\u{301}a", "क्षि",
    ] {
        let text: Vec<_> = sample.encode_utf16().collect();
        let offset = |byte: usize| sample[..byte].encode_utf16().count();
        let expected: Vec<_> = (1..=text.len()).filter(|&i| i == text.len() || cluster_boundary(&text, &[], i)).collect();
        assert_eq!(cluster_ends(sample).into_iter().map(offset).collect::<Vec<_>>(), expected, "{sample:?}");
    }
}

/// How often a layout of 500, 1,000 and 2,000 flags asks whether a character is a regional indicator.
#[cfg(test)]
fn indicator_checks(style: crate::BlockStyle, lay_out: impl Fn(&crate::TextLayout)) -> [usize; 3] {
    [500, 1000, 2000].map(|flags| {
        let runs = vec![crate::TextRun::new("🇰🇷".repeat(flags), Default::default())];
        let layout = crate::TextLayout::new(std::sync::Arc::new(crate::FixedBackend), runs, style.clone());
        RI_CHECKS.set(0);
        lay_out(&layout);
        RI_CHECKS.get()
    })
}

#[test]
fn cutting_a_long_run_of_flags_is_linear_work() {
    use crate::{BlockStyle, OverflowWrap, WhiteSpace};
    let wrap = BlockStyle { overflow_wrap: OverflowWrap::Anywhere, ..Default::default() };
    let nowrap = BlockStyle { white_space: WhiteSpace::Nowrap, ..Default::default() };
    let found = [
        ("wrapped in a narrow box", indicator_checks(wrap, |t| drop(t.lines(Some(1.0))))),
        ("ellipsis", indicator_checks(nowrap, |t| assert!(t.truncate(200.0, None, 10.0).is_some()))),
    ];
    println!("Regional indicator checks: {found:?}");
    for (name, [a, b, c]) in found {
        assert!(b <= 2 * a + 8 && c <= 2 * b + 8, "{name}: {a}, {b}, {c}");
    }
}

/// Where the word `start..end` is cut for a line that no soft break ends.
#[cfg(test)]
fn cut_word(layout: &crate::TextLayout, start: usize, end: usize, may: impl Fn(usize) -> bool, mut fits: impl FnMut(usize) -> bool) -> usize {
    use crate::line_search::{Floor, LineSearch};
    let (text, cuts) = (layout.utf16(), || layout.word_cuts(&may));
    let floor = || Floor::new(text.len(), |_| (0.0, 0.0));
    LineSearch::new(text, f64::INFINITY, &floor).line(start, &[end], Some(&cuts), |end, cut| cut && fits(end))
}

#[test]
fn a_word_is_cut_where_random_access_finds_the_boundary() {
    for sample in ["🇰🇷🇯🇵🇦🇧", "🇦🇧🇨 x🇩🇪 🇫🇬", "a\u{301}bc👩‍🚀🇦🇧🇨d"] {
        // `every`: a line may not end at each offset (`nowrap`).
        for every in 1..4 {
            let may = |i: usize| i % every == 0;
            let runs = vec![crate::TextRun::new(sample, Default::default())];
            let layout = crate::TextLayout::new(std::sync::Arc::new(crate::FixedBackend), runs, Default::default());
            let text = layout.utf16();
            // Every piece, also one that starts inside a flag.
            for (start, widest) in (0..text.len()).flat_map(|s| (0..=text.len()).map(move |w| (s, w))) {
                for end in start + 1..=text.len() {
                    let cuts: Vec<_> =
                        (start + 1..end).filter(|&i| !crate::hangs(text[i]) && may(i) && cluster_boundary(text, &[], i)).collect();
                    // The platform is asked about the middle one of the allowed cuts that are left, and about no other.
                    let (mut left, mut questions) = (&cuts[..], vec![]);
                    while !left.is_empty() {
                        let mid = left.len() / 2;
                        questions.push(left[mid]);
                        left = if left[mid] <= widest { &left[mid + 1..] } else { &left[..mid] };
                    }
                    let expected = cuts.iter().rfind(|&&i| i <= widest).or(cuts.first()).copied().unwrap_or(end);
                    let mut asked = vec![];
                    let found = cut_word(&layout, start, end, may, |i| {
                        asked.push(i);
                        i <= widest
                    });
                    assert_eq!((found, asked), (expected, questions), "{sample:?} {start}..{end}, every {every}, up to {widest}");
                }
            }
        }
    }
}

#[test]
fn many_cuts_of_a_long_text_look_at_each_letter_once() {
    for sample in ["a", "🇰🇷", "word "] {
        for letters in [500, 1000, 2000] {
            let runs = vec![crate::TextRun::new(sample.repeat(letters), Default::default())];
            let layout = crate::TextLayout::new(std::sync::Arc::new(crate::FixedBackend), runs, Default::default());
            let (length, looks, mut start, mut cuts) = (layout.utf16().len(), std::cell::Cell::new(0), 0, 0);
            while start < length {
                let may = |_| {
                    looks.set(looks.get() + 1);
                    true
                };
                start = cut_word(&layout, start, length, may, |i| i <= start + 8);
                cuts += 1;
            }
            // One more look at each cut, in a debug build.
            assert!(looks.get() <= length + cuts, "{sample:?} x {letters}: {} looks, {length} units, {cuts} cuts", looks.get());
        }
    }
}
