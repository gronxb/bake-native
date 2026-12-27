//! Histories of a hidden box: something in it changes in the commit that hides it or later, then a class that a rule for
//! something else tests, and the box shows again. In `random` these come in this order only by chance.
use crate::screen_model::{CLASSES, Kind, LABELS, NUMBERS, RANDOM_STYLES, Step, TEXTS, picker};

const GONE: usize = 10;
const DISPLAY_NONE: usize = 10;
/// The classes that a rule for another element tests: `.open .leaf`, `.lead + .leaf`, `.head > :first-child`.
const TESTED: [usize; 4] = [0, 20, 21, 22];

/// 1 > 2 > 3 are boxes. 4 and 5 are texts in the last one, 6 is a paragraph beside it with the texts 7 and 8, and 9 is a
/// text after all of them.
pub fn hidden(seed: u64, rounds: usize) -> Vec<Step> {
    let mut pick = picker(seed);
    let tree = [
        (1, Kind::View, 0), (2, Kind::View, 1), (3, Kind::View, 2), (4, Kind::Text, 3), (5, Kind::Text, 3),
        (6, Kind::Paragraph, 2), (7, Kind::Text, 6), (8, Kind::Text, 6), (9, Kind::Text, 0),
    ];
    let mut history: Vec<_> = tree.map(|(id, kind, parent)| {
        Step::Create { id, kind, parent, at: 9, class: TESTED[pick(4)], text: pick(TEXTS.len()) }
    }).into();
    history.extend([4, 5, 7, 8].map(|node| Step::Class { node, class: 0, leaf: true }));
    history.push(Step::Commit);
    for _ in 0..rounds {
        // Most often a box around the others.
        let box_ = [1, 1, 2, 2, 3, 4, 6, 7][pick(8)];
        let by_style = pick(2) == 0;
        let any = |pick: &mut dyn FnMut(usize) -> usize| {
            let node = 1 + pick(9);
            match pick(8) {
                0 => Step::Style { node, style: pick(RANDOM_STYLES) },
                1 => Step::Number { node, number: pick(NUMBERS.len()) },
                2 => Step::Label { node, label: pick(LABELS.len()) },
                3 => Step::Press { node, on: pick(2) == 0 },
                4 => Step::Class { node, class: pick(CLASSES.len()), leaf: pick(2) == 0 },
                _ => Step::Text { node: [4, 5, 7, 8][pick(4)], text: pick(TEXTS.len()) },
            }
        };
        let tested = |pick: &mut dyn FnMut(usize) -> usize| {
            Step::Class { node: [2, 3, 3, 4, 7][pick(5)], class: TESTED[pick(4)], leaf: pick(2) == 0 }
        };
        let turn = |hide: bool, class: usize| match (by_style, hide) {
            (true, _) => Step::Style { node: box_, style: if hide { DISPLAY_NONE } else { 0 } },
            (false, true) => Step::Class { node: box_, class: GONE, leaf: false },
            (false, false) => Step::Class { node: box_, class, leaf: box_ == 4 || box_ == 7 },
        };
        if pick(2) == 0 { history.push(any(&mut pick)) }
        history.extend([turn(true, 0), Step::Commit]);
        for _ in 0..pick(3) {
            history.push(if pick(2) == 0 { any(&mut pick) } else { tested(&mut pick) });
            history.push(Step::Commit);
        }
        if pick(2) == 0 { history.push(tested(&mut pick)) }
        let class = TESTED[pick(4)];
        history.extend([turn(false, class), Step::Commit]);
        // Also what was not seen while it was hidden shows late.
        if pick(2) == 0 { history.extend([tested(&mut pick), Step::Commit]) }
    }
    history
}
