//! Where a line may break, for the hosts whose platform does not tell the core: the pairs of characters of UAX #14 as Chromium
//! uses them. `tests/breaks.rs` holds them to a table measured in Chromium. The rules of CSS for spaces come after this one
//! (`soft_wrap_opportunities`).

use crate::letters::extends;

#[derive(Clone, Copy, PartialEq)]
enum Class {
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
        '₩' | '$' | '+' | '＄' | '￦' | '¥' | '€' | '£' | '₫' => Class::Prefix,
        '\u{A0}' | '\u{202F}' | '\u{2011}' => Class::Glue,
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

pub(crate) fn is_wide(c: u32) -> bool {
    matches!(c,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF |
        0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 |
        0xFFE0..=0xFFE6 | 0x1F000..=0x1FAFF | 0x20000..=0x3FFFD)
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

/// What a paragraph has in its text for an inline box or an image.
const ATOMIC: u32 = 0xFFFC;

/// The UTF-16 offsets where a line may start. Next to a space it has none.
pub(crate) fn line_breaks(text: &[u16]) -> Vec<usize> {
    let chars = scalars(text);
    // The regional indicators in a row before the character.
    let mut indicators = 0;
    let may_break = |&i: &usize| {
        indicators = if is_indicator(chars[i - 1].1) { indicators + 1 } else { 0 };
        breaks_before(&chars, i, indicators)
    };
    (1..chars.len()).filter(may_break).map(|i| chars[i].0).collect()
}

fn is_indicator(c: u32) -> bool {
    #[cfg(test)]
    INDICATOR_CHECKS.set(INDICATOR_CHECKS.get() + 1);
    (0x1F1E6..=0x1F1FF).contains(&c)
}

#[cfg(test)]
thread_local! {
    static INDICATOR_CHECKS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn breaks_before(chars: &[(usize, u32)], i: usize, indicators: usize) -> bool {
    use Class::*;
    let at = |i: usize| chars.get(i).map(|&(_, c)| c);
    let (next, last) = (chars[i].1, chars[i - 1].1);
    if next == 0x20 || last == 0x20 {
        return false;
    }
    // Chromium breaks beside a box whatever stands there, also a bracket or a no-break space.
    if next == ATOMIC || last == ATOMIC {
        return true;
    }
    // Most pairs of a text: two letters of a word, or two syllables. The rules below say the same.
    let letter = |c: u32| u8::try_from(c).is_ok_and(|c| c.is_ascii_alphanumeric());
    if letter(last) && letter(next) {
        return false;
    }
    let syllable = |c: u32| (0xAC00..=0xD7A3).contains(&c);
    if syllable(last) && syllable(next) || last == 0x200B {
        return true;
    }
    if next == 0x200B || one_syllable(last, next) || is_mark(next) || last >= 0x80 && class(last) == Joiner {
        return false;
    }
    if indicators > 0 && is_indicator(next) {
        // Two of them are a flag.
        return indicators % 2 == 0;
    }
    let mut base = i - 1;
    while base > 0 && is_mark(chars[base].1) {
        base -= 1;
    }
    let before = base.checked_sub(1).and_then(at);
    let prev = chars[base].1;
    if last < 0x80 && next < 0x80 {
        return breaks_in_ascii(before, prev as u8, next as u8);
    }
    // Quotes look at the width of both sides. "₩" counts as wide.
    let east_asian = |c: Option<u32>| c.is_some_and(|c| is_wide(c) || c == '₩' as u32);
    match (class(prev), class(next)) {
        (_, Joiner) | (Glue, _) => false,
        (prev, Glue) => prev == Hyphen,
        (Open, _)
        | (_, Close | CloseRound | Exclamation | Infix | Slash | NonStarter | Leader | Hyphen)
        | (_, CloseQuote | Quote)
        | (OpenQuote | Quote, _) => false,
        (EmDash, next) => !matches!(next, EmDash | OpenQuote),
        (prev, EmDash) => prev != CloseQuote,
        (_, OpenQuote) => east_asian(Some(prev)) && east_asian(at(i + 1)),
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

#[test]
fn a_long_run_of_flags_is_linear_work() {
    let checks = [500, 1000, 2000].map(|flags| {
        let text: Vec<_> = "🇰🇷".repeat(flags).encode_utf16().collect();
        INDICATOR_CHECKS.set(0);
        assert_eq!(line_breaks(&text), (1..flags).map(|i| i * 4).collect::<Vec<_>>());
        INDICATOR_CHECKS.get()
    });
    println!("Regional indicator checks: {checks:?}");
    assert!(checks[0] > 0 && checks[1] <= 2 * checks[0] + 2 && checks[2] <= 2 * checks[1] + 2, "{checks:?}");
}
