//! Where a line may break: the pairs of characters of UAX #14 as Chromium uses them, for each `word-break`. The one rule for the
//! lines of this crate, for min-content, for a word that is wider than its box, and for the hosts that need the places as
//! zero-width spaces. `tests/breaks.rs` holds it to a table measured in Chromium. The rules of CSS for spaces come after this
//! one (`soft_wrap_opportunities`).

use crate::layout::extends;
use crate::style::WordBreak;

#[derive(Clone, Copy, PartialEq)]
enum Class {
    /// White space that is no " ". A line breaks after it.
    Space,
    /// Letters and digits of a script with spaces, and every character not named here.
    Letter,
    /// Ideographs, kana, Hangul and emoji: a line may break on both sides.
    Wide,
    Open,
    Close,
    /// ")" and "]": a letter after it stays with it.
    CloseRound,
    Exclamation,
    /// , . : ;
    Infix,
    Slash,
    /// Marks that do not start a line, such as "々".
    NonStarter,
    Leader,
    EmDash,
    Hyphen,
    Quote,
    OpenQuote,
    CloseQuote,
    /// "%" and other signs after a number.
    Postfix,
    /// "₩" and other signs before a number.
    Prefix,
    /// A no-break character. A line may break after a hyphen before it.
    Glue,
    Joiner,
}

fn class(c: u32) -> Class {
    if part(c).is_some() {
        return Class::Wide;
    }
    if is_space(c) {
        return Class::Space;
    }
    let Some(c) = char::from_u32(c) else { return Class::Letter };
    match c {
        '(' | '[' | '{' | '「' | '『' | '【' | '〈' | '《' | '（' | '〔' | '〖' | '［' | '｛' => Class::Open,
        '}' | '」' | '』' | '】' | '〉' | '》' | '）' | '〕' | '〗' | '］' | '｝' => Class::Close,
        '、' | '。' | '，' | '．' => Class::Close,
        ')' | ']' => Class::CloseRound,
        '!' | '?' | '！' | '？' => Class::Exclamation,
        ',' | '.' | ':' | ';' => Class::Infix,
        '/' => Class::Slash,
        '・' | '々' | '：' | '；' | '〜' | 'ヽ' | 'ゝ' => Class::NonStarter,
        '…' | '‥' => Class::Leader,
        '—' => Class::EmDash,
        '-' | '\u{2010}' | '–' => Class::Hyphen,
        '"' | '\'' => Class::Quote,
        '“' | '‘' | '«' => Class::OpenQuote,
        '”' | '’' | '»' => Class::CloseQuote,
        '%' | '％' | '℃' | '°' | '¢' | '‰' => Class::Postfix,
        '₩' | '$' | '+' | '−' | '±' | '＄' | '￦' | '¥' | '€' | '£' | '₫' => Class::Prefix,
        '\u{A0}' | '\u{2007}' | '\u{202F}' | '\u{2011}' => Class::Glue,
        '\u{2060}' | '\u{FEFF}' | '\u{200D}' => Class::Joiner,
        c if is_wide(c as u32) => Class::Wide,
        _ => Class::Letter,
    }
}

/// The parts that a Hangul syllable can be written in, as in the file names of macOS.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    Lead,
    Vowel,
    Tail,
    /// A whole syllable without a trailing consonant, and one with it.
    Open,
    Closed,
}

fn part(c: u32) -> Option<Part> {
    Some(match c {
        0x1100..=0x115F | 0xA960..=0xA97C => Part::Lead,
        0x1160..=0x11A7 | 0xD7B0..=0xD7C6 => Part::Vowel,
        0x11A8..=0x11FF | 0xD7CB..=0xD7FB => Part::Tail,
        0xAC00..=0xD7A3 if (c - 0xAC00) % 28 == 0 => Part::Open,
        0xAC00..=0xD7A3 => Part::Closed,
        _ => return None,
    })
}

/// Whether both belong to one syllable (LB26).
fn one_syllable(prev: u32, next: u32) -> bool {
    let (Some(prev), Some(next)) = (part(prev), part(next)) else { return false };
    match next {
        Part::Vowel => matches!(prev, Part::Lead | Part::Vowel | Part::Open),
        Part::Tail => prev != Part::Lead,
        _ => prev == Part::Lead,
    }
}

/// Whether `c` belongs to the character before it, whatever that is.
fn is_mark(c: u32) -> bool {
    c >= 0x300 && extends(c) && part(c).is_none()
}

/// Ideographs, kana, Hangul, full-width forms and emoji.
pub fn is_wide(c: u32) -> bool {
    matches!(c,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF |
        0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 |
        0xFFE0..=0xFFE6 | 0x1F000..=0x1FAFF | 0x20000..=0x3FFFD)
}

/// The white space of a document. The rules of CSS for it say where a line breaks.
fn is_document_space(c: u32) -> bool {
    matches!(c, 0x20 | 0x09 | 0x0A | 0x0D)
}

fn is_space(c: u32) -> bool {
    matches!(c, 0x85 | 0x1680 | 0x2000..=0x2006 | 0x2008..=0x200A | 0x2028 | 0x2029 | 0x205F | 0x3000)
}

/// (UTF-16 offset, scalar) for each character.
pub(crate) fn scalars(text: &[u16]) -> Vec<(usize, u32)> {
    let mut out = Vec::with_capacity(text.len());
    let mut i = 0;
    for r in char::decode_utf16(text.iter().copied()) {
        let c = r.map_or(0xFFFD, |c| c as u32);
        out.push((i, c));
        i += if c > 0xFFFF { 2 } else { 1 };
    }
    out
}

/// The UTF-16 offsets where a line may start. Next to a space it has none.
pub(crate) fn line_breaks(text: &[u16], word_break: WordBreak) -> Vec<usize> {
    let chars = scalars(text);
    let mut indicators = Indicators::default();
    let at = |&i: &usize| {
        let after = || chars.get(i + 1).map(|&(_, c)| c);
        let back = chars[..i].iter().rev().map(|&(_, c)| c);
        breaks_before(back, indicators.before(chars[i].1), chars[i].1, after, word_break)
    };
    (0..chars.len()).filter(at).map(|i| chars[i].0).collect()
}

/// The UTF-16 offsets between two letters, where `keep-all` allows no break.
pub(crate) fn inside_words(text: &[u16]) -> Vec<usize> {
    let chars = scalars(text);
    let inside = |&i: &usize| is_inside_a_word(chars[..i].iter().rev().map(|&(_, c)| c), chars[i].1);
    (1..chars.len()).filter(inside).map(|i| chars[i].0).collect()
}

fn is_indicator(c: u32) -> bool {
    (0x1F1E6..=0x1F1FF).contains(&c)
}

/// Counts the regional indicators directly before a character, forwards: a long run of flags is read once.
#[derive(Default)]
struct Indicators(usize);

impl Indicators {
    /// Those before `next`. Takes each character of a text, in order.
    fn before(&mut self, next: u32) -> usize {
        let count = self.0;
        self.0 = if is_indicator(next) { count + 1 } else { 0 };
        count
    }
}

/// `indicators`: those directly before `next`.
fn breaks_at(text: &str, at: usize, indicators: usize, next: char, word_break: WordBreak) -> bool {
    let after = || text[at + next.len_utf8()..].chars().next().map(u32::from);
    let back = text[..at].chars().rev().map(u32::from);
    #[cfg(test)]
    let back = back.inspect(|_| tests::STEPS.set(tests::STEPS.get() + 1));
    breaks_before(back, indicators, next.into(), after, word_break)
}

/// The offsets in bytes where a line may start. Next to a space it has none.
pub fn line_starts(text: &str, word_break: WordBreak) -> impl Iterator<Item = usize> {
    let mut indicators = Indicators::default();
    let starts = move |&(at, next): &(usize, char)| breaks_at(text, at, indicators.before(next.into()), next, word_break);
    text.char_indices().filter(starts).map(|(at, _)| at)
}

/// The pieces of `text` that no line breaks, without the document spaces between them. Any other space stays with the
/// character before it, as in the min-content width of Chromium. Allocates nothing.
pub fn unbroken_pieces(text: &str, word_break: WordBreak) -> impl Iterator<Item = &str> {
    let mut indicators = Indicators::default();
    let mut chars = text.char_indices();
    let mut start = None;
    std::iter::from_fn(move || {
        for (at, c) in chars.by_ref() {
            let between = is_document_space(c.into()) || c == '\u{200B}';
            let ends = breaks_at(text, at, indicators.before(c.into()), c, word_break) || between;
            let piece = if ends { start.take() } else { None };
            if !between {
                start = start.or(Some(at));
            }
            if let Some(from) = piece {
                return Some(&text[from..at]);
            }
        }
        start.take().map(|from| &text[from..])
    })
}

/// The last character of `back` that is no mark, and the one before it. `back` has the nearest character first.
fn base(mut back: impl Iterator<Item = u32>) -> Option<(u32, Option<u32>)> {
    let (mut prev, mut before) = (back.next()?, back.next());
    while is_mark(prev) && let Some(c) = before {
        (prev, before) = (c, back.next());
    }
    Some((prev, before))
}

/// A letter or digit of any script.
pub(crate) fn is_letter(c: u32) -> bool {
    char::from_u32(c).is_some_and(char::is_alphanumeric) && !extends(c)
}

/// Whether `next` and the character before it are letters or digits of any script.
fn is_inside_a_word(back: impl Iterator<Item = u32> + Clone, next: u32) -> bool {
    let letter = |c: u32| part(c).is_some() || is_letter(c);
    // "1️⃣" is an emoji.
    let keycap = || back.clone().take(2).eq([0x20E3, 0xFE0F]);
    letter(next) && base(back.clone()).is_some_and(|(prev, _)| letter(prev)) && !keycap()
}

/// Whether a line may start with `next`. `back`: the characters before it, the nearest first, and `indicators`: how many of
/// them are regional indicators before the first other one. `after`: the one after it.
fn breaks_before(
    back: impl Iterator<Item = u32> + Clone, indicators: usize, next: u32, after: impl FnOnce() -> Option<u32>,
    word_break: WordBreak,
) -> bool {
    use Class::Joiner;
    let Some(last) = back.clone().next() else { return false };
    if is_document_space(next) || is_document_space(last) {
        return false;
    }
    // Most pairs of a text: two letters of a word, or two syllables. The rules below say the same.
    let letter = |c: u32| u8::try_from(c).is_ok_and(|c| c.is_ascii_alphanumeric());
    if letter(last) && letter(next) {
        return word_break == WordBreak::BreakAll;
    }
    let syllable = |c: u32| (0xAC00..=0xD7A3).contains(&c);
    if syllable(last) && syllable(next) {
        return word_break != WordBreak::KeepAll;
    }
    if last == 0x200B {
        return true;
    }
    let held = next == 0x200B || is_space(next) || one_syllable(last, next) || is_mark(next);
    if held || last >= 0x80 && class(last) == Joiner {
        return false;
    }
    if indicators > 0 && is_indicator(next) {
        // Two of them are a flag.
        return indicators % 2 == 0;
    }
    let Some((prev, before)) = base(back.clone()) else { return false };
    let (class_before, class_after) = (class(prev), class(next));
    let after = if class_after == Class::OpenQuote { after() } else { None };
    let normal = if last < 0x80 && next < 0x80 {
        breaks_in_ascii(before, prev as u8, next as u8)
    } else {
        breaks_between((before, prev, class_before), (next, class_after, after))
    };
    match word_break {
        WordBreak::Normal => normal,
        WordBreak::KeepAll => normal && !is_inside_a_word(back, next),
        WordBreak::BreakAll => normal || breaks_letters((before, prev, class_before), (next, class_after, after)),
    }
}

/// Whether a line may break between two characters. Each one comes with its class and with its other neighbour.
fn breaks_between(
    (before, prev, class_before): (Option<u32>, u32, Class), (next, class_after, after): (u32, Class, Option<u32>),
) -> bool {
    use Class::*;
    // Quotes look at the width of both sides. "₩" counts as wide.
    let east_asian = |c: Option<u32>| c.is_some_and(|c| is_wide(c) || c == '₩' as u32);
    match (class_before, class_after) {
        (_, Joiner) | (Glue, _) => false,
        (prev, Glue) => prev == Hyphen,
        (Open, _)
        | (_, Close | CloseRound | Exclamation | Infix | Slash | NonStarter | Leader | Hyphen)
        | (_, CloseQuote | Quote)
        | (OpenQuote | Quote, _) => false,
        (EmDash, next) => !matches!(next, EmDash | OpenQuote),
        (prev, EmDash) => prev != CloseQuote,
        (_, OpenQuote) => east_asian(Some(prev)) && east_asian(after),
        (Space, _) => true,
        (CloseQuote, _) => east_asian(before) && east_asian(Some(next)),
        (Letter, class) => class == Wide || class == Open && is_wide(next),
        // "-1" and a hyphen at the start of a word stay whole.
        (Hyphen, Letter) if matches!(next, 0x30..=0x39) => prev != '-' as u32,
        (Hyphen, Letter) => before.is_some_and(|c| !matches!(c, 0x20 | 0x200B) && class(c) != Glue),
        (Hyphen, _) => true,
        (class, Letter) => match class {
            Wide | Close | Exclamation | NonStarter | Leader => true,
            Slash => next >= 0x80,
            _ => false,
        },
        (Prefix, class) => class != Wide,
        (class, Postfix) => class != Wide,
        _ => true,
    }
}

/// The places that `break-all` adds: a letter, a digit and "+" break as an ideograph does.
fn breaks_letters(
    (before, prev, class_before): (Option<u32>, u32, Class), (next, class_after, after): (u32, Class, Option<u32>),
) -> bool {
    use Class::*;
    let plus = '+' as u32;
    if class_before == Hyphen {
        return prev == '-' as u32 && matches!(next, 0x30..=0x39);
    }
    if next == '-' as u32 {
        let signs = matches!(class_before, Close | CloseRound | Exclamation | Infix | Slash | Postfix);
        return prev == plus || class_before == Letter || signs;
    }
    let as_wide = |c: u32, class: Class| if class == Letter || c == plus { Wide } else { class };
    let (wide_before, wide_after) = (as_wide(prev, class_before), as_wide(next, class_after));
    let changed = wide_before != class_before || wide_after != class_after;
    changed && !(prev == plus && class_after == Wide) && breaks_between((before, prev, wide_before), (next, wide_after, after))
}

/// Chromium has a table of its own for two ASCII characters.
fn breaks_in_ascii(before: Option<u32>, prev: u8, next: u8) -> bool {
    match (prev, next) {
        // "2026-12", not "-12".
        (b'-', b'0'..=b'9') => before.and_then(char::from_u32).is_some_and(|c| c.is_ascii_alphanumeric()),
        (_, b'(' | b'[' | b'{') => b")]}!?,.:;\"&~%+-".contains(&prev),
        (b'-', b'$') => false,
        (b'-', b'"' | b'\'') => true,
        (b'-' | b'?', _) => !b"!\"'),./:;?]}".contains(&next) && next > b' ',
        _ => false,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::cell::Cell;

    thread_local! {
        /// The characters that `breaks_at` read before the ones it was asked for.
        pub static STEPS: Cell<u64> = const { Cell::new(0) };
    }

    #[test]
    fn a_run_of_flags_is_read_once() {
        let flags = "🇰🇷".repeat(10_000);
        STEPS.set(0);
        assert_eq!(unbroken_pieces(&flags, WordBreak::Normal).count(), 10_000);
        let pieces = STEPS.replace(0);
        assert_eq!(line_starts(&flags, WordBreak::Normal).count(), 9_999);
        let starts = STEPS.get();
        println!("{pieces} and {starts} steps for 20,000 characters");
        assert!(pieces > 0 && pieces <= 100_000 && starts <= 100_000, "{pieces} and {starts} steps");
    }
}
