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
    boundary(text, advances, i, || {
        let mut n = 0;
        let mut j = i;
        while j >= 2 && ri(char_before(text, j)) {
            n += 1;
            j -= 2;
        }
        n % 2 == 0
    })
}

/// At adjacent indicators, allow a break only where the previous pair ends.
pub(crate) fn cluster_boundaries(text: &[u16], advances: &[f64]) -> impl Iterator<Item = usize> {
    let mut flag_end = 0;
    (1..text.len()).filter(move |&i| {
        boundary(text, advances, i, || {
            if i == flag_end {
                return true;
            }
            // The second regional indicator always occupies two UTF-16 units.
            flag_end = i + 2;
            false
        })
    })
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
    if extends(cur) || prev == 0x200D || (prev == 0x0D && cur == 0x0A) {
        return false;
    }
    if ri(prev) && ri(cur) {
        return between_flags();
    }
    // A shaped cluster's later units carry no advance (a ligature, a conjunct); a zero-width
    // space is a boundary of its own.
    advances.get(i).is_none_or(|&a| a != 0.0) || cur == 0x200B || prev == 0x200B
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
            let expected: Vec<_> = (1..text.len()).filter(|&i| cluster_boundary(&text, &advances, i)).collect();
            assert_eq!(cluster_boundaries(&text, &advances).collect::<Vec<_>>(), expected, "{sample:?}");
        }
    }
}
