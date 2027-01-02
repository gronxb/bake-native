//! `text-align`: which side of its box a line stands on, and the number that a host gets for it.

use super::InheritedStyle;
use crate::style_keys::{TEXT_ALIGN_END, TEXT_ALIGN_LEFT, TEXT_ALIGN_RIGHT};
use crate::tags::{Tag, VIEW_KIND_INPUT, VIEW_KIND_TEXTAREA};
use bake_text::TextAlign;

/// What a text field gets in rtl for [`TextAlignWord::RightOrEnd`] and [`TextAlignWord::LeftOrStart`]. Android has put
/// them at the end and the start of its own language. iOS reads an unknown number as the start, which is the right,
/// where it has put both. Below `match-parent` they come in ltr too, where iOS has put the second on the side of the
/// language.
const HOST_FIELD_RIGHT_OR_END: u8 = 4;
const HOST_FIELD_LEFT_OR_START: u8 = 5;

/// How `text-align` named its side.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TextAlignWord {
    #[default]
    Start,
    End,
    /// `left`, `right`, `center` and `justify`: the same in both directions.
    Side,
    /// The 0 of older JavaScript, which says `left` or `start`, and its 2, which says `right` or `end`. In rtl these are
    /// two sides, so each place keeps the one it always gave them.
    LeftOrStart,
    RightOrEnd,
    /// The side that `match-parent` made of such a number in rtl. It can be the wrong one, in both directions.
    MatchedLeft,
    MatchedRight,
}

impl TextAlignWord {
    /// The side and the word of a [`StyleKey::TextAlign`](crate::style_keys::StyleKey::TextAlign) number.
    pub(crate) fn of_number(number: f64) -> (u8, Self) {
        if number == TEXT_ALIGN_RIGHT {
            return (2, Self::Side);
        }
        if number == TEXT_ALIGN_END {
            return (2, Self::End);
        }
        if number == TEXT_ALIGN_LEFT {
            return (0, Self::Side);
        }
        if number == 0. {
            return (0, Self::LeftOrStart);
        }
        match number as u8 {
            2 => (2, Self::RightOrEnd),
            side @ (1 | 3) => (side, Self::Side),
            _ => (0, Self::Start),
        }
    }

    /// What an element without a word has where no stylesheet is. The style sheet of the browser gives a field `start`.
    pub(super) fn without_css(parent: &InheritedStyle, tag: Tag) -> (u8, Self) {
        if tag == Tag::TextInput {
            return (0, Self::Start);
        }
        (parent.text_align, parent.text_align_word)
    }

    /// Whether a stylesheet leaves `text-align` to the parent. `declared` is what won the cascade, if anything did: `inherit`
    /// and `unset` name no side, nor does what a `var()` left that is no value.
    pub(crate) fn comes_from_parent(declared: Option<&str>) -> bool {
        declared.is_none_or(|word| {
            let word = word.trim().to_ascii_lowercase();
            let word = word.strip_prefix("-webkit-").unwrap_or(&word);
            !matches!(word, "start" | "end" | "left" | "right" | "center" | "justify" | "auto" | "initial")
        })
    }

    /// Whether this came from a 0 or a 2 of older JavaScript.
    pub(crate) fn is_old(self) -> bool {
        !matches!(self, Self::Start | Self::End | Self::Side)
    }

    /// The side of a word in a direction. Only `start` and `end` depend on it.
    fn side(self, side: u8, rtl: bool) -> u8 {
        match self {
            Self::Start => if rtl { 2 } else { 0 },
            Self::End => if rtl { 0 } else { 2 },
            _ => side,
        }
    }
}

/// The side as all hosts read it: 0 is the start of the direction and 2 its end.
#[inline]
fn host_number(side: u8, word: TextAlignWord, rtl: bool, view_kind: impl FnOnce() -> u32) -> u8 {
    use TextAlignWord::{LeftOrStart, MatchedLeft, MatchedRight, RightOrEnd};
    let is_field = |kind| matches!(kind, VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA);
    match (side, word) {
        (_, LeftOrStart) if rtl => if is_field(view_kind()) { HOST_FIELD_LEFT_OR_START } else { 0 },
        (_, RightOrEnd) if rtl => if is_field(view_kind()) { HOST_FIELD_RIGHT_OR_END } else { 2 },
        (_, MatchedLeft) => if is_field(view_kind()) { HOST_FIELD_LEFT_OR_START } else { 0 },
        (_, MatchedRight) => if is_field(view_kind()) { HOST_FIELD_RIGHT_OR_END } else { 2 },
        (0 | 2, _) if rtl => 2 - side,
        // `justify` leaves the last line at the start, and an `<input>` has no other.
        (3, _) if view_kind() == VIEW_KIND_INPUT => 0,
        _ => side,
    }
}

impl InheritedStyle {
    /// Puts `start` and `end` on their side. Call it when the direction and the word are both known.
    pub(crate) fn settle_text_align(&mut self) {
        self.text_align = self.text_align_word.side(self.text_align, self.direction == 1);
    }

    /// `view_kind` is asked only where a field gets another number than a text.
    #[inline]
    pub(crate) fn host_text_align(&self, view_kind: impl FnOnce() -> u32) -> u8 {
        host_number(self.text_align, self.text_align_word, self.direction == 1, view_kind)
    }

    /// Whether a word of today puts a text on the side where it stands. A text with an older number can mean either side.
    pub(crate) fn stands_as(&self, (side, word): (u8, TextAlignWord)) -> bool {
        !self.text_align_word.is_old() && word.side(side, self.direction == 1) == self.text_align
    }

    /// Whether a text has to be sent again with this after `old`, whatever `text-align` says: a new number for the host is
    /// sent anyway (`AppliedTextMeta`). The core tells which cursor shows.
    pub(crate) fn differs_beside_text_align(&self, old: &Self) -> bool {
        let Self { cursor, text_align, text_align_word, .. } = *old;
        Self { cursor, text_align, text_align_word, ..*self } != *old
    }

    /// The number that a host gets with a paragraph whose lines the core has placed: the side where they stand.
    pub(crate) fn placed_text_align(&self, css: impl FnOnce() -> TextAlign) -> u8 {
        let rtl = self.direction == 1;
        match self.paragraph_side(css) {
            TextAlign::Center => 1,
            TextAlign::Justify => 3,
            side => if (side == TextAlign::Right) == rtl { 0 } else { 2 },
        }
    }

    /// The side of a paragraph that the core places. It has the direction and a style object in it, which the stylesheet
    /// alone has not. Only below a 0 of older JavaScript in rtl, which can be `left` or `start`, `css` says which: there
    /// the stylesheet has always decided.
    pub(crate) fn paragraph_side(&self, css: impl FnOnce() -> TextAlign) -> TextAlign {
        match self.text_align {
            1 => TextAlign::Center,
            2 => TextAlign::Right,
            3 => TextAlign::Justify,
            _ if self.direction == 1 && self.text_align_word == TextAlignWord::LeftOrStart => {
                if css().physical(true) == TextAlign::Left { TextAlign::Left } else { TextAlign::Right }
            }
            _ => TextAlign::Left,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::style_keys::TEXT_ALIGN_START;
    use crate::tags::VIEW_KIND_TEXT;

    /// Number, side in ltr and rtl, and what a host gets in ltr and rtl for a text and for a field.
    #[test]
    fn each_number_has_its_side_and_its_host_number() {
        for (word, number, sides, text, field) in [
            ("start", TEXT_ALIGN_START, [0, 2], [0, 0], [0, 0]),
            ("left", TEXT_ALIGN_LEFT, [0, 0], [0, 2], [0, 2]),
            ("center", 1., [1, 1], [1, 1], [1, 1]),
            ("end", TEXT_ALIGN_END, [2, 0], [2, 2], [2, 2]),
            ("right", TEXT_ALIGN_RIGHT, [2, 2], [2, 0], [2, 0]),
            ("justify", 3., [3, 3], [3, 3], [3, 3]),
            ("left or start of older JavaScript", 0., [0, 0], [0, 0], [0, HOST_FIELD_LEFT_OR_START]),
            ("right or end of older JavaScript", 2., [2, 2], [2, 2], [2, HOST_FIELD_RIGHT_OR_END]),
            ("a number of a later version", 9., [0, 2], [0, 0], [0, 0]),
        ] {
            let (side, kind) = TextAlignWord::of_number(number);
            let got = [false, true].map(|rtl| kind.side(side, rtl));
            assert_eq!(got, sides, "{word}");
            let sent = |view| [host_number(got[0], kind, false, || view), host_number(got[1], kind, true, || view)];
            assert_eq!(sent(VIEW_KIND_TEXT), text, "{word}");
            assert_eq!(sent(VIEW_KIND_TEXTAREA), field, "{word}, in a field");
            let input = if word == "justify" { [0, 0] } else { field };
            assert_eq!(sent(VIEW_KIND_INPUT), input, "{word}, in an input");
        }
    }

    #[test]
    fn a_stylesheet_leaves_the_word_to_the_parent_unless_it_names_one() {
        for declared in [None, Some("inherit"), Some("unset"), Some(" INHERIT "), Some("diagonal")] {
            assert!(TextAlignWord::comes_from_parent(declared), "{declared:?}");
        }
        for declared in ["start", "end", "left", " RIGHT", "center", "justify", "initial", "-webkit-auto", "-webkit-left"] {
            assert!(!TextAlignWord::comes_from_parent(Some(declared)), "{declared}");
        }
    }

    /// A child takes the word of its parent and puts it on its own side, also from a side that is already settled.
    #[test]
    fn a_word_settles_again_in_the_other_direction() {
        for (number, ltr, rtl) in [(0.25, 0, 2), (0., 0, 0), (2., 2, 2), (2.25, 2, 0), (2.5, 2, 2), (0.5, 0, 0), (1., 1, 1)] {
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
