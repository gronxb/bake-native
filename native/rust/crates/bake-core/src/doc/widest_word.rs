//! The widest of the words that may be wider than their box, with as few questions to the host as possible (#1498).
//!
//! Many words are asked for at once, one on each line of a text that is as wide as its widest line. That answer only proves
//! that all of them fit. A word counts as wide only when it was asked for alone.

/// A text with no more words than this asks for each one alone.
const ALONE: usize = 8;

/// A word and the most that it can be wide.
pub(super) type Word<'a> = (f64, &'a str);

/// How many times the size of its font (or "W") a character is wide at most. `None`: only a measure tells.
pub(super) fn widest_ems(c: char) -> Option<f64> {
    match c {
        '!'..='~' => Some(1.),
        // Latin, Greek, Cyrillic and their marks; dashes, quotes and "…"; joined emoji.
        '\u{A1}'..='\u{52F}' | '\u{2010}'..='\u{2027}' | '\u{200D}' | '\u{FE0F}' | '\u{1F000}'..='\u{1FAFF}'
        // Kana, ideographs, Hangul and full-width forms.
        | '\u{3001}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{AC00}'..='\u{D7A3}'
        | '\u{F900}'..='\u{FAFF}' | '\u{FF01}'..='\u{FF60}' => Some(2.),
        _ => None,
    }
}

/// Whether `word` is as wide on a line of its own as in a text of its own. Only words without a bound are worth it. An icon
/// (private use) picks the font of the whole text on Android, and a control character can end a line.
fn can_join(word: &str) -> bool {
    word.chars().any(|c| widest_ems(c).is_none())
        && !word.chars().any(|c| {
            c.is_control() || matches!(c, '\u{2028}' | '\u{2029}' | '\u{E000}'..='\u{F8FF}' | '\u{F0000}'..='\u{10FFFF}')
        })
}

/// The width of the widest of `words`, or `None` when all of them fit in `room`. `joins`: words may be asked for together.
/// `ask(text, lines)` gives the width of a text on so many lines at most, 0 for any number. `most(answer, letters)`: the most
/// that a word can be wide which the host answered for among others, with so many letters at most.
pub(super) fn widest_word(
    mut words: Vec<Word<'_>>, room: f64, joins: bool, most: impl Fn(f32, usize) -> f64, mut ask: impl FnMut(&str, u8) -> f32,
) -> Option<f32> {
    let joins = joins && words.len() > ALONE;
    let joined = |word: &str| joins && can_join(word);
    words.sort_unstable_by(|a, b| {
        joined(b.1).cmp(&joined(a.1)).then_with(|| b.0.total_cmp(&a.0)).then_with(|| a.1.cmp(b.1))
    });
    words.dedup();
    let (together, _) = words.split_at(words.partition_point(|word| joined(word.1)));
    let (mut widest, mut asked) = (0_f32, 0);
    if together.len() > ALONE {
        asked = together.len();
        if ask_for(together, &most, &mut ask).0 > room {
            widest = widest_of(together, &most, &mut ask);
        }
    }
    let known_to_fit = asked > 0 && widest == 0.;
    // The one that can be widest first, until none is left that can be wider than an answer.
    for &(bound, word) in &words[asked..] {
        if bound <= f64::from(widest) {
            break;
        }
        widest = widest.max(ask(word, 1));
    }
    (!known_to_fit || f64::from(widest) > room).then_some(widest)
}

/// The most that one of `words` can be wide, and the answer when it is one word: that is exact.
fn ask_for(words: &[Word<'_>], most: &impl Fn(f32, usize) -> f64, ask: &mut impl FnMut(&str, u8) -> f32) -> (f64, f32) {
    if let [(_, word)] = words {
        let answer = ask(word, 1);
        return (answer.into(), answer);
    }
    let mut text = String::with_capacity(words.iter().map(|(_, word)| word.len() + 1).sum());
    for (_, word) in words {
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(word);
    }
    let letters = words.iter().map(|(_, word)| word.chars().count()).max().unwrap_or(0);
    (most(ask(&text, 0), letters), 0.)
}

/// The width of the widest of two or more words. Goes on with the half that can be wider, down to one word: two questions
/// for each halving. After that only a word that can be wider than this one is asked for, alone.
///
/// So `n` words need at most 1 + 2 * ceil(log2 n) + (n - 2) questions with the first one for all: 133 for 120 words. Every word
/// is as wide then, or the host says too much about several words.
fn widest_of(mut words: &[Word<'_>], most: &impl Fn(f32, usize) -> f64, ask: &mut impl FnMut(&str, u8) -> f32) -> f32 {
    let mut widest = 0_f32;
    let mut left = Vec::new();
    while words.len() > 1 {
        let (first, second) = words.split_at(words.len().div_ceil(2));
        let (one, other) = (ask_for(first, most, ask), ask_for(second, most, ask));
        widest = widest.max(one.1).max(other.1);
        if one.0 >= other.0 {
            left.push((other.0, second));
            words = first;
        } else {
            left.push((one.0, first));
            words = second;
        }
    }
    for (bound, words) in left {
        if bound > f64::from(widest) {
            for (_, word) in words {
                widest = widest.max(ask(word, 1));
            }
        }
    }
    widest
}

#[cfg(test)]
mod tests {
    use super::{ALONE, Word, can_join, widest_ems, widest_word};
    use std::collections::HashMap;

    /// The rounding of a host, 1/64 px, is all that a line can differ by.
    const UNIT: f64 = 1. / 64.;
    fn most(answer: f32, _: usize) -> f64 {
        f64::from(answer) + UNIT
    }

    /// `count` different Arabic words, and for each one in five a Latin one.
    fn words(count: usize) -> Vec<String> {
        let letters: Vec<char> = "بتجحدرسصطعفقكلمن".chars().collect();
        (0..count)
            .map(|n| match n % 6 {
                5 => format!("word{n}"),
                _ => (0..4).map(|at| letters[(n >> (4 * at)) % 16]).chain(['ا']).collect(),
            })
            .collect()
    }

    struct Host { widths: HashMap<String, f32>, questions: Vec<usize>, narrower: f32 }
    impl Host {
        /// A line of several can come out `narrower` than the same word alone.
        fn ask(&mut self, text: &str) -> f32 {
            let lines = text.split('\n').count();
            self.questions.push(lines);
            let widest = text.split('\n').map(|word| self.widths[word]).fold(0., f32::max);
            if lines > 1 { widest - self.narrower } else { widest }
        }
    }

    /// Against the plain rule: ask for every word alone. With random widths, boxes, repeated words and many equal widths.
    #[test]
    fn joined_questions_give_the_answer_of_single_ones() {
        let mut seed = 0x1498_u64;
        let mut random = |below: usize| {
            seed = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) as usize % below
        };
        let (mut fit, mut wide, mut trusted) = (0, 0, 0);
        for _ in 0..20_000 {
            let texts = words(1 + random(140));
            let steps = [3, 40, 6400][random(3)];
            let widths: HashMap<_, _> = texts.iter().map(|word| (word.clone(), 64. + random(steps) as f32 / 64.)).collect();
            let room = 64. + random(steps + 2) as f32 / 64.;
            let mut found: Vec<Word> = texts.iter()
                .map(|word| (if word.is_ascii() { f64::from(widths[word]) + random(3) as f64 } else { f64::INFINITY }, word.as_str()))
                .collect();
            found.extend_from_within(..random(found.len()));
            let expected = widths.values().copied().fold(0., f32::max);
            let narrower = random(2) as f32 / 64.;
            let mut host = Host { widths, questions: Vec::new(), narrower };
            let all = host.ask(&texts.join("\n"));
            let answer = widest_word(found, room.into(), true, most, |text, _| host.ask(text));
            match answer {
                None => { fit += 1; assert!(expected <= room, "a word of {expected}px fits in {room}px") }
                Some(widest) => { wide += u32::from(widest > room); assert_eq!(widest, expected) }
            }
            // The check sees a joined answer that is taken as "too wide" as it is.
            trusted += u32::from((most(all, 0) > room.into()) != (expected > room));
        }
        assert!(fit > 1000 && wide > 1000 && trusted > 100, "{fit} fit, {wide} are too wide, {trusted}");
    }

    fn questions(widths: impl Fn(usize) -> f32, room: f64, joins: bool) -> Vec<usize> {
        let mut texts: Vec<String> = words(144).into_iter().filter(|word| !word.is_ascii()).collect();
        texts.sort_unstable();
        assert_eq!(texts.len(), 120);
        let mut host = Host {
            widths: texts.iter().enumerate().map(|(n, word)| (word.clone(), widths(n))).collect(),
            questions: Vec::new(), narrower: 0.,
        };
        let found = texts.iter().map(|word| (f64::INFINITY, word.as_str())).collect();
        widest_word(found, room, joins, most, |text, _| host.ask(text));
        host.questions
    }

    #[test]
    fn how_many_questions_120_words_need() {
        assert_eq!(questions(|_| 40., 280., true), [120], "all fit");
        assert_eq!(questions(|n| if n == 0 { 300. } else { 40. }, 280., true).len(), 1 + 2 * 7, "one is too wide");
        // The worst: every word is too wide, and all are as wide.
        let worst = questions(|_| 300., 280., true);
        assert_eq!((worst.len(), worst.iter().filter(|&&lines| lines == 1).count()), (1 + 2 * 7 + 118, 120));
        assert_eq!(questions(|_| 40., 280., false).len(), 120, "with letter spacing");
    }

    #[test]
    fn only_words_without_a_bound_are_joined() {
        for word in ["ب", "א", "ก", "कि", "a\u{A0}b", "\u{FDFD}"] {
            assert!(can_join(word), "{word}");
        }
        for word in ["a", "$1,234.56", "한국", "カナ", "\u{1F600}", "ب\u{E001}", "\u{F0000}", "ب\t", "ب\u{2028}"] {
            assert!(!can_join(word), "{word:?}");
        }
        assert_eq!([widest_ems('a'), widest_ems('한'), widest_ems('ب')], [Some(1.), Some(2.), None]);
    }

    #[test]
    fn a_text_of_few_words_asks_for_each_alone() {
        let texts = words(ALONE);
        let found = texts.iter().map(|word| (f64::INFINITY, word.as_str())).collect();
        let mut lines = Vec::new();
        widest_word(found, 280., true, most, |text, _| { lines.push(text.split('\n').count()); 40. });
        assert_eq!(lines, [1; ALONE]);
    }
}
