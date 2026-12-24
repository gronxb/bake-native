//! The text a field draws, and the one place where offsets change their unit.
//!
//! The value and the caret count UTF-8 bytes, the OS input method counts UTF-16 units, and a password
//! field draws one bullet for each character of its value.

use std::borrow::Cow;
use std::ops::Range;

const BULLET: &str = "•";

/// The nearest character start at or before `byte`.
pub fn clamp_char_boundary(s: &str, byte: usize) -> usize {
    let mut i = byte.min(s.len());
    while !s.is_char_boundary(i) {
        i -= 1;
    }
    i
}

/// The UTF-16 offset of the UTF-8 offset `byte`.
pub fn utf8_to_utf16_offset(s: &str, byte: usize) -> usize {
    s[..clamp_char_boundary(s, byte)].encode_utf16().count()
}

/// The UTF-8 offset of the UTF-16 offset `unit`. One inside a surrogate pair is the end of its character.
pub fn utf16_to_utf8_offset(s: &str, unit: usize) -> usize {
    let mut seen = 0;
    for (byte, c) in s.char_indices() {
        if seen >= unit {
            return byte;
        }
        seen += c.len_utf16();
    }
    s.len()
}

pub fn utf8_range_to_utf16(s: &str, range: Range<usize>) -> Range<usize> {
    utf8_to_utf16_offset(s, range.start)..utf8_to_utf16_offset(s, range.end)
}

pub fn utf16_range_to_utf8(s: &str, range: Range<usize>) -> Range<usize> {
    let start = utf16_to_utf8_offset(s, range.start);
    let end = utf16_to_utf8_offset(s, range.end);
    start.min(end)..start.max(end)
}

/// The value of a field as it is drawn. Lines and measured widths belong to [`ShownText::as_str`].
pub struct ShownText<'a> {
    value: &'a str,
    text: Cow<'a, str>,
}

impl<'a> ShownText<'a> {
    pub fn new(value: &'a str, secure: bool) -> Self {
        let text = if secure {
            Cow::Owned(BULLET.repeat(value.chars().count()))
        } else {
            Cow::Borrowed(value)
        };
        Self { value, text }
    }

    pub fn as_str(&self) -> &str {
        &self.text
    }

    fn secure(&self) -> bool {
        matches!(self.text, Cow::Owned(_))
    }

    /// Where the value's offset `byte` is in the drawn text.
    pub fn of_value(&self, byte: usize) -> usize {
        let byte = clamp_char_boundary(self.value, byte);
        if self.secure() {
            self.value[..byte].chars().count() * BULLET.len()
        } else {
            byte
        }
    }

    /// The value's offset at `shown` in the drawn text.
    pub fn to_value(&self, shown: usize) -> usize {
        let shown = clamp_char_boundary(&self.text, shown);
        if self.secure() {
            self.value
                .char_indices()
                .nth(shown / BULLET.len())
                .map_or(self.value.len(), |(byte, _)| byte)
        } else {
            shown
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 1, 2, 3 and 4 bytes; the last one is two UTF-16 units.
    const MIXED: &str = "aé한😀z";

    #[test]
    fn every_offset_survives_the_way_to_utf16_and_back() {
        let bytes: Vec<usize> = MIXED
            .char_indices()
            .map(|(b, _)| b)
            .chain([MIXED.len()])
            .collect();
        let units: Vec<usize> = bytes
            .iter()
            .map(|&b| utf8_to_utf16_offset(MIXED, b))
            .collect();
        assert_eq!(bytes, [0, 1, 3, 6, 10, 11]);
        assert_eq!(units, [0, 1, 2, 3, 5, 6]);
        for (&b, &u) in bytes.iter().zip(&units) {
            assert_eq!(utf16_to_utf8_offset(MIXED, u), b);
        }
    }

    #[test]
    fn an_offset_inside_a_character_or_past_the_end_moves_to_an_edge() {
        assert_eq!(utf8_to_utf16_offset(MIXED, 4), 2, "inside 한");
        assert_eq!(
            utf16_to_utf8_offset(MIXED, 4),
            10,
            "inside the surrogate pair"
        );
        assert_eq!(utf8_to_utf16_offset(MIXED, 99), 6);
        assert_eq!(utf16_to_utf8_offset(MIXED, 99), 11);
        assert_eq!(
            utf16_range_to_utf8(MIXED, 5..3),
            6..10,
            "a reversed range is put in order"
        );
        assert_eq!(utf8_range_to_utf16(MIXED, 3..10), 2..5);
    }

    #[test]
    fn a_plain_field_draws_its_value() {
        let shown = ShownText::new(MIXED, false);
        assert_eq!(shown.as_str(), MIXED);
        assert_eq!(shown.of_value(4), 3);
        assert_eq!(shown.to_value(4), 3);
    }

    #[test]
    fn a_password_field_draws_one_bullet_for_each_character_and_maps_both_ways() {
        let shown = ShownText::new(MIXED, true);
        assert_eq!(shown.as_str(), "•••••");
        for (n, b) in [0, 1, 3, 6, 10, 11].into_iter().enumerate() {
            assert_eq!(shown.of_value(b), n * 3);
            assert_eq!(shown.to_value(n * 3), b);
        }
        assert_eq!(shown.to_value(4), 1, "inside a bullet");
        assert_eq!(shown.to_value(99), 11);
    }
}
