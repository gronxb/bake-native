//! The width of the widest piece of a text, for `min-content`: an estimate that measures at most 8 pieces.

fn is_cjk_breakable(ch: char) -> bool {
    let cp = ch as u32;
    (0x3040..=0x30FF).contains(&cp)
        || (0x3400..=0x4DBF).contains(&cp)
        || (0x4E00..=0x9FFF).contains(&cp)
        || (0xAC00..=0xD7AF).contains(&cp)
        || (0xF900..=0xFAFF).contains(&cp)
}

/// Approximate relative width weight of a `min-content` candidate token so wide CJK/Hangul words
/// are not ranked below slightly longer narrow ASCII words when selecting top candidates.
fn min_content_token_weight(token: &str) -> usize {
    token.chars().map(|ch| if is_cjk_breakable(ch) { 2 } else { 1 }).sum()
}

/// The width of the widest token, for `min-content` only: an estimate. Whether a word sticks out of its box is not one, see
/// `narrow_text::settle`. Measures up to the 8 longest ones by approximate width weight, so min-content stays
/// O(1) even for large paragraphs. `measure` takes a text, a width and a line limit.
pub(super) fn widest_token(mut tokens: Vec<&str>, measure: &mut impl FnMut(&str, f32, u8) -> (f32, f32)) -> f32 {
    tokens.sort_unstable_by(|a, b| {
        min_content_token_weight(b).cmp(&min_content_token_weight(a)).then_with(|| b.cmp(a))
    });
    tokens.dedup();
    tokens.iter().take(8).map(|token| measure(token, f32::INFINITY, 1).0).fold(0.0, f32::max)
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

    #[test]
    fn a_wide_letter_is_measured_beside_eight_narrow_pairs() {
        let pieces = min_content_tokens("W i. i, i: l. l, l: I. I,", WordBreak::BreakAll);
        assert_eq!(pieces, ["W", "i.", "i,", "i:", "l.", "l,", "l:", "I.", "I,"]);
        assert_eq!(widest(&pieces, in_helvetica), helvetica(b'W'));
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
                let (mut small, mut most) = (0, 0_f32);
                for text in &texts {
                    let pieces = min_content_tokens(text, word_break);
                    let exact = pieces.iter().map(|piece| width(piece)).fold(0., f32::max);
                    let missing = 1. - widest(&pieces, width) / exact;
                    small += u32::from(missing > 1e-4);
                    most = most.max(missing);
                }
                println!("{font}, {word_break:?}: {small} of {} too small, by {:.0} % at most", texts.len(), most * 100.);
                if small * 100 > texts.len() as u32 {
                    wrong.push(format!("{font}, {word_break:?}: {small}"));
                }
            }
        }
        assert!(wrong.is_empty(), "more than 1 %: {wrong:?}");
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
