//! PLANTED for the time rows of the kerning over a color (rules-kerning.md), never to land: about 10 % more time.
//! It is real work, not a loop that waits: some paragraphs are shaped by Android once more, with other words of the same
//! length. No word of them comes twice, so neither Android nor the core has it in a cache. iOS
//! measures no text this way: there each paragraph with texts inside waits 50 microseconds, as in the iOS rows before.
use super::{ParagraphState, RunDirection, shaping::shape_run};
use crate::doc::measurement::Measurement;
use bake_host::NativeHostConfig;
use std::cell::Cell;

/// Of 100 paragraphs so many are shaped once more: at their mount, and when they change. The trial of the planted side
/// says whether that is 7 to 13 % of the page. If not, only these two numbers change.
const SHARE: [usize; 2] = [15, 60];

thread_local! {
    /// The paragraphs so far, mounted and changed.
    static PARAGRAPHS: [Cell<usize>; 2] = const { [Cell::new(0), Cell::new(0)] };
    static WORDS: Cell<usize> = const { Cell::new(0) };
}

/// The words of the bench pages have the vowels a and e. These have others, so they are on no page.
fn other_words(text: &str) -> String {
    const CONSONANTS: &[u8] = b"cfhjlqrtwx";
    const VOWELS: &[u8] = b"iou";
    const ALL: usize = 30 * 30 * 30 * 30;
    let mut rest = 0;
    let mut letters = 0;
    text.chars()
        .map(|c| {
            if c == ' ' {
                letters = 0;
                return c;
            }
            if letters == 0 {
                let word = WORDS.get();
                WORDS.set(word + 1);
                rest = word * 7919 % ALL;
            }
            letters += 1;
            let from = if letters % 2 == 1 { CONSONANTS } else { VOWELS };
            let letter = from[rest % from.len()];
            rest /= from.len();
            letter as char
        })
        .collect()
}

pub(super) unsafe fn work(mount: bool, state: &ParagraphState, metrics: &Measurement<impl NativeHostConfig>) {
    let Some(shape) = metrics.run_advances else {
        let started = std::time::Instant::now();
        while started.elapsed().as_micros() < 50 {}
        return;
    };
    let kind = usize::from(!mount);
    let before = PARAGRAPHS.with(|all| all[kind].replace(all[kind].get() + 1));
    if before * SHARE[kind] / 100 == (before + 1) * SHARE[kind] / 100 {
        return;
    }
    for run in &state.runs {
        let text = other_words(&run.text);
        std::hint::black_box(shape_run(&*run.node, &text, RunDirection::One { rtl: false }, shape));
    }
}
