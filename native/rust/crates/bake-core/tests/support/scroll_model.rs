//! Where the offsets of a page stand (CSSOM View): the model of the scrolling steps, and histories with many of them.
//! It gets the scroll range of each box from a new document, and never the offset that it has to have.
use crate::screen_model::{Kind, Page, Step, picker};
use std::collections::BTreeMap;

/// Boxes and contents, as places in `STYLES`. The last box is no scroller when it is a view.
const BOXES: [usize; 4] = [26, 27, 28, 29];
const CONTENTS: [usize; 4] = [30, 31, 32, 33];
/// The right-to-left one of `SETTINGS`.
const RTL: usize = 3;
/// How many places `Offsets::place` knows.
pub const PLACES: usize = 6;

#[derive(Clone, Copy, Default)]
struct Offset {
    at: (f32, f32),
    /// The range when it was last shown as a scroller.
    range: Option<(f32, f32)>,
    away: bool,
}

/// The offsets of all scrollers. A box that is hidden, or that does not scroll for a while, keeps its own.
pub struct Offsets {
    all: BTreeMap<usize, Offset>,
    asked: Option<(usize, (f32, f32))>,
    scale: f32,
    rtl: bool,
    /// What the histories reached.
    pub seen: BTreeMap<&'static str, u32>,
}

/// The offset of one axis after its range went from `old` to `new`. An offset outside is the overscroll of the host.
/// A host rounds the end to device pixels, so up to `pixel` past it counts as the end. As long as the range stays, the
/// offset past it may stay too, or be the end: the only place where the document has a choice.
fn after(offset: f32, old: f32, new: f32, pixel: f32, now: f32) -> f32 {
    if !(0.0..=old + pixel).contains(&offset) || (old == new && now == offset) { offset } else { offset.min(new) }
}

impl Offsets {
    pub fn new() -> Self {
        Self { all: BTreeMap::new(), asked: None, scale: 1., rtl: false, seen: BTreeMap::new() }
    }

    fn note(&mut self, what: &'static str) {
        *self.seen.entry(what).or_default() += 1;
    }

    pub fn get(&self, item: usize) -> (f32, f32) {
        self.all.get(&item).map_or((0., 0.), |offset| offset.at)
    }

    /// The offsets that a step names: the start, a bit further, the end, the end in device pixels, before the start
    /// and past the end. The user only reaches a scroller on the screen, the app any that was there once.
    pub fn place(&self, item: usize, app: bool, x: usize, y: usize) -> Option<(f32, f32)> {
        let range = self.all.get(&item).filter(|offset| app || !offset.away)?.range?;
        let place = |place, end: f32| match place {
            0 => 0.,
            1 => 37f32.min(end),
            2 => end,
            3 => (end * self.scale).round() / self.scale,
            4 => -30.,
            _ => end + 30.,
        };
        // Limit: nobody drags a right-to-left page past its sides.
        Some((place(if item == 0 && self.rtl { x % 3 } else { x }, range.0), place(y, range.1)))
    }

    /// The user or the host moved it.
    pub fn moved(&mut self, item: usize, to: (f32, f32)) {
        self.all.get_mut(&item).unwrap().at = to;
    }

    /// The app asks for it, as the last thing before the next commit.
    pub fn ask(&mut self, item: usize, to: (f32, f32)) {
        self.asked = Some((item, to));
    }

    /// `ranges` are those of a new document, only for the scrollers on the screen. `now` is what the document has.
    pub fn commit(&mut self, page: &Page, ranges: &BTreeMap<usize, (f32, f32)>, now: impl Fn(usize) -> (f32, f32)) {
        let (_, scale, rtl) = page.settings;
        let pixel = 1. / self.scale;
        let asked = self.asked.take();
        self.all.retain(|item, _| page.items[item].live);
        let mut seen = Vec::new();
        for (item, offset) in &mut self.all {
            let away = !ranges.contains_key(item);
            offset.away |= away;
            if away && offset.at != (0., 0.) { seen.push("an offset kept away from the screen") }
        }
        for (&item, &new) in ranges {
            let was_away = self.all.get(&item).is_some_and(|offset| offset.away);
            let offset = self.all.entry(item).or_default();
            let (from, old, now) = (offset.at, offset.range.unwrap_or(new), now(item));
            offset.at = (after(from.0, old.0, new.0, pixel, now.0), after(from.1, old.1, new.1, pixel, now.1));
            if item == 0 && (rtl || self.rtl) {
                // A right-to-left page starts at its right end, and x counts from the left. The way from the start
                // stays. A page that turns around was not scrolled sideways: no history does that (undecided limit).
                let way = if rtl == self.rtl { (old.0 - from.0).min(new.0) } else { 0. };
                let x = if rtl { new.0 - way } else { 0. };
                // The sum of three numbers is not the same in all bits.
                offset.at.0 = if (now.0 - x).abs() < 1e-3 { now.0 } else { x };
            }
            if offset.at != from { seen.push("an offset limited") }
            if let Some((_, to)) = asked.filter(|asked| asked.0 == item) {
                offset.at = (to.0.max(0.).min(new.0), to.1.max(0.).min(new.1));
            }
            if was_away && from != (0., 0.) { seen.push("an offset back on the screen") }
            (offset.range, offset.away) = (Some(new), false);
        }
        seen.into_iter().for_each(|what| self.note(what));
        (self.scale, self.rtl) = (scale, rtl);
    }
}

/// An app scroll is the last thing of its event (limit: what the app changes after it in the same event is not tried).
/// The document hears of a new window size in the commit, so a scroll after that comes after the commit too.
pub fn settled(history: &[Step]) -> Vec<Step> {
    let mut all = Vec::new();
    for &step in history {
        if matches!(all.last(), Some(Step::Scroll { app: true, .. })) && step != Step::Commit {
            all.push(Step::Commit);
        }
        let resized = all.iter().rev().take_while(|&&step| step != Step::Commit).any(|step| matches!(step, Step::Window(_)));
        if resized && matches!(step, Step::Scroll { app: true, .. }) {
            all.push(Step::Commit);
        }
        all.push(step);
    }
    all.push(Step::Commit);
    all
}

/// The same history with scrolls of the page and of its scroll views after some commits.
pub fn with_scrolls(seed: u64, history: Vec<Step>) -> Vec<Step> {
    let mut pick = picker(seed + 1_000_000);
    let (mut scrollers, mut all) = (vec![0, 0], Vec::new());
    for step in history {
        // No page turns to right-to-left here, see `scrollers` for the ones that always are.
        let step = if step == Step::Settings(RTL) { Step::Settings(0) } else { step };
        if let Step::Create { id, kind: Kind::Scroll, .. } = step { scrollers.push(id) }
        all.push(step);
        if step == Step::Commit && pick(2) == 0 {
            let node = scrollers[pick(scrollers.len())];
            all.push(Step::Scroll { node, app: pick(2) == 0, x: pick(PLACES), y: pick(PLACES) });
            if pick(2) == 0 { all.push(Step::Commit) }
        }
    }
    all
}

/// A page with a scroller, which half of the time holds another one. Each fourth page is right-to-left from its first commit on.
pub fn scrollers(seed: u64, commits: usize) -> Vec<Step> {
    let mut pick = picker(seed);
    let create = |id, kind, parent, text| Step::Create { id, kind, parent, at: 9, class: 0, text };
    let kind = |tag| if tag == 0 { Kind::View } else { Kind::Scroll };
    let mut history = vec![
        create(1, Kind::View, 0, 0),
        create(2, kind(pick(2)), 1, 0),
        Step::Style { node: 2, style: BOXES[pick(3)] },
        create(3, Kind::View, 2, 0),
        Step::Style { node: 3, style: CONTENTS[pick(2)] },
        create(4, Kind::Text, 3, 3),
        create(5, Kind::View, 0, 0),
        create(6, Kind::Text, 5, 2),
    ];
    let inner = pick(2) == 0;
    if inner {
        history.extend([
            create(7, kind(pick(2)), 3, 0),
            Step::Style { node: 7, style: BOXES[pick(3)] },
            create(8, Kind::View, 7, 0),
            Step::Style { node: 8, style: CONTENTS[pick(2)] },
        ]);
    }
    let rtl = seed % 4 == 0;
    if rtl { history.push(Step::Settings(RTL)) }
    history.push(Step::Commit);
    let mut gone = [false; 9];
    let mut id = 9;
    for _ in 1..commits {
        for _ in 0..1 + pick(5) / 3 {
            let (scroller, content) = if inner && pick(3) == 0 { (7, 8) } else { (2, 3) };
            history.push(match pick(24) {
                what @ 0..=9 => {
                    let node = if pick(4) == 0 { 0 } else { scroller };
                    Step::Scroll { node, app: what < 5, x: pick(PLACES), y: pick(PLACES) }
                }
                10..=12 => Step::Style { node: content, style: CONTENTS[pick(4)] },
                13..=14 => Step::Style { node: scroller, style: BOXES[pick(4)] },
                15..=17 => {
                    let node = [1, scroller, scroller, content][pick(4)];
                    gone[node] = !gone[node];
                    // 10 is `gone`.
                    Step::Class { node, class: if gone[node] { 10 } else { 0 }, leaf: false }
                }
                18..=19 => Step::Move { node: scroller, parent: if scroller == 7 { [3, 5][pick(2)] } else { [0, 1, 5][pick(3)] }, at: pick(3) },
                20 => Step::Window(pick(4)),
                21 => Step::Settings(if rtl { RTL } else { [0, 1, 2, 4][pick(4)] }),
                22 => {
                    id += 1;
                    create(id, Kind::Text, content, 1 + pick(4))
                }
                _ => Step::Text { node: 4, text: pick(5) },
            });
        }
        history.push(Step::Commit);
    }
    history
}
