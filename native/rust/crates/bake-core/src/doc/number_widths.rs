//! The widths of the characters of a font's numbers. A price that ticks is a new text each time, so its width is not
//! measured each time: it is no more than the sum of these.
//!
//! The advance of a character depends on the one beside it (kerning). So a table knows which pairs it has seen, and
//! says nothing about a word with another pair. Two things are not covered: a rule of a font over three or more
//! characters, and kerning that moves both sides of one character at once. The system fonts are tested for both; in an
//! app's own font they are a known limit.
use super::font_cache::Font;
use super::inline_text::{kerning::shaped_advances, shaping, style};
use super::measurement::Measurement;
use super::*;

impl<H: NativeHostConfig> Measurement<'_, H> {
    /// Asks the host for the characters of the number `word` in `n`'s font that no table has yet, once for each.
    /// `false`: there is no such call, or no room for them. Then the word has to be measured.
    pub unsafe fn learn_number(&mut self, n: &Node, word: &str) -> bool {
        let (font, numeric) = (Font::of(n, self.dpr), crate::text_extras::inherited_font_variant_numeric(n));
        let text = {
            let mut fonts = self.fonts.borrow_mut();
            let Some(table) = fonts.number_table(font, numeric) else { return false };
            // A number before it brought all of these.
            if table.bound(word, 0.).is_some() {
                return true;
            }
            let Some(text) = table.question(word) else { return false };
            text
        };
        let advances = match bake_text::TextSystem::installed() {
            Some(backend) => Some(shaped_advances(&*backend, &text, &style(n, self.dpr).text, false)),
            None => shaping::word_advances(n, &text, &*self),
        };
        // Each character is one UTF-16 unit (`is_number`).
        let Some(advances) = advances.filter(|advances| advances.len() == text.chars().count()) else { return false };
        let mut fonts = self.fonts.borrow_mut();
        let Some(table) = fonts.number_table(font, numeric) else { return false };
        table.learn(&text, &advances);
        true
    }
}

/// The characters of prices and changes. A table learns all their pairs at once.
const START: &str = "0123456789$,.%+-";
/// The characters a table has room for. A full one keeps what it has.
const CAPACITY: usize = 64;
/// A number has at most this many characters outside of `START`: "12:30", "₩1,000", "1,234원", "1.2K".
const OTHERS: usize = 4;

/// Whether `word` has a digit and few enough characters whose width depends on nothing but the pairs they are in.
pub(super) fn is_number(word: &str) -> bool {
    let (mut digit, mut others) = (false, 0);
    word.chars().all(|c| {
        digit |= c.is_ascii_digit();
        others += usize::from(!START.contains(c));
        others <= OTHERS && matches!(c, '!'..='~' | '\u{A3}' | '\u{A5}' | '\u{20A0}'..='\u{20C0}' | '가'..='힣')
    }) && digit
}

/// One font at one size and one `font-variant-numeric`.
pub(super) struct NumberWidths {
    pub numeric: u8,
    chars: Vec<char>,
    /// The largest advance that was seen of each character.
    widest: [f32; CAPACITY],
    /// For each character, a bit for each one that was seen right after it.
    seen: [u64; CAPACITY],
}

impl NumberWidths {
    pub fn new(numeric: u8) -> Self {
        Self { numeric, chars: Vec::with_capacity(CAPACITY), widest: [0.; CAPACITY], seen: [0; CAPACITY] }
    }

    fn index(&self, c: char) -> Option<usize> {
        self.chars.iter().position(|&known| known == c)
    }

    /// The sum of the widest advances: `word` is no wider than this, before anyone rounds. `None`: it has a character or a
    /// pair that was not seen.
    pub fn bound(&self, word: &str, letter_spacing: f32) -> Option<f64> {
        let (mut width, mut before) = (0., None);
        for c in word.chars() {
            let at = self.index(c)?;
            if before.is_some_and(|before: usize| self.seen[before] & 1 << at == 0) {
                return None;
            }
            width += f64::from(self.widest[at]) + f64::from(letter_spacing);
            before = Some(at);
        }
        Some(width)
    }

    /// The text whose advances tell the width of `word` and of the numbers that may follow it: each new character
    /// beside itself and each one of `START`, and the word. `None`: there is no room for its characters.
    pub fn question(&self, word: &str) -> Option<String> {
        let mut new: Vec<char> = Vec::new();
        let start = START.chars().filter(|_| self.chars.is_empty());
        for c in start.chain(word.chars()) {
            if self.index(c).is_none() && !new.contains(&c) {
                new.push(c);
            }
        }
        if self.chars.len() + new.len() > CAPACITY {
            return None;
        }
        let mut text = String::new();
        for (at, &c) in new.iter().enumerate() {
            text.extend([c, c]);
            // The later ones of `START` have their own turn, which has this pair too.
            let before = new[..at].iter().filter(|c| START.contains(**c));
            for &other in before.chain(START.chars().filter(|&c| self.index(c).is_some()).collect::<Vec<_>>().iter()) {
                text.extend([other, c]);
            }
        }
        text.push_str(word);
        Some(text)
    }

    /// Takes the advances of `text`, one for each character.
    pub fn learn(&mut self, text: &str, advances: &[f32]) {
        let mut before: Option<usize> = None;
        for (c, &advance) in text.chars().zip(advances) {
            let at = self.index(c).unwrap_or_else(|| {
                self.chars.push(c);
                self.chars.len() - 1
            });
            self.widest[at] = self.widest[at].max(advance);
            if let Some(before) = before {
                self.seen[before] |= 1 << at;
            }
            before = Some(at);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A font with kerning: a "1" is 6px wide, but 4px before a "," and 8px before a "7". All others are 5px wide.
    fn advances(text: &str) -> Vec<f32> {
        let chars: Vec<char> = text.chars().collect();
        let advance = |at: usize| match (chars[at], chars.get(at + 1)) {
            ('1', Some(',')) => 4.,
            ('1', Some('7')) => 8.,
            ('1', _) => 6.,
            _ => 5.,
        };
        (0..chars.len()).map(advance).collect()
    }

    fn ask(table: &mut NumberWidths, word: &str) -> usize {
        let text = table.question(word).expect("there is room");
        table.learn(&text, &advances(&text));
        text.chars().count()
    }

    #[test]
    fn a_number_has_a_digit_and_few_other_characters() {
        for word in ["1", "$64,231.50", "-1.25%", "₩12,000", "1,234원", "12:30", "1.2K", "£5", "¥5", "1/2", "R0011"] {
            assert!(is_number(word), "{word}");
        }
        for word in ["", "원", "USD", "$", "abcde1", "R0011,bezezeve.com"] {
            assert!(!is_number(word), "{word}: no digit, or too many letters");
        }
        // Marks, joiners, an emoji, other scripts, a no-break space and the icon of a font.
        for c in ['\u{301}', '\u{200D}', '\u{FE0F}', '\u{20E3}', '😀', '٣', 'א', '३', '円', '\u{A0}', '\u{E001}', 'é'] {
            assert!(!is_number(&format!("1{c}")), "{c:?}");
        }
    }

    #[test]
    fn the_first_question_answers_for_all_prices_and_the_next_one_for_a_new_character() {
        let mut table = NumberWidths::new(0);
        assert_eq!(table.bound("1", 0.), None);
        // 16 characters: two of each, two more for each pair of them, and the word.
        assert_eq!(ask(&mut table, "$1.50"), 2 * 16 + 2 * (16 * 15 / 2) + 5);
        for before in START.chars() {
            for after in START.chars() {
                assert!(table.bound(&format!("{before}{after}"), 0.).is_some(), "{before}{after}");
            }
        }
        assert_eq!(table.bound("1K", 0.), None);
        assert_eq!(ask(&mut table, "1K"), 2 + 2 * 16 + 2);
        for c in START.chars() {
            assert!(table.bound(&format!("{c}K{c}KK"), 0.).is_some(), "{c}");
        }
    }

    #[test]
    fn a_new_pair_of_other_characters_is_asked_for() {
        let mut table = NumberWidths::new(0);
        ask(&mut table, "1a");
        ask(&mut table, "1b");
        assert_eq!(table.bound("1ab", 0.), None);
        // Nothing is new but the pair.
        assert_eq!(ask(&mut table, "1ab"), 3);
        assert!(table.bound("1ab", 0.).is_some());
        assert_eq!(table.bound("1ba", 0.), None);
    }

    #[test]
    fn a_bound_is_never_less_than_the_width() {
        let mut table = NumberWidths::new(0);
        ask(&mut table, "1");
        // The widest "1" is the one before a "7".
        assert_eq!(table.bound("17", 0.), Some(13.));
        assert_eq!(table.bound("1,1", 0.), Some(21.));
        assert_eq!(table.bound("1,1", 2.), Some(27.));
        for n in 0..5000 {
            let word = format!("${},{:03}", n * 7919 % 100, n * 31 % 1000);
            let width = f64::from(advances(&word).iter().sum::<f32>());
            assert!(width <= table.bound(&word, 0.).unwrap(), "{word}");
        }
        // The check sees a table that takes no account of pairs.
        let mut without = NumberWidths::new(0);
        without.learn("1", &[6.]);
        without.learn("7", &[5.]);
        without.seen = [u64::MAX; CAPACITY];
        assert!(f64::from(advances("17").iter().sum::<f32>()) > without.bound("17", 0.).unwrap());
    }

    #[test]
    fn a_full_table_keeps_what_it_has() {
        let mut table = NumberWidths::new(0);
        let other = |n: u32| char::from_u32(0xAC00 + n).unwrap();
        for n in 0..48 {
            ask(&mut table, &format!("1{}", other(n)));
        }
        assert_eq!(table.chars.len(), CAPACITY);
        assert_eq!(table.question(&format!("1{}", other(48))), None);
        for n in 0..48 {
            assert!(table.bound(&format!("7{0}5{0}", other(n)), 0.).is_some());
        }
    }
}
