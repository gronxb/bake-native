//! The search for the end of each line of a paragraph: the last place where the line still fits its box.
//!
//! The places are searched by halving. Without more, each line of a long text starts with questions about half of what is
//! left, a quarter of it and so on, and each answer adds up all of it. [`Floor`] says how wide a part of the text is at
//! least, so the halvings that are far too wide are left out. The widest answer that counts is always asked for, so a
//! backend whose lines are much narrower than its advances gets the same lines as from the plain search.

use crate::letters::{char_at, extends};

#[cfg(test)]
thread_local! {
    /// Looks at a character, a break or a place of the [`Floor`], to check that the work grows with the text only.
    pub(crate) static STEPS: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

fn step() {
    #[cfg(test)]
    STEPS.set(STEPS.get() + 1);
}

/// With fewer places for the end of a line, or letters in a word, the plain search is as fast.
const MANY: usize = 32;

/// With fewer lines left, the plain search takes less time than making the [`Floor`]: each line asks about all that is left
/// once, and the floor costs as much as some tens of such questions. The tests below take less, to need no long texts.
const MANY_LINES: u64 = if cfg!(test) { 24 } else { 96 };

/// How much wider than its box a line must be at least before it is not asked about: more than all rounding, px.
const MARGIN: f64 = 4.0;

/// The part of the advance of the unit at `i` that a line has for sure, in a text that the platform shapes again for it. The
/// search halves it once more. `tests/chromium_corpus.rs` of `bake-text-windows` and `LineWidthTests.swift` hold the platforms to it.
pub fn advance_share(text: &[u16], i: usize) -> f64 {
    let joined = i > 0 && text[i - 1] == ZWJ;
    let c = match text[i] {
        // Latin, Greek, Cyrillic, ideographs and Hangul, without a mark among them.
        0..=0x02FF | 0x0370..=0x0482 | 0x048A..=0x058F | 0x3400..=0x9FFF | 0xAC00..=0xD7A3 if !joined => return 1.0,
        // The letters of Hebrew and Arabic, without a mark among them: the last case below.
        0x05D0..=0x05EA | 0x0620..=0x064A | 0x0671..=0x06D3 if !joined => return 0.5,
        _ => char_at(text, i),
    };
    // The parts of an emoji can each have an advance, and become one picture: only the first one counts.
    if joined || extends(c) {
        return 0.0;
    }
    match c {
        // One half of a flag.
        0x1F1E6..=0x1F1FF => 0.5,
        0..=0x058F | 0x10A0..=0x115F | 0x1E00..=0xA4CF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFE10..=0xFE4F | 0xFF00..=0xFFFF
        | 0x1F000..=0x3FFFF => 1.0,
        // A script whose letters can change with the ones beside them. Core Text draws the word "الله" alone in 0.59 of its
        // advances in a sentence, and its last letter in 0.2.
        _ => 0.5,
    }
}

const ZWJ: u16 = 0x200D;

/// How wide the parts of a text are at least.
pub(crate) struct Floor {
    /// By UTF-16 offset: the sum of what is before it, and the least sum at it or after it.
    sums: Vec<[f64; 2]>,
    /// Something in the text makes a line narrower. Then a longer line can be the narrower one.
    narrows: bool,
}

impl Floor {
    /// `at`: for each offset from 0 to `length`, in this order, how much the unit there adds to a line at least (nothing at
    /// `length`), and what stands before it and makes a line narrower that has it, or that ends there (0 or less).
    pub fn new(length: usize, mut at: impl FnMut(usize) -> (f64, f64)) -> Floor {
        let (mut sum, mut narrows) = (0.0, false);
        let mut sums: Vec<[f64; 2]> = (0..=length)
            .map(|k| {
                step();
                let (gain, below) = at(k);
                let here = [sum, sum + below];
                sum += gain + below;
                narrows |= gain < 0.0 || below < 0.0;
                here
            })
            .collect();
        let mut least = f64::INFINITY;
        for [_, at] in sums.iter_mut().rev() {
            least = least.min(*at);
            *at = least;
        }
        Floor { sums, narrows }
    }

    /// The line `start..end` and every longer one does not fit a box of this width or a narrower one.
    fn too_wide_for(&self, start: usize, end: usize) -> f64 {
        step();
        self.sums[end][1] - self.sums[start][0] - MARGIN
    }
}

/// Where a word may be cut, from the start of the text to its end.
pub(crate) type Cuts<'a> = &'a dyn Fn() -> &'a [u32];

/// The part of `cuts` inside `start..end`.
fn inside(cuts: &[u32], start: usize, end: usize) -> &[u32] {
    &cuts[cuts.partition_point(|&i| i as usize <= start)..cuts.partition_point(|&i| (i as usize) < end)]
}

/// The last of `count` places where `fits`, by halving.
fn halve(count: usize, mut fits: impl FnMut(usize) -> bool) -> Option<usize> {
    let (mut lo, mut hi) = (0, count);
    while lo < hi {
        let mid = (lo + hi) / 2;
        if fits(mid) { lo = mid + 1 } else { hi = mid }
    }
    lo.checked_sub(1)
}

/// One pass over a paragraph, for a box of one width. It only goes forward.
pub(crate) struct LineSearch<'a> {
    text: &'a [u16],
    room: f64,
    make_floor: &'a dyn Fn() -> Floor,
    floor: Option<Floor>,
    /// How many lines there are before this one.
    lines: u64,
    /// A line fitted that the floor calls too wide: from here on only the plain search.
    surprised: bool,
    /// After the next line feed, or the end of the text.
    hard_end: usize,
    /// The soft breaks after the start of the line: the index of the first one, and of the first one not before `hard_end`.
    breaks: (usize, usize),
    /// See [`LineSearch::holds_below`].
    below: f64,
}

impl<'a> LineSearch<'a> {
    /// `make_floor` is called for a text with many lines only.
    pub fn new(text: &'a [u16], room: f64, make_floor: &'a dyn Fn() -> Floor) -> LineSearch<'a> {
        LineSearch { text, room, make_floor, floor: None, lines: 0, surprised: false, hard_end: 0, breaks: (0, 0), below: f64::INFINITY }
    }

    /// Where the line that starts at `start` ends at the latest: after the next line feed, or at the end of the text.
    #[inline]
    pub fn hard_end(&mut self, start: usize) -> usize {
        if self.hard_end <= start {
            self.hard_end = self.text[start..].iter().inspect(|_| step()).position(|&c| c == 0x0A).map_or(self.text.len(), |i| start + i + 1);
        }
        self.hard_end
    }

    /// The width below which the places that were not asked about are too wide as well. Only a text with something that
    /// makes it narrower has one: in every other text they are wider than the places that were asked about.
    pub fn holds_below(&self) -> f64 {
        self.below
    }

    /// The end of the line that starts at `start`: the last of the soft `breaks` and the hard end where `fits`. When none
    /// does, the last of `cuts` in the first word, or the first one when none of them fits either. Without a cut it is
    /// the end of that word. `fits` gets the end of a line, and whether it is one of `cuts`.
    #[inline]
    pub fn line(&mut self, start: usize, breaks: &[usize], cuts: Option<Cuts<'_>>, mut fits: impl FnMut(usize, bool) -> bool) -> usize {
        let old_hard_end = self.hard_end;
        let hard_end = self.hard_end(start);
        let (mut first, mut last) = self.breaks;
        while first < breaks.len() && breaks[first] <= start {
            step();
            first += 1;
        }
        if hard_end != old_hard_end {
            last = first;
        }
        last = last.max(first);
        while last < breaks.len() && breaks[last] < hard_end {
            step();
            last += 1;
        }
        self.breaks = (first, last);
        let count = last - first + 1;
        let end = |i: usize| if first + i < last { breaks[first + i] } else { hard_end };
        let word_end = end(0);
        if self.floor.is_some() || self.pays(start, hard_end, count, cuts.is_some() && word_end - start >= MANY) {
            return self.line_above_floor(start, count, end, cuts, &mut fits);
        }
        if let Some(i) = halve(count, |i| fits(end(i), false)) {
            return end(i);
        }
        let Some(cuts) = cuts else { return word_end };
        let cuts = inside(cuts(), start, word_end);
        let cut = halve(cuts.len(), |i| fits(cuts[i] as usize, true));
        cuts.get(cut.unwrap_or(0)).map_or(word_end, |&i| i as usize)
    }

    /// Whether the [`Floor`] saves more than it costs: when there are many places to search, and many lines are left up to the
    /// hard end. They are taken to be as long as those before.
    #[inline]
    fn pays(&mut self, start: usize, hard_end: usize, count: usize, long_word: bool) -> bool {
        let lines = self.lines;
        self.lines += 1;
        (count >= MANY || long_word) && (hard_end - start) as u64 * lines > MANY_LINES * start as u64
    }

    /// [`LineSearch::line`] with the [`Floor`]: the same answer with fewer questions. `end`: the `count` places after the cuts.
    #[inline(never)]
    fn line_above_floor(
        &mut self,
        start: usize,
        count: usize,
        end: impl Fn(usize) -> usize,
        cuts: Option<Cuts<'_>>,
        fits: &mut dyn FnMut(usize, bool) -> bool,
    ) -> usize {
        if self.floor.is_none() {
            self.floor = Some((self.make_floor)());
        }
        let word_end = end(0);
        let long_word = cuts.filter(|_| word_end - start >= MANY);
        // No question about the whole of a long word for each of its lines.
        if let Some(cuts) = long_word
            && let Some(bound) = self.too_wide(start, word_end)
        {
            let cuts = inside(cuts(), start, word_end);
            if let Some(far) = self.far(start, cuts.len(), |i| cuts[i] as usize) {
                if !fits(cuts[far] as usize, true) {
                    self.skip(bound);
                    return cuts[halve(far, |i| fits(cuts[i] as usize, true)).unwrap_or(0)] as usize;
                }
                self.surprised = true;
            }
        }
        if let Some(i) = self.last_fit(start, count, &end, |end| fits(end, false)) {
            return end(i);
        }
        let Some(cuts) = cuts else { return word_end };
        let cuts = inside(cuts(), start, word_end);
        let cut = self.last_fit(start, cuts.len(), |i| cuts[i] as usize, |end| fits(end, true));
        cuts.get(cut.unwrap_or(0)).map_or(word_end, |&i| i as usize)
    }

    fn last_fit(&mut self, start: usize, count: usize, end: impl Fn(usize) -> usize, mut fits: impl FnMut(usize) -> bool) -> Option<usize> {
        let mut left = count;
        if let Some(far) = self.far(start, count, &end) {
            if fits(end(far)) { self.surprised = true } else { left = far }
        }
        halve(left, |i| fits(end(i)))
    }

    /// The last place that [`halve`] asks about before it comes to one that can fit, when it asks about others before it.
    fn far(&mut self, start: usize, count: usize, end: impl Fn(usize) -> usize) -> Option<usize> {
        // As long as no place fits, the one it asks about in turn `n` is `count >> n`.
        let mut turn = usize::BITS - count.leading_zeros();
        while turn > 1 && self.too_wide(start, end(count >> turn)).is_none() {
            turn -= 1;
        }
        if turn < 2 {
            return None;
        }
        let bound = self.too_wide(start, end(count >> (turn - 1)))?;
        self.skip(bound);
        Some(count >> turn)
    }

    /// Whether the line surely does not fit, and up to which width of the box that holds.
    fn too_wide(&self, start: usize, end: usize) -> Option<f64> {
        let floor = self.floor.as_ref().filter(|_| !self.surprised)?;
        Some(floor.too_wide_for(start, end)).filter(|&bound| bound > self.room)
    }

    fn skip(&mut self, bound: f64) {
        if self.floor.as_ref().is_some_and(|floor| floor.narrows) {
            self.below = self.below.min(bound);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A paragraph of units with an advance each. A line feed is a unit without one.
    struct Text {
        units: Vec<u16>,
        advances: Vec<f64>,
        breaks: Vec<usize>,
        cuts: Option<Vec<u32>>,
    }

    /// What a backend says about `start..end`, from the sum of the advances.
    type Answer = fn(usize, usize, f64) -> f64;

    #[derive(Debug, Default, PartialEq)]
    struct Pass {
        ends: Vec<usize>,
        /// Each question: start, end, and whether it was about a cut.
        asked: Vec<(usize, usize, bool)>,
        /// The narrowest line that did not fit.
        rejected: f64,
    }

    impl Text {
        fn width(&self, start: usize, end: usize, answer: Answer) -> f64 {
            answer(start, end, self.advances[start..end].iter().sum())
        }

        fn lines(&self, room: f64, answer: Answer) -> Pass {
            let floor = || Floor::new(self.units.len(), |i| (self.advances.get(i).map_or(0.0, |&a| if a > 0.0 { a / 2.0 } else { a }), 0.0));
            let mut search = LineSearch::new(&self.units, room, &floor);
            let mut pass = Pass { rejected: f64::INFINITY, ..Default::default() };
            let (mut start, cuts) = (0, || self.cuts.as_deref().unwrap_or_default());
            while start < self.units.len() {
                let end = search.line(start, &self.breaks, if self.cuts.is_some() { Some(&cuts) } else { None }, |end, cut| {
                    pass.ask(self, start, end, cut, room, answer)
                });
                pass.ends.push(end);
                start = end;
            }
            pass.rejected = pass.rejected.min(search.holds_below());
            pass
        }

        /// The same by the rule: among all ends up to the line feed the plain halving, then among the cuts of the word.
        fn plain_lines(&self, room: f64, answer: Answer) -> Pass {
            let mut pass = Pass { rejected: f64::INFINITY, ..Default::default() };
            let mut start = 0;
            while start < self.units.len() {
                let hard_end = (start..self.units.len()).find(|&i| self.units[i] == 0x0A).map_or(self.units.len(), |i| i + 1);
                let mut ends: Vec<usize> = self.breaks.iter().copied().filter(|&i| i > start && i < hard_end).collect();
                ends.push(hard_end);
                let mut search = |ends: &[usize], cut: bool| {
                    let (mut left, mut found) = (ends, None);
                    while !left.is_empty() {
                        let (before, rest) = left.split_at(left.len() / 2);
                        if pass.ask(self, start, rest[0], cut, room, answer) { (found, left) = (Some(rest[0]), &rest[1..]) } else { left = before }
                    }
                    found
                };
                let end = search(&ends, false).unwrap_or_else(|| {
                    let inside = |&&i: &&u32| i as usize > start && (i as usize) < ends[0];
                    let cuts: Vec<usize> = self.cuts.iter().flatten().filter(inside).map(|&i| i as usize).collect();
                    search(&cuts, true).or(cuts.first().copied()).unwrap_or(ends[0])
                });
                pass.ends.push(end);
                start = end;
            }
            pass
        }
    }

    impl Pass {
        fn ask(&mut self, text: &Text, start: usize, end: usize, cut: bool, room: f64, answer: Answer) -> bool {
            let width = text.width(start, end, answer);
            self.asked.push((start, end, cut));
            if width > room {
                self.rejected = self.rejected.min(width);
            }
            width <= room
        }
    }

    struct Random(u32);

    impl Random {
        fn below(&mut self, end: usize) -> usize {
            self.0 = self.0.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            ((u64::from(self.0 >> 4) * end as u64) >> 28) as usize
        }
        fn text(&mut self, narrows: bool) -> Text {
            let most = [8, 400, 400][self.below(3)];
            let length = 1 + self.below(most);
            let (feeds, breaks) = ([0, 0, 2][self.below(3)], [0, 1, 20, 90][self.below(4)]);
            let units: Vec<u16> = (0..length).map(|_| if self.below(100) < feeds { 0x0A } else { 0x61 }).collect();
            let advance = |random: &mut Random| match random.below(10) {
                0..3 if narrows => -(random.below(300) as f64) / 32.0,
                0 => 0.0,
                _ => 1.0 + random.below(300) as f64 / 32.0,
            };
            Text {
                advances: units.iter().map(|&c| if c == 0x0A { 0.0 } else { advance(self) }).collect(),
                breaks: (1..length).filter(|&i| units[i] != 0x0A && self.below(100) < breaks).collect(),
                cuts: (self.below(2) == 0).then(|| (1..length as u32).filter(|_| self.below(10) < 9).collect()),
                units,
            }
        }
    }

    const SUM: Answer = |_, _, sum| sum;
    /// As a backend that shapes each line again: another letter at each end, and ligatures. Never half as wide or less.
    const SHAPED_AGAIN: Answer = |start, end, sum| if sum > 0.0 { sum * (0.52 + ((start * 7 + end * 13) % 31) as f64 / 62.0) } else { sum };
    /// No font does this.
    const THIRD: Answer = |_, _, sum| if sum > 0.0 { sum / 3.0 } else { sum };

    #[test]
    fn it_finds_the_lines_of_the_plain_search_with_fewer_questions() {
        let mut random = Random(1731);
        let (mut questions, mut plain_questions) = (0, 0);
        for case in 0..6_000 {
            let text = random.text(case % 2 == 0);
            let room = [0.0, random.below(30) as f64, random.below(300) as f64, 1e5][random.below(4)];
            for answer in [SUM, SHAPED_AGAIN] {
                let (found, plain) = (text.lines(room, answer), text.plain_lines(room, answer));
                assert_eq!(found.ends, plain.ends, "case {case} in {room}");
                let mut left = plain.asked.iter();
                assert!(found.asked.iter().all(|asked| left.any(|a| a == asked)), "case {case} in {room}: a question that the plain search has not");
                questions += found.asked.len();
                plain_questions += plain.asked.len();
            }
        }
        println!("Questions: {plain_questions} in the plain search, {questions} now");
        assert!(questions < plain_questions);
    }

    #[test]
    fn a_backend_with_very_narrow_lines_costs_one_more_question_at_most() {
        let mut random = Random(7);
        let mut more = 0;
        for case in 0..6_000 {
            let text = random.text(false);
            let room = [random.below(30) as f64, random.below(300) as f64][random.below(2)];
            let (found, plain) = (text.lines(room, THIRD), text.plain_lines(room, THIRD));
            assert_eq!(found.ends, plain.ends, "case {case} in {room}");
            assert!(found.asked.len() <= plain.asked.len() + 1, "case {case} in {room}");
            more += usize::from(found.asked.len() > plain.asked.len());
        }
        println!("One question more in {more} of 6000 texts");
        assert!(more > 0, "SETUP: no text with a surprise");
    }

    #[test]
    fn the_lines_hold_up_to_the_narrowest_line_that_did_not_fit() {
        let mut random = Random(11);
        let mut bounded = 0;
        for case in 0..6_000 {
            let text = random.text(case % 2 == 0);
            let room = random.below(300) as f64;
            let found = text.lines(room, SUM);
            bounded += usize::from(found.rejected < text.plain_lines(room, SUM).rejected);
            if case % 2 == 1 {
                assert_eq!(found.rejected, text.plain_lines(room, SUM).rejected, "case {case}: an ordinary text holds as long as before");
            }
            let wider = found.rejected.min(1e5).next_down();
            assert!(wider >= room);
            for room in [wider, room + (wider - room) * random.below(100) as f64 / 100.0] {
                assert_eq!(text.plain_lines(room, SUM).ends, found.ends, "case {case} in {room}");
            }
        }
        println!("Held for fewer widths in {bounded} of 6000 texts");
    }

    #[test]
    fn the_lines_hold_only_up_to_a_place_that_was_left_out() {
        // The last wide letter has narrowing ones after it. The line with half of them has 811 px and is not asked about for a
        // narrow box, the one without them has 1000 px and is.
        let advances: Vec<f64> = (0..240).map(|i| if i < 200 { 1000.0 } else { -9.0 }).collect();
        let text = Text { units: vec![0x61; 240], advances, breaks: (1..240).collect(), cuts: None };
        let found = text.lines(100.0, SUM);
        assert_eq!(found.ends, text.plain_lines(100.0, SUM).ends);
        assert_ne!(found.ends, text.plain_lines(900.0, SUM).ends, "SETUP: a wider box has other lines");
        assert!(!found.asked.contains(&(199, 221, false)), "SETUP: the place was asked about");
        assert_eq!(found.ends, text.plain_lines(found.rejected.next_down(), SUM).ends, "said to hold below {} px", found.rejected);
    }

    #[test]
    fn the_work_grows_with_the_text_only() {
        let words = |units: usize| Text {
            units: vec![0x61; units],
            advances: vec![7.0; units],
            breaks: (1..units).filter(|i| i % 6 == 0).collect(),
            cuts: None,
        };
        let one_word = |units: usize| Text { breaks: vec![], cuts: Some((1..units as u32).collect()), ..words(units) };
        let every_letter = |units: usize| Text { breaks: (1..units).collect(), ..words(units) };
        let short_lines = |units: usize| Text { units: (0..units).map(|i| if i % 20 == 19 { 0x0A } else { 0x61 }).collect(), ..words(units) };
        for (name, text) in [
            ("words", &words as &dyn Fn(usize) -> Text),
            ("one word", &one_word),
            ("a break at every letter", &every_letter),
            ("line feeds", &short_lines),
        ] {
            for room in [0.0, 100.0, 300.0] {
                let work = [2000, 4000, 8000].map(|units| {
                    let text = text(units);
                    STEPS.set(0);
                    let pass = text.lines(room, SUM);
                    (STEPS.get(), pass.asked.iter().map(|(start, end, _)| end - start).sum::<usize>())
                });
                println!("{name}, {room} px: steps and letters measured {work:?}");
                for pair in work.windows(2) {
                    let [(steps, letters), (twice_steps, twice_letters)] = [pair[0], pair[1]];
                    // Each line looks at a few places of the floor more when the text is twice as long.
                    assert!(twice_steps <= steps * 9 / 4 && twice_letters <= letters * 9 / 4, "{name}, {room} px: {work:?}");
                }
            }
        }
    }
}
