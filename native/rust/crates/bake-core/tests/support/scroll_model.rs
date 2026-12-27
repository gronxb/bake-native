//! Where the offsets of a page stand (CSSOM View): the model of the scrolling steps, and histories with many of them.
//! It gets the scroll range of each box from a new document, and never the offset that it has to have.
use crate::screen_model::{Kind, Page, STYLES, Step, picker};
use std::collections::{BTreeMap, BTreeSet};

/// Boxes and contents, as places in `STYLES`. The last two are no scroller when they are a view: `visible` and `hidden`.
const BOXES: [usize; 5] = [26, 27, 28, 29, HIDDEN];
const AUTO: usize = 26;
/// As `AUTO`, but nobody scrolls it.
pub const HIDDEN: usize = 34;
/// As `AUTO`, but its content starts at the lower end.
const REVERSED: usize = 35;
const CONTENTS: [usize; 4] = [30, 31, 32, 33];
/// `direction: rtl` of a box.
const OWN_RTL: usize = 7;
/// The right-to-left one of `SETTINGS`.
const RTL: usize = 3;
/// How many places `Offsets::place` knows.
pub const PLACES: usize = 6;

#[derive(Clone, Copy, Default)]
struct Offset {
    /// From the left and the top, as a host counts.
    at: (f32, f32),
    /// The range when it was last shown as a scroller.
    range: Option<(f32, f32)>,
    /// A device pixel at that time.
    pixel: f32,
    /// Whether it started at the right end and at the lower end of its content at that time.
    from_end: (bool, bool),
    away: bool,
    /// It is hidden, so neither the user nor the app scrolls it.
    still: bool,
}

/// The page with the boxes `held` as scrollers: what they have to look like, as they stand at an offset.
pub fn with_scrollers(page: &Page, held: &BTreeSet<usize>) -> Page {
    let mut page = page.clone();
    held.iter().for_each(|item| page.items.get_mut(item).unwrap().style = STYLES[AUTO]);
    page
}

/// The offsets of all scrollers. A box that is hidden, or that does not scroll for a while, keeps its own.
pub struct Offsets {
    all: BTreeMap<usize, Offset>,
    asked: Option<(usize, (f32, f32))>,
    scale: f32,
    /// What the histories reached.
    pub seen: BTreeMap<&'static str, u32>,
}

pub const OVERSCROLL_ENDS: &str = "an overscroll that a command ends";

/// The offset of one axis after its range went from `old` to `new`. An offset outside is the overscroll of the host.
/// A host rounds the end to device pixels, so up to `pixel` past it counts as the end. As long as the range stays, the
/// offset past it may stay too, or be the end: the only place where the document has a choice.
fn after(offset: f32, old: f32, new: f32, pixel: f32, now: f32) -> f32 {
    if !(0.0..=old + pixel).contains(&offset) || (old == new && now == offset) { offset } else { offset.min(new) }
}

/// One axis of a box: its range, if it was shown as a scroller, and whether its content starts at the end of it.
#[derive(Clone, Copy)]
struct Side {
    range: Option<f32>,
    from_end: bool,
}

impl Side {
    fn start(self) -> f32 {
        if self.from_end { self.range.unwrap_or(0.) } else { 0. }
    }

    /// The offset `at` after a commit that made `new` of this box. What stays is the way from the start (Chromium
    /// 159.0.8154.6). A box that turned around stands at its start, except that one which turned twice while nobody saw it
    /// never turned. `bounces` is set when the document left an overscroll to the host in a turn. An answer past an end
    /// counts only while the host hears nothing, see `commit`.
    fn across(self, new: Self, at: f32, pixel: f32, now: f32, bounces: &mut bool) -> f32 {
        let (Some(old_range), Some(range)) = (self.range, new.range) else { return new.start() };
        if !self.from_end && !new.from_end { return after(at, old_range, range, pixel, now) }
        let turned = self.from_end != new.from_end;
        let past_an_end = !(0.0..=old_range + pixel).contains(&at);
        let held = at - self.start() + new.start();
        let to = if turned && old_range != 0. {
            // When all content fits now, the start is 0 on both sides, and the host ends its overscroll there. Chromium cannot
            // decide who does it, because its `scrollLeft` has no overscroll. So only then the document may leave it to the host.
            let left = range == 0. && self.start() == new.start() && past_an_end && (now - held).abs() < NOISE;
            *bounces |= left;
            if left { held } else { new.start() }
        } else if past_an_end {
            // Past an end the finger holds it, and the host ends that by itself. Without a range every offset is past
            // the end, and the document has the choice.
            if old_range == 0. && (now - held).abs() >= NOISE { new.start() } else { held }
        } else if turned {
            new.start()
        } else {
            range - (old_range - at).clamp(0., range)
        };
        // As in `after`: the same range leaves the choice between the end and its rounded number.
        let stays = !turned && old_range == range && now == at;
        if stays || (now - to).abs() < NOISE { now } else { to }
    }
}

impl Offset {
    fn sides(&self) -> (Side, Side) {
        let side = |range, from_end| Side { range, from_end };
        (side(self.range.map(|range| range.0), self.from_end.0), side(self.range.map(|range| range.1), self.from_end.1))
    }

    /// Where the content starts, as an offset of the host.
    fn start(&self) -> (f32, f32) {
        let (x, y) = self.sides();
        (x.start(), y.start())
    }

    fn across(&self, new: &Self, now: (f32, f32), bounces: &mut bool) -> (f32, f32) {
        let ((old_x, old_y), (x, y)) = (self.sides(), new.sides());
        (
            old_x.across(x, self.at.0, self.pixel, now.0, bounces),
            old_y.across(y, self.at.1, self.pixel, now.1, bounces),
        )
    }
}

/// The sum of three numbers is not the same in all bits.
const NOISE: f32 = 1e-3;

/// Whether an offset of the host is a place of the content.
pub fn is_inside((x, y): (f32, f32), range: (f32, f32)) -> bool {
    ended(x, range.0) == x && ended(y, range.1) == y
}

fn ended(offset: f32, end: f32) -> f32 {
    if (-NOISE..=end + NOISE).contains(&offset) { offset } else { offset.clamp(0., end) }
}

impl Offsets {
    pub fn new() -> Self {
        Self { all: BTreeMap::new(), asked: None, scale: 1., seen: BTreeMap::new() }
    }

    fn note(&mut self, what: &'static str) {
        *self.seen.entry(what).or_default() += 1;
    }

    pub fn get(&self, item: usize) -> (f32, f32) {
        self.all.get(&item).map_or((0., 0.), |offset| offset.at)
    }

    /// The direction of a box, its own or from around it.
    fn is_rtl(page: &Page, mut item: usize) -> bool {
        while item != 0 {
            if page.items[&item].style == STYLES[OWN_RTL] { return true }
            item = page.items[&item].parent;
        }
        page.settings.2
    }

    /// `scrollLeft` and `scrollTop` for an offset of the host (CSSOM View §6).
    pub fn for_the_app(&self, item: usize, (x, y): (f32, f32)) -> (f32, f32) {
        let start = self.all[&item].start();
        (x - start.0, y - start.1)
    }

    fn is_hidden(page: &Page, item: usize) -> bool {
        page.items.get(&item).is_some_and(|item| item.live && item.kind == Kind::View && item.style == STYLES[HIDDEN])
    }

    /// The hidden boxes that may stand at an offset now. `marked` are the ones that the document holds already.
    pub fn may_hold(&self, page: &Page, marked: &BTreeSet<usize>) -> BTreeSet<usize> {
        let at_offset = self.all.iter().filter(|(_, offset)| offset.at != offset.start()).map(|(&item, _)| item);
        at_offset.chain(marked.iter().copied()).filter(|&item| Self::is_hidden(page, item)).collect()
    }

    /// The ones of them that have to be held after the commit. At the start a box may still be held, or be a plain one: the
    /// document has the choice, and `held_scroll.rs` says what it does.
    pub fn held(&self, may: &BTreeSet<usize>, marked: &BTreeSet<usize>) -> BTreeSet<usize> {
        may.iter().copied().filter(|item| self.all.get(item).is_some_and(|offset| offset.at != offset.start()) || marked.contains(item)).collect()
    }

    /// The offsets that a step names: the start, a bit further, the end, the end in device pixels, before the start
    /// and past the end. The user only reaches a scroller on the screen, the app any that was there once.
    pub fn place(&self, item: usize, app: bool, x: usize, y: usize) -> Option<(f32, f32)> {
        let range = self.all.get(&item).filter(|offset| app || !(offset.away || offset.still))?.range?;
        let place = |place, end: f32| match place {
            0 => 0.,
            1 => 37f32.min(end),
            2 => end,
            3 => (end * self.scale).round() / self.scale,
            4 => -30.,
            _ => end + 30.,
        };
        Some((place(x, range.0), place(y, range.1)))
    }

    /// The user or the host moved it.
    pub fn moved(&mut self, item: usize, to: (f32, f32)) {
        self.all.get_mut(&item).unwrap().at = to;
    }

    /// The app asks for `to`, which is `for_the_app`, as the last thing before the next commit.
    pub fn ask(&mut self, item: usize, to: (f32, f32)) {
        self.asked = Some((item, to)).filter(|_| !self.all[&item].still);
    }

    /// `ranges` are those of a new document, only for the scrollers on the screen. `now` is what the document has.
    pub fn commit(&mut self, page: &Page, ranges: &BTreeMap<usize, (f32, f32)>, now: impl Fn(usize) -> (f32, f32)) {
        let scale = page.settings.1;
        let asked = self.asked.take();
        self.all.retain(|item, _| page.items[item].live);
        let mut seen = Vec::new();
        for (item, offset) in &mut self.all {
            let away = !ranges.contains_key(item);
            offset.away |= away;
            offset.still = Self::is_hidden(page, *item);
            // Without a scroll view on the screen nobody holds it past an end, and nobody would bring it back.
            if let Some(range) = offset.range.filter(|_| away) {
                offset.at = (offset.at.0.clamp(0., range.0), offset.at.1.clamp(0., range.1));
            }
            if away && offset.at != offset.start() { seen.push("an offset kept away from the screen") }
        }
        for (&item, &new) in ranges {
            let offset = self.all.entry(item).or_default();
            let (old, now) = (*offset, now(item));
            let scrolled = old.at != old.start();
            offset.from_end = (Self::is_rtl(page, item), item != 0 && page.items[&item].style == STYLES[REVERSED]);
            offset.range = Some(new);
            let mut bounces = false;
            offset.at = old.across(offset, now, &mut bounces);
            if old.at != offset.at && old.range.is_some() {
                seen.push("an offset limited");
                // The host hears of it, and a command is a place of the content on both axes. So the overscroll is over.
                let ends = (ended(offset.at.0, new.0), ended(offset.at.1, new.1));
                if ends != offset.at { seen.push(OVERSCROLL_ENDS) }
                offset.at = ends;
            }
            if bounces { seen.push("an overscroll left to the host in a turn") }
            let (was, start) = (old.start(), offset.start());
            if old.at.0 != was.0 && old.from_end.0 != offset.from_end.0 { seen.push("a turn of a scrolled one") }
            if old.at.1 != was.1 && old.from_end.1 != offset.from_end.1 { seen.push("a turn of a scrolled one, up or down") }
            if item != 0 && offset.from_end.0 && offset.at.0 != start.0 { seen.push("a right-to-left box at an offset") }
            if offset.from_end.1 && offset.at.1 != start.1 { seen.push("a reversed box at an offset") }
            if let Some((_, to)) = asked.filter(|asked| asked.0 == item) {
                let place = |to: f32, start: f32, end: f32, from_end: bool, now: f32| {
                    let to = (to + start).max(0.).min(end);
                    if from_end && (now - to).abs() < NOISE { now } else { to }
                };
                offset.at = (
                    place(to.0, start.0, new.0, offset.from_end.0, now.0),
                    place(to.1, start.1, new.1, offset.from_end.1, now.1),
                );
            }
            if old.away && scrolled { seen.push("an offset back on the screen") }
            if Self::is_hidden(page, item) && offset.at != offset.start() {
                offset.still = true;
                seen.push("a hidden box at its offset");
            }
            (offset.pixel, offset.away) = (1. / scale, false);
        }
        seen.into_iter().for_each(|what| self.note(what));
        self.scale = scale;
    }
}

/// An app scroll is the last thing of its event (limit: what the app changes after it in the same event is not tried).
/// The document hears of a new window size in the commit, so a scroll after that comes after the commit too, as does one of
/// a box that gets another style before it (limit: a box that is hidden or shown again in the event of its scroll).
pub fn settled(history: &[Step]) -> Vec<Step> {
    let mut all = Vec::new();
    for &step in history {
        if matches!(all.last(), Some(Step::Scroll { app: true, .. })) && step != Step::Commit {
            all.push(Step::Commit);
        }
        let resized = all.iter().rev().take_while(|&&step| step != Step::Commit).any(|step| matches!(step, Step::Window(_)));
        let styled = matches!(step, Step::Scroll { app: true, node, .. } if all.iter().rev().take_while(|&&step| step != Step::Commit)
            .any(|step| matches!(step, Step::Style { node: styled, .. } if *styled == node)));
        if styled || resized && matches!(step, Step::Scroll { app: true, .. }) {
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

/// The pages of `scrollers`, with `REVERSED` in the place of `AUTO`.
pub fn reversed(seed: u64, commits: usize) -> Vec<Step> {
    let change = |step| match step {
        Step::Style { node, style: AUTO } => Step::Style { node, style: REVERSED },
        step => step,
    };
    scrollers(seed, commits).into_iter().map(change).collect()
}

/// A page with a scroller, which half of the time holds another one. Each fourth page is right-to-left from its
/// first commit on, and each fourth one turns around.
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
                13..=14 => Step::Style { node: scroller, style: BOXES[pick(5)] },
                15..=17 => {
                    let node = [1, scroller, scroller, content][pick(4)];
                    gone[node] = !gone[node];
                    // 10 is `gone`.
                    Step::Class { node, class: if gone[node] { 10 } else { 0 }, leaf: false }
                }
                18..=19 => Step::Move { node: scroller, parent: if scroller == 7 { [3, 5][pick(2)] } else { [0, 1, 5][pick(3)] }, at: pick(3) },
                20 => Step::Window(pick(4)),
                21 => Step::Settings(if rtl { RTL } else { [0, 1, 2, 4, RTL, RTL, RTL, RTL][pick(if seed % 4 == 3 { 8 } else { 4 })] }),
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
