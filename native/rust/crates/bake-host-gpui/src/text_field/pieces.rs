//! A long line in pieces. Our text engine draws a piece of text as one picture, and a picture has a widest size, so
//! a long line is drawn in several. The places where it is cut count from its start: a letter typed at the end
//! changes the last piece only.
//!
//! The width of a line is the sum of its pieces, for drawing, the caret and a click alike.

use std::ops::Range;

/// The widest piece in CSS px, and in device px: below the 8192 of the text engine.
const WIDEST: f32 = 2000.0;
const WIDEST_DEVICE: f32 = 8000.0;

/// What is drawn and measured in one piece: a line up to `width`, and of a wider one up to `letters` characters that
/// are together not wider than `width`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Longest {
    pub letters: usize,
    pub width: f32,
}

/// `scale` is the device px in a CSS px. So many letters are rarely too wide: most are narrower than the font is high.
pub fn longest_piece(font_size: f32, letter_spacing: f32, scale: f32) -> Longest {
    let width = WIDEST.min(WIDEST_DEVICE / scale.max(1.0));
    Longest {
        letters: ((width / (font_size + letter_spacing.max(0.0)).max(1.0)) as usize).max(1),
        width,
    }
}

/// A part of a line that is drawn alone.
#[derive(Clone, Debug, PartialEq)]
pub struct Piece {
    pub range: Range<usize>,
    /// The kerning between the letter before the piece and its first letter, which neither piece has in its width.
    pub kerning: f32,
}

/// The pieces of a line in their order, together the whole line: one up to the widest, and else each with at most
/// `longest.letters` characters and not wider than `longest.width`, unless there is no place to cut: then it goes on to
/// the next place. `measure` gives the width of a text.
pub fn pieces<'a>(line: &'a str, longest: Longest, measure: impl Fn(&str) -> f32 + 'a) -> impl Iterator<Item = Piece> + 'a {
    // Eight letters are wider than the font is high, so a line with more than that is not measured as a whole.
    let few = line.chars().nth(longest.letters.saturating_mul(8)).is_none();
    let narrow = line.len() > longest.letters && few && measure(line) <= longest.width;
    // The words of a line from right to left do not stand in the order of the text.
    let whole = narrow || has_right_to_left(line);
    let mut from = 0;
    std::iter::from_fn(move || {
        let start = from;
        if start == line.len() {
            return None;
        }
        let kerning = |at: usize| {
            let before = line[..at].chars().next_back().map_or(at, |c| at - c.len_utf8());
            let after = line[at..].chars().next().map_or(at, |c| at + c.len_utf8());
            measure(&line[before..after]) - measure(&line[before..at]) - measure(&line[at..after])
        };
        from = line.len();
        if !whole {
            let mut letters = longest.letters;
            from = end_of_piece(line, start, letters, &kerning);
            // A few characters are much wider than the font is high, such as a dash of three.
            while letters > 1 && measure(&line[start..from]) > longest.width {
                letters /= 2;
                from = end_of_piece(line, start, letters, &kerning);
            }
        }
        Some(Piece {
            range: start..from,
            kerning: if start == 0 { 0.0 } else { kerning(start) },
        })
    })
}

fn end_of_piece(line: &str, start: usize, longest: usize, kerning: &impl Fn(usize) -> f32) -> usize {
    let rest = &line[start..];
    // No character takes less than one byte.
    if rest.len() <= longest {
        return line.len();
    }
    let Some((end, _)) = rest.char_indices().nth(longest) else {
        return line.len();
    };
    let end = start + end;
    let neighbours = |at: usize| (line[..at].chars().next_back(), line[at..].chars().next());
    let can = |at: usize| matches!(neighbours(at), (Some(before), Some(after)) if can_cut(before, after));
    // Some fonts draw signs next to each other as one, such as an arrow.
    let signs = |at: usize| matches!(neighbours(at), (Some(a), Some(b)) if a.is_ascii_punctuation() && b.is_ascii_punctuation());
    let free = |at: usize| can(at) && !signs(at) && kerning(at).abs() < 0.01;
    // The places in the piece, from its end to its start.
    let back = || std::iter::once(end).chain(line[start..end].char_indices().rev().map(move |(at, _)| start + at).filter(move |&at| at > start));
    back()
        .find(|&at| line[..at].ends_with(' ') && free(at))
        .or_else(|| back().find(|&at| free(at)))
        .or_else(|| back().find(|&at| can(at)))
        .or_else(|| line[end..].char_indices().map(|(at, _)| end + at).find(|&at| can(at)))
        .unwrap_or(line.len())
}

/// Whether two characters next to each other look the same when they are drawn apart.
fn can_cut(before: char, after: char) -> bool {
    let flag = |c| matches!(c, '\u{1F1E6}'..='\u{1F1FF}');
    before != '\u{200D}' && !continues(after) && !(flag(before) && flag(after)) && !(joins(before) && joins(after))
}

/// The place of a piece in its line, a whole number of quarter device px. The text engine rounds the start of a picture
/// to a quarter, so a piece is always at the same distance from the start of the line, also while the text scrolls.
pub fn quarter_px(in_line: f32, scale: f32) -> f32 {
    let quarters = scale.max(1.0) * 4.0;
    (in_line * quarters).round() / quarters
}

/// A mark on the character before it, or a part of the same emoji.
fn continues(c: char) -> bool {
    matches!(c,
        '\u{0300}'..='\u{036F}' | '\u{0483}'..='\u{0489}' | '\u{0E31}' | '\u{0E33}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}'
        | '\u{0EB1}' | '\u{0EB3}'..='\u{0EBC}' | '\u{0EC8}'..='\u{0ECE}' | '\u{1DC0}'..='\u{1DFF}' | '\u{200C}'..='\u{200D}'
        | '\u{20D0}'..='\u{20FF}' | '\u{302A}'..='\u{302F}' | '\u{3099}'..='\u{309A}' | '\u{FE00}'..='\u{FE0F}'
        | '\u{FE20}'..='\u{FE2F}' | '\u{1F3FB}'..='\u{1F3FF}' | '\u{E0020}'..='\u{E007F}' | '\u{E0100}'..='\u{E01EF}')
}

/// A letter of a script that shapes neighbours together: Indic, Tibetan, Myanmar, Hangul letters, Khmer, Mongolian.
fn joins(c: char) -> bool {
    matches!(c, '\u{0900}'..='\u{0DFF}' | '\u{0F00}'..='\u{109F}' | '\u{1100}'..='\u{11FF}' | '\u{1700}'..='\u{1CFF}'
        | '\u{A840}'..='\u{ABFF}' | '\u{D7B0}'..='\u{D7FF}' | '\u{11000}'..='\u{11FFF}')
}

fn has_right_to_left(text: &str) -> bool {
    !text.is_ascii()
        && text.chars().any(|c| {
            matches!(c, '\u{0590}'..='\u{08FF}' | '\u{200F}' | '\u{202B}' | '\u{202E}' | '\u{2067}'
                | '\u{FB1D}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFE}' | '\u{10800}'..='\u{10FFF}' | '\u{1E800}'..='\u{1EFFF}')
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each character is 10 wide, and 2 less between A and V.
    fn wide(s: &str) -> f32 {
        let kerned = s.as_bytes().windows(2).filter(|w| matches!(*w, b"AV" | b"VA")).count();
        s.chars().count() as f32 * 10.0 - kerned as f32 * 2.0
    }

    #[test]
    fn a_piece_starts_at_the_nearest_quarter_device_px_of_its_line() {
        for scale in [1.0, 1.5, 2.0] {
            for at in [0.0, 1351.1523, 2000.3] {
                let quarters = quarter_px(at, scale) * scale * 4.0;
                assert!((quarters - quarters.round()).abs() < 0.002, "{at} at {scale}");
                assert!((quarter_px(at, scale) - at).abs() * scale < 0.126, "{at} at {scale}");
            }
        }
    }

    /// The width of so many letters.
    fn limit(letters: usize) -> Longest {
        Longest {
            letters,
            width: letters as f32 * 10.0,
        }
    }

    fn cut(line: &str, longest: usize) -> Vec<&str> {
        pieces(line, limit(longest), wide).map(|p| &line[p.range]).collect()
    }

    fn sum(line: &str, longest: usize) -> f32 {
        pieces(line, limit(longest), wide).map(|p| p.kerning + wide(&line[p.range])).sum()
    }

    #[test]
    fn a_line_is_cut_where_two_letters_do_not_move_each_other_or_the_kerning_is_added() {
        assert_eq!(cut("abcAVdef", 4)[0], "abc");
        let kerned = "AV".repeat(20);
        assert_eq!(cut(&kerned, 7).len(), 6);
        assert_eq!(sum(&kerned, 7), wide(&kerned));
        assert_eq!(cut("ab->cd", 3)[0], "ab");
        assert_eq!(cut("------", 4), ["----", "--"]);
    }

    #[test]
    fn a_line_is_cut_after_a_space_and_without_one_between_letters() {
        assert_eq!(cut("", 4), Vec::<&str>::new());
        assert_eq!(cut("abcd", 4), ["abcd"]);
        assert_eq!(cut("ab cdefghij", 4), ["ab ", "cdef", "ghij"]);
        assert_eq!(cut("한국어문장", 2), ["한국", "어문", "장"]);
    }

    #[test]
    fn a_letter_typed_at_the_end_changes_the_last_piece_only() {
        let mut line = String::new();
        let mut before: Vec<String> = Vec::new();
        for c in "a token without spaces, https://example.com/abcdefghijklmnopqrstuvwxyz and 한국어".chars() {
            line.push(c);
            let now: Vec<String> = cut(&line, 8).into_iter().map(str::to_owned).collect();
            assert_eq!(now.concat(), line);
            assert!(now.iter().all(|p| p.chars().count() <= 8), "{now:?}");
            let same = now.iter().zip(&before).take_while(|(a, b)| a == b).count();
            assert!(same + 2 >= before.len(), "{before:?} -> {now:?}");
            before = now;
        }
    }

    #[test]
    fn what_belongs_together_stays_in_one_piece() {
        // A letter with an accent, a family, two flags, a skin tone, Hindi.
        for whole in ["e\u{301}", "👨\u{200D}👩\u{200D}👧", "🇰🇷", "👍🏽", "नमस्ते"] {
            for before in 0..4 {
                let line = format!("{}{whole}xyz", "a".repeat(before));
                assert!(cut(&line, 3).iter().any(|p| p.contains(whole)), "{line}: {:?}", cut(&line, 3));
            }
        }
    }

    #[test]
    fn a_line_up_to_the_widest_is_one_piece_however_many_letters_it_has() {
        let longest = longest_piece(20.0, 0.0, 1.0);
        assert_eq!(longest.letters, 100);
        assert_eq!(pieces(&"a".repeat(200), longest, wide).count(), 1, "2000 wide");
        assert!(pieces(&"a".repeat(201), longest, wide).count() > 1, "2010 wide");
    }

    #[test]
    fn the_limit_counts_letters_and_not_bytes() {
        let longest = longest_piece(20.0, 0.0, 1.0);
        let narrow = |s: &str| s.chars().count() as f32 * 5.0;
        // 1200 bytes, and 400 letters as in the other line.
        assert_eq!(pieces(&"한".repeat(400), longest, narrow).count(), 1, "2000 wide");
        assert_eq!(pieces(&"a".repeat(400), longest, narrow).count(), 1, "2000 wide");
        assert!(pieces(&"한".repeat(401), longest, narrow).count() > 1, "2005 wide");
    }

    #[test]
    fn a_line_with_words_from_right_to_left_is_not_cut() {
        assert_eq!(cut("abc שלום עולם def", 4), ["abc שלום עולם def"]);
    }

    #[test]
    fn a_piece_is_never_wider_than_the_widest_picture() {
        for (size, spacing) in [(1.0, 0.0), (14.0, 0.0), (20.0, 3.0), (300.0, -2.0), (3000.0, 0.0)] {
            for scale in [1.0, 1.5, 4.0, 5.0, 10.0] {
                let longest = longest_piece(size, spacing, scale);
                assert!(longest.width * scale <= WIDEST_DEVICE, "{size} at {scale}");
                assert!(longest.letters == 1 || longest.letters as f32 * (size + spacing.max(0.0)) <= longest.width);
            }
        }
    }

    #[test]
    fn letters_wider_than_the_font_is_high_make_a_piece_shorter() {
        let longest = longest_piece(20.0, 0.0, 1.0);
        let wide = |s: &str| s.chars().map(|c| if c == '⸻' { 60.0 } else { 10.0 }).sum::<f32>();
        for line in ["⸻".repeat(500), format!("{}{}", "a".repeat(300), "⸻".repeat(90)), "⸻".repeat(34)] {
            let all: Vec<_> = pieces(&line, longest, wide).map(|p| &line[p.range]).collect();
            assert_eq!(all.concat(), line);
            assert!(all.len() > 1 && all.iter().all(|piece| wide(piece) <= longest.width), "{all:?}");
        }
    }
}
