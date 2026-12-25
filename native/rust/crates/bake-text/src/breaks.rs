//! Where a line may break, for the hosts whose platform does not tell the core: the pairs of characters of UAX #14 as Chromium
//! uses them. `tests/breaks.rs` holds them to a table measured in Chromium. The rules of CSS for spaces come after this one
//! (`soft_wrap_opportunities`).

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

pub(crate) fn is_wide(c: u32) -> bool {
    matches!(c,
        0x1100..=0x115F | 0x2E80..=0x303E | 0x3041..=0x33FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF |
        0xA000..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE30..=0xFE4F | 0xFF00..=0xFF60 |
        0xFFE0..=0xFFE6 | 0x1F000..=0x1FAFF | 0x20000..=0x3FFFD)
}

pub(crate) fn is_zero_width(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x200B..=0x200D | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0100..=0xE01EF)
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
pub(crate) fn line_breaks(text: &[u16]) -> Vec<usize> {
    let chars = scalars(text);
    (1..chars.len()).filter(|&i| breaks_before(&chars, i)).map(|i| chars[i].0).collect()
}

fn breaks_before(chars: &[(usize, u32)], i: usize) -> bool {
    use Class::*;
    let at = |i: usize| chars.get(i).map(|&(_, c)| c);
    let (next, last) = (chars[i].1, chars[i - 1].1);
    if next == 0x20 || last == 0x20 {
        return false;
    }
    if last == 0x200B {
        return true;
    }
    if is_zero_width(next) || class(last) == Joiner {
        return false;
    }
    let indicator = |c: u32| (0x1F1E6..=0x1F1FF).contains(&c);
    if indicator(last) && indicator(next) {
        // Two of them are a flag.
        return chars[..i].iter().rev().take_while(|&&(_, c)| indicator(c)).count() % 2 == 0;
    }
    // A mark belongs to the character before it.
    let mut base = i - 1;
    while base > 0 && is_zero_width(chars[base].1) {
        base -= 1;
    }
    let before = base.checked_sub(1).and_then(at);
    let prev = chars[base].1;
    if prev < 0x80 && next < 0x80 {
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
        (Hyphen, _) => true,
        (class, Letter) => match class {
            Wide | Close | NonStarter | Leader => true,
            Exclamation => is_wide(prev) || next >= 0x80,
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
