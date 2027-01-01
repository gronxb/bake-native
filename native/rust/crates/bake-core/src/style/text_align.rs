//! `text-align`: which side of its box a line stands on, and the number that a host gets for it.

use super::InheritedStyle;
use crate::style_keys::{TEXT_ALIGN_END, TEXT_ALIGN_LEFT, TEXT_ALIGN_RIGHT};

/// What a text field gets for [`TextAlignWord::RightOrEnd`] in rtl. Android has put it at the end of its own language.
/// All else reads an unknown number as the start, which is the right.
const HOST_FIELD_RIGHT_OR_END: u8 = 4;

/// How `text-align` named its side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TextAlignWord {
    #[default]
    Start,
    End,
    /// `left`, `right`, `center` and `justify`: the same in both directions.
    Side,
    /// The 2 of older JavaScript, which says `right` or `end`. In rtl each place keeps the side it always gave it.
    RightOrEnd,
}

impl TextAlignWord {
    /// The side and the word of a [`StyleKey::TextAlign`](crate::style_keys::StyleKey::TextAlign) number.
    pub(super) fn of_number(number: f64) -> (u8, Self) {
        if number == TEXT_ALIGN_RIGHT {
            return (2, Self::Side);
        }
        if number == TEXT_ALIGN_END {
            return (2, Self::End);
        }
        match number as u8 {
            2 => (2, Self::RightOrEnd),
            side @ (1 | 3) => (side, Self::Side),
            TEXT_ALIGN_LEFT => (0, Self::Side),
            _ => (0, Self::Start),
        }
    }

    /// The side of a word in a direction. Only `start` and `end` depend on it.
    fn side(self, side: u8, rtl: bool) -> u8 {
        match self {
            Self::Start => if rtl { 2 } else { 0 },
            Self::End => if rtl { 0 } else { 2 },
            Self::Side | Self::RightOrEnd => side,
        }
    }
}

/// The side as all hosts read it: 0 is the start of the direction and 2 its end.
fn host_number(side: u8, word: TextAlignWord, rtl: bool, field: bool) -> u8 {
    match side {
        2 if rtl && word == TextAlignWord::RightOrEnd => if field { HOST_FIELD_RIGHT_OR_END } else { 2 },
        0 | 2 if rtl => 2 - side,
        _ => side,
    }
}

impl InheritedStyle {
    /// Puts `start` and `end` on their side. Call it when the direction and the word are both known.
    pub(crate) fn settle_text_align(&mut self) {
        self.text_align = self.text_align_word.side(self.text_align, self.direction == 1);
    }

    /// `field`: for an `<input>` or a `<textarea>`.
    pub(crate) fn host_text_align(&self, field: bool) -> u8 {
        host_number(self.text_align, self.text_align_word, self.direction == 1, field)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Number, side in ltr and rtl, and what a host gets in ltr and rtl for a text. A field differs in one.
    #[test]
    fn each_number_has_its_side_and_its_host_number() {
        for (word, number, sides, host) in [
            ("start", 0., [0, 2], [0, 0]),
            ("center", 1., [1, 1], [1, 1]),
            ("right or end of older JavaScript", 2., [2, 2], [2, 2]),
            ("end", 2.25, [2, 0], [2, 2]),
            ("right", 2.5, [2, 2], [2, 0]),
            ("justify", 3., [3, 3], [3, 3]),
            ("left", 4., [0, 0], [0, 2]),
            ("a number of a later version", 9., [0, 2], [0, 0]),
        ] {
            let (side, kind) = TextAlignWord::of_number(number);
            let got = [false, true].map(|rtl| kind.side(side, rtl));
            assert_eq!(got, sides, "{word}");
            let sent = |field| [host_number(got[0], kind, false, field), host_number(got[1], kind, true, field)];
            assert_eq!(sent(false), host, "{word}");
            assert_eq!(sent(true), if number == 2. { [2, HOST_FIELD_RIGHT_OR_END] } else { host }, "{word}, in a field");
        }
    }

    /// A child takes the word of its parent and puts it on its own side, also from a side that is already settled.
    #[test]
    fn a_word_settles_again_in_the_other_direction() {
        for (number, ltr, rtl) in [(0., 0, 2), (2., 2, 2), (2.25, 2, 0), (2.5, 2, 2), (4., 0, 0), (1., 1, 1)] {
            let (text_align, text_align_word) = TextAlignWord::of_number(number);
            let mut style = InheritedStyle { text_align, text_align_word, ..InheritedStyle::default() };
            for (direction, want) in [(1, rtl), (0, ltr), (1, rtl)] {
                style.direction = direction;
                style.settle_text_align();
                assert_eq!(style.text_align, want, "{number} in direction {direction}");
            }
        }
    }
}
