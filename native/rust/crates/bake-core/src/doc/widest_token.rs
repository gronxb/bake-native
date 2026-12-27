//! The width of the widest piece of a text, for `min-content`: an estimate that measures at most 8 pieces.
use bake_text::{extends, is_wide};

/// How many pieces are measured. So min-content costs the same for a long paragraph.
const MEASURED: usize = 8;

/// The characters of `token` that make it wider. A mark, a skin tone or a joiner does not, and no sign that a joiner adds to
/// an emoji. The signs of Devanagari and Bengali stay: many stand beside their letter.
fn drawn(token: &str) -> impl Iterator<Item = char> {
    let mut joined = false;
    token.chars().filter(move |&c| {
        let after_joiner = std::mem::replace(&mut joined, c == '\u{200D}');
        let adds_no_width = extends(c.into()) && !('\u{900}'..='\u{9FF}').contains(&c);
        !adds_no_width && (!after_joiner || c.is_alphabetic())
    })
}

/// The weight of an ideograph.
const WIDE: usize = 8;

/// About how wide a character is in most fonts, in eighths of an ideograph.
fn weight(c: char) -> usize {
    match c {
        'i' | 'l' | 'j' | 'I' | '|' | '.' | ',' | ':' | ';' | '!' | '\'' | '`' => 2,
        'f' | 't' | 'r' | '(' | ')' | '[' | ']' | '{' | '}' | '/' | '-' | '"' => 3,
        'm' | 'M' | 'w' | 'W' | '@' | '%' => 7,
        'A'..='Z' | '&' | '+' | '=' | '<' | '>' => 5,
        // Half a flag, which is as wide as one ideograph.
        '\u{1F1E6}'..='\u{1F1FF}' => 4,
        c if is_wide(c.into()) => WIDE,
        _ => 4,
    }
}

/// How many letters wide `token` is in a font with letters of one width.
fn letters(token: &str) -> usize {
    drawn(token).map(|c| 1 + usize::from(weight(c) == WIDE)).sum()
}

/// How long `token` is: each character counts, also one that no font gives a width, and an ideograph twice. A host without
/// fonts adds up widths in this way.
fn characters(token: &str) -> usize {
    token.chars().map(|c| 1 + usize::from(is_wide(c.into()) && c < '\u{1F000}')).sum()
}

/// The width of the widest token, for `min-content` only. Whether a word sticks out of its box is no estimate, see
/// `narrow_text::settle`. Measures the ones that should be widest, the one with the most letters and the longest one.
/// `measure` takes a text, a width and a line limit.
pub(super) fn widest_token(mut tokens: Vec<&str>, measure: &mut impl FnMut(&str, f32, u8) -> (f32, f32)) -> f32 {
    let wide = |token: &str| drawn(token).map(weight).sum::<usize>();
    tokens.sort_unstable_by(|a, b| wide(b).cmp(&wide(a)).then_with(|| b.cmp(a)));
    tokens.dedup();
    if tokens.len() > MEASURED {
        // Two are always measured. Of pieces with the same count it is the last in the order of Unicode: an emoji, not a word.
        for count in [letters as fn(&str) -> usize, characters] {
            if let Some(at) = (0..tokens.len()).max_by_key(|&at| (count(tokens[at]), tokens[at])) {
                tokens[..=at].rotate_right(1);
            }
        }
    }
    tokens.iter().take(MEASURED).map(|token| measure(token, f32::INFINITY, 1).0).fold(0.0, f32::max)
}

#[cfg(test)]
mod tests {
    use super::super::narrow_text::tests::helvetica;
    use super::super::text::min_content_tokens;
    use super::*;
    use bake_text::WordBreak;

    fn in_helvetica(text: &str) -> f32 {
        text.bytes().map(helvetica).sum()
    }

    fn in_a_monospace_font(text: &str) -> f32 {
        text.len() as f32 * 0.6
    }

    fn widest(pieces: &[&str], width: fn(&str) -> f32) -> f32 {
        widest_token(pieces.to_vec(), &mut |piece, _, _| (width(piece), 1.))
    }

    /// The estimate that this one replaced: a letter counts 1 and an ideograph 2, and the first eight are measured.
    fn widest_before(pieces: &[&str], width: fn(&str) -> f32) -> f32 {
        let count = |piece: &str| piece.chars().map(|c| 1 + usize::from(is_wide(c.into()) && c < '\u{1F000}')).sum::<usize>();
        let mut pieces = pieces.to_vec();
        pieces.sort_by(|a, b| count(b).cmp(&count(a)).then_with(|| b.cmp(a)));
        pieces.dedup();
        pieces.iter().take(8).map(|piece| width(piece)).fold(0., f32::max)
    }

    #[test]
    fn a_wide_letter_is_measured_beside_eight_narrow_pairs() {
        let pieces = min_content_tokens("W i. i, i: l. l, l: I. I,", WordBreak::BreakAll);
        assert_eq!(pieces, ["W", "i.", "i,", "i:", "l.", "l,", "l:", "I.", "I,"]);
        assert_eq!(widest(&pieces, in_helvetica), helvetica(b'W'));
    }

    /// As `estimate_text_width` of `bake-host-gpui` does it: 1.02 for each scalar of an emoji, 0.6 for a digit.
    fn in_the_estimate_of_gpui(text: &str) -> f32 {
        text.chars().map(|c| if u32::from(c) >= 0x2E80 { 1.02 } else { 0.6 }).sum()
    }

    /// As a font draws them: each of these emoji is one glyph.
    fn in_an_emoji_font(text: &str) -> f32 {
        if text.is_ascii() { text.len() as f32 * 0.55 } else { 1.3 }
    }

    /// A year beside emoji, and an emoji beside country codes. With eight others there is one piece too many.
    #[test]
    fn emoji_and_short_words_do_not_hide_each_other() {
        let codes = "US FR DE PL CA KR JP SE";
        let mut wrong = Vec::new();
        for (name, emoji) in [
            ("faces", "😀 😁 😂 😃 😄 😅 😆 😇"),
            ("flags", "🇺🇸 🇫🇷 🇩🇪 🇵🇱 🇨🇦 🇰🇷 🇯🇵 🇮🇳"),
            ("tones", "👍🏻 👍🏼 👍🏽 👍🏾 👍🏿 👋🏻 👋🏼 👋🏽"),
            ("families", "👨‍👩‍👦 👨‍👩‍👧 👩‍👩‍👦 👩‍👩‍👧 👨‍👨‍👦 👨‍👨‍👧 👩‍👦‍👦 👩‍👧‍👧"),
        ] {
            let one = emoji.split(' ').next().unwrap();
            for (piece, others) in [("2026", emoji), (one, codes)] {
                for count in [7, 8] {
                    let text = format!("{piece} {}", others.split(' ').take(count).collect::<Vec<_>>().join(" "));
                    let pieces = min_content_tokens(&text, WordBreak::Normal);
                    assert_eq!(pieces.len(), count + 1, "SETUP: {pieces:?}");
                    for (font, width) in
                        [("GPUI's estimate", in_the_estimate_of_gpui as fn(&str) -> f32), ("an emoji font", in_an_emoji_font)]
                    {
                        let exact = pieces.iter().map(|piece| width(piece)).fold(0., f32::max);
                        let found = widest(&pieces, width);
                        if found != exact {
                            wrong.push(format!("{name}, {piece} beside {count} in {font}: {found}, not {exact}"));
                        }
                    }
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    /// The vowel signs of Devanagari stand beside their letter and have a width.
    #[test]
    fn a_vowel_sign_with_a_width_counts() {
        let words = "abcde bcdea cdeab deabc eabcd abced abdce acbde कीकीकी";
        let pieces = min_content_tokens(words, WordBreak::Normal);
        assert_eq!(pieces.len(), 9, "SETUP: {pieces:?}");
        let width: fn(&str) -> f32 = |piece| piece.chars().count() as f32 * 0.6;
        assert_eq!(widest(&pieces, width), width("कीकीकी"));
    }

    /// Beside the exact way, which measures each piece: how often the estimate is too small.
    #[test]
    fn the_estimate_is_seldom_too_small() {
        let mut seed = 0x1159_u64;
        let mut random = |below: usize| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as usize % below
        };
        let texts: Vec<String> = (0..2000)
            .map(|n| {
                let words = (0..[9, 20, 60][random(3)]).map(|_| {
                    let mut word: String = (0..1 + random(if n % 2 == 0 { 3 } else { 12 }))
                        .map(|_| char::from(b"etaoinshrdlucmfwypvbgkqjxz"[random(26).min(random(26))]))
                        .collect();
                    match random(12) {
                        0 => word = word.to_uppercase(),
                        1 | 2 => word[..1].make_ascii_uppercase(),
                        3 => word = random(100_000).to_string(),
                        _ => {}
                    }
                    word + ["", "", "", "", ".", ",", ":", ";", "!", "?", ")", "%"][random(12)]
                });
                words.collect::<Vec<_>>().join(" ")
            })
            .collect();
        let mut wrong = Vec::new();
        for (font, width) in [("Helvetica", in_helvetica as fn(&str) -> f32), ("monospace", in_a_monospace_font)] {
            for word_break in [WordBreak::Normal, WordBreak::BreakAll] {
                let (mut small, mut most, mut below) = (0, 0_f32, 0);
                for text in &texts {
                    let pieces = min_content_tokens(text, word_break);
                    let exact = pieces.iter().map(|piece| width(piece)).fold(0., f32::max);
                    let found = widest(&pieces, width);
                    below += u32::from(found < widest_before(&pieces, width) * 0.9999);
                    let missing = 1. - found / exact;
                    small += u32::from(missing > 1e-4);
                    most = most.max(missing);
                }
                println!("{font}, {word_break:?}: {small} of {} too small, by {:.0} % at most", texts.len(), most * 100.);
                println!("{font}, {word_break:?}: {below} smaller than before");
                if small * 100 > texts.len() as u32 || below > 0 {
                    wrong.push(format!("{font}, {word_break:?}: {small} too small, {below} smaller than before"));
                }
            }
        }
        assert!(wrong.is_empty(), "more than 1 % too small, or one smaller than before: {wrong:?}");
    }

    #[test]
    fn it_measures_at_most_eight_pieces() {
        let text: String = (0..500).map(|n| format!("word{n} ")).collect();
        let mut asked = 0;
        widest_token(min_content_tokens(&text, WordBreak::Normal), &mut |piece, _, _| {
            asked += 1;
            (piece.len() as f32, 1.)
        });
        assert_eq!(asked, 8);
    }
}
