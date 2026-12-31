//! What a random screen is made of: a plain description, and the steps that change it.
//! The description is the model. Nothing in it is read back from a document.
use bake_core::{
    style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT, UNIT_UNSET},
    tags::Tag,
};
use std::collections::BTreeMap;

/// Each class reaches another part of style and layout. The last ones match by a relative.
pub const BASE: &str = "
    .row { flex-direction: row; flex-wrap: wrap } .grow { flex-grow: 1; flex-basis: 0 }
    .stiff { flex-shrink: 0; width: 60% } .pad { padding: 6px; margin: 3px 5px }
    .clamp { min-width: 30px; max-width: 120px; min-height: 12px; max-height: 50% }
    .card { background-color: var(--tone, #ddeeff); border: 2px solid #334455; border-radius: 8px }
    .tone { --tone: #ffcc00 } .big { font-size: 22px; font-weight: 700 } .red { color: red }
    .gone { display: none } .up { position: relative; z-index: 2; top: 3px }
    .pin { position: absolute; right: 4px; bottom: 5px; width: 25%; height: 20px }
    .fix { position: fixed; left: 2px; top: 2px } .stick { position: sticky; top: 0 }
    .clip { overflow: hidden; opacity: 0.5 } .turn { transform: translateX(5px) rotate(10deg) }
    .cut { white-space: nowrap; overflow: hidden; text-overflow: ellipsis }
    .wide { width: 90px } @media (min-width: 350px) { .wide { width: 300px } }
    .night { color: #222222 } @media (prefers-color-scheme: dark) { .night { color: #eeeeee } }
    .open .leaf { color: #00aa00; padding-left: 9px } .lead + .leaf { margin-top: 11px }
    .lead ~ .leaf { border: 5px solid #998877 } .head > :first-child { background-color: #112233 }";
pub const CLASSES: [&str; 23] = [
    "", "row", "grow", "stiff", "pad", "clamp", "card", "tone", "big", "red", "gone", "up", "pin",
    "fix", "stick", "clip", "turn", "cut", "wide", "night", "open", "lead", "head",
];
/// Every node can also be a `.leaf`, which only the relative rules and the sheets below use.
pub const SHEETS: [(&str, &str); 7] = [
    ("theme", ".card { background-color: #abcdef } .leaf { font-size: 19px }"),
    ("theme", ".tone { --tone: #0055ff } .row { flex-direction: column }"),
    ("theme", ".open > .leaf { display: none }"),
    ("theme", ""),
    ("late", ".leaf { padding-top: 4px } .big { font-size: 12px }"),
    ("late", "@media (max-height: 400px) { .leaf { margin-left: 13px } }"),
    ("late", ""),
];
pub const FULL_PAGE: (&str, &str) = ("page", "html, body, #root { height: 100% }");
/// `random` draws only the first ones, here and in `WINDOWS`, so a new one at the end changes no seed.
pub const RANDOM_STYLES: usize = 15;
pub const STYLES: [&str; 36] = [
    "", "width: 50%", "width: auto; height: 40px", "flex-grow: 2; min-width: 0",
    "color: blue; font-size: 1.5em", "background-color: var(--tone, #010203)", "--tone: #00ff00",
    "direction: rtl", "margin: auto", "line-height: 2", "display: none", "padding: 5%",
    "opacity: 0.25", "align-items: center; justify-content: space-between", "text-align: center",
    // Around a paragraph: `ROWS`, then `COLUMNS`. Then for the paragraph itself, see `OWN`.
    "flex-direction: row; height: 50%", "flex-direction: row; align-items: baseline",
    "flex-direction: row; flex-grow: 1; align-items: center",
    "height: 10%", "flex: 1 1 0; min-height: 0", "height: 10%; align-items: flex-start",
    "flex: 1 1 auto; min-width: 0; min-height: 0", "overflow: hidden",
    // Around all of that, see `OUTER`. The page itself is as high as its content, so a percentage of it is `auto`.
    "flex-direction: row; height: 100vh", "height: 100vh", "flex-direction: row; height: 100vh; align-items: flex-start",
    // Boxes of a scroller, then its contents, see `scroll_model.rs`.
    "width: 200px; height: 100px; flex-shrink: 0; overflow: auto", "width: 120px; height: 180px; flex-shrink: 0; overflow: scroll",
    "width: 60%; height: 25vh; flex-shrink: 0; overflow: auto", "width: 200px; height: 100px; flex-shrink: 0",
    "width: 500px; height: 400px; flex-shrink: 0", "width: 300px; height: 180.3px; flex-shrink: 0",
    "width: 150px; height: 60px; flex-shrink: 0", "width: 150%; height: 950px; flex-shrink: 0",
    // The first box, hidden.
    "width: 200px; height: 100px; flex-shrink: 0; overflow: hidden",
    // The first box, which starts at its lower end.
    "width: 200px; height: 100px; flex-shrink: 0; overflow: auto; flex-direction: column-reverse",
];
const ROWS: [usize; 3] = [15, 16, 17];
const COLUMNS: [usize; 3] = [18, 19, 20];
const OWN: [usize; 4] = [0, 1, 21, 22];
const OUTER: [usize; 3] = [23, 24, 25];
/// Classes of the parent of the paragraph: nothing, a width.
const WIDE: [usize; 2] = [0, 18];
pub const NUMBERS: [(StyleKey, f64, u8); 9] = [
    (StyleKey::Width, 80., UNIT_POINT), (StyleKey::Width, 40., UNIT_PERCENT),
    (StyleKey::Width, 0., UNIT_UNSET), (StyleKey::Height, 33., UNIT_POINT),
    (StyleKey::Height, 0., UNIT_UNSET), (StyleKey::FontSize, 18., UNIT_POINT),
    (StyleKey::FontSize, 0., UNIT_UNSET), (StyleKey::Opacity, 0.75, UNIT_POINT),
    (StyleKey::Opacity, 0., UNIT_UNSET),
];
pub const TEXTS: [&str; 5] =
    ["", "a", "some words", "a longer text that has to wrap on a small screen", "한국어 text"];
pub const LABELS: [Option<&str>; 3] = [None, Some("Close"), Some("Open")];
const RANDOM_WINDOWS: usize = 4;
pub const WINDOWS: [(f32, f32); 6] =
    [(400., 800.), (320., 480.), (800., 360.), (347.5, 240.), (400., 480.), (320., 800.)];
/// By `narrow`, then by `low`: from one to the other only the height or only the width changes.
const ROOMS: [[usize; 2]; 2] = [[0, 4], [5, 1]];
/// Dark, scale, right to left.
pub const SETTINGS: [(bool, f32, bool); 5] =
    [(false, 1., false), (true, 1., false), (false, 2., false), (false, 1.5, true), (false, 2.625, false)];

/// A step names its nodes by number, 0 is the root. A step that does not fit the page does nothing,
/// so each part of a history is a history too.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Create { id: usize, kind: Kind, parent: usize, at: usize, class: usize, text: usize },
    Move { node: usize, parent: usize, at: usize },
    Remove { node: usize, keep: bool },
    /// A new node with the same content takes the place of the old one, as after a new `key`.
    Renew { node: usize, id: usize },
    /// A removed node is dead, so the document refuses it.
    PutBack { node: usize, parent: usize },
    Text { node: usize, text: usize },
    Class { node: usize, class: usize, leaf: bool },
    Style { node: usize, style: usize },
    Number { node: usize, number: usize },
    Label { node: usize, label: usize },
    Press { node: usize, on: bool },
    Sheet(usize),
    /// The page gets the height of the window. `random` never draws it.
    FullPage,
    Window(usize),
    Settings(usize),
    /// The places are those of `Offsets::place`. Without `app` the user scrolls, and the host reports it.
    Scroll { node: usize, app: bool, x: usize, y: usize },
    Commit,
}

/// A paragraph holds texts, a text holds nothing, the others hold everything.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind { View, Text, Paragraph, Scroll }

impl Step {
    /// The same step with less in it.
    pub fn simpler(self) -> Vec<Self> {
        match self {
            Self::Create { id, kind, parent, at, class, text } => vec![
                Self::Create { id, kind, parent, at, class: 0, text },
                Self::Create { id, kind, parent, at, class, text: 1 },
                Self::Create { id, kind, parent, at: 0, class, text },
                Self::Create { id, kind, parent: 0, at, class, text },
                Self::Create { id, kind: Kind::View, parent, at, class, text },
            ],
            Self::Move { node, parent, at } => vec![Self::Move { node, parent, at: 0 }, Self::Move { node, parent: 0, at }],
            Self::Remove { node, .. } => vec![Self::Remove { node, keep: false }],
            Self::Class { node, class, leaf } => vec![Self::Class { node, class: 0, leaf }, Self::Class { node, class, leaf: false }],
            Self::Scroll { node, app, x, y } => vec![Self::Scroll { node, app, x: 0, y }, Self::Scroll { node, app, x, y: 0 }],
            _ => Vec::new(),
        }
    }
}

/// What a step did, for the document to do the same.
#[derive(Clone, Copy, Debug)]
pub enum Change {
    Insert { item: usize, parent: usize, before: Option<usize>, new: bool },
    Remove { item: usize, keep: bool },
    Renew { old: usize, item: usize, parent: usize, before: Option<usize> },
    PutBack { item: usize, parent: usize },
    Text(usize),
    Class(usize),
    Style(usize),
    Number(usize, usize),
    Label(usize),
    Press(usize),
    Sheet(usize),
    FullPage,
    Settings,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub kind: Kind,
    pub text: &'static str,
    pub class: String,
    pub style: &'static str,
    pub numbers: Vec<(StyleKey, f64, u8)>,
    pub label: Option<&'static str>,
    pub press: bool,
    pub parent: usize,
    pub children: Vec<usize>,
    pub live: bool,
    /// Removed, and the app still has its handle.
    pub kept: bool,
}

impl Item {
    pub fn tag(&self) -> Tag {
        match self.kind {
            Kind::View => Tag::View,
            Kind::Text | Kind::Paragraph => Tag::Text,
            Kind::Scroll => Tag::ScrollView,
        }
    }
}

#[derive(Clone)]
pub struct Page {
    pub items: BTreeMap<usize, Item>,
    pub sheets: Vec<(&'static str, &'static str)>,
    pub window: (f32, f32),
    /// Dark, scale, right to left.
    pub settings: (bool, f32, bool),
}

impl Page {
    pub fn new() -> Self {
        let root = Item {
            kind: Kind::View, text: "", class: String::new(), style: "", numbers: Vec::new(), label: None,
            press: false, parent: 0, children: Vec::new(), live: true, kept: false,
        };
        Self { items: [(0, root)].into(), sheets: vec![("base", BASE)], window: WINDOWS[0], settings: SETTINGS[0] }
    }

    /// The item and all below it, parents first.
    pub fn subtree(&self, item: usize) -> Vec<usize> {
        let mut all = vec![item];
        let mut at = 0;
        while at < all.len() {
            all.extend(&self.items[&all[at]].children);
            at += 1;
        }
        all
    }

    /// A live node that is not the root.
    fn live(&mut self, node: usize) -> Option<&mut Item> {
        self.items.get_mut(&node).filter(|item| item.live && node != 0)
    }

    fn holds(&self, parent: usize, kind: Kind) -> bool {
        self.items.get(&parent).is_some_and(|p| {
            p.live && (matches!(p.kind, Kind::View | Kind::Scroll) || (p.kind == Kind::Paragraph && kind == Kind::Text))
        })
    }

    /// Puts it in front of the child that has this place now, and returns that child.
    fn insert(&mut self, item: usize, parent: usize, at: usize) -> Option<usize> {
        self.items.get_mut(&item).unwrap().parent = parent;
        let children = &mut self.items.get_mut(&parent).unwrap().children;
        let before = children.get(at).copied();
        children.insert(at.min(children.len()), item);
        before
    }

    /// Returns the place that it had.
    fn unlink(&mut self, item: usize) -> usize {
        let parent = self.items[&item].parent;
        let children = &mut self.items.get_mut(&parent).unwrap().children;
        let at = children.iter().position(|&c| c == item).unwrap();
        children.remove(at);
        at
    }

    fn die(&mut self, item: usize, keep: bool) -> usize {
        for i in self.subtree(item) {
            let item = self.items.get_mut(&i).unwrap();
            (item.live, item.kept) = (false, keep);
        }
        self.unlink(item)
    }

    /// None when the step does not fit, or when only the next commit needs it.
    pub fn change(&mut self, step: Step) -> Option<Change> {
        Some(match step {
            Step::Create { id, kind, parent, at, class, text } => {
                if self.items.contains_key(&id) || !self.holds(parent, kind) {
                    return None;
                }
                let new = Item { kind, text: TEXTS[text], class: CLASSES[class].to_owned(), ..Self::new().items[&0].clone() };
                self.items.insert(id, new);
                Change::Insert { item: id, parent, before: self.insert(id, parent, at), new: true }
            }
            Step::Move { node, parent, at } => {
                let kind = self.live(node)?.kind;
                if !self.holds(parent, kind) || self.subtree(node).contains(&parent) {
                    return None;
                }
                self.unlink(node);
                Change::Insert { item: node, parent, before: self.insert(node, parent, at), new: false }
            }
            Step::Remove { node, keep } => {
                self.live(node)?;
                self.die(node, keep);
                Change::Remove { item: node, keep }
            }
            Step::Renew { node, id } => {
                if self.items.contains_key(&id) {
                    return None;
                }
                let new = Item { children: Vec::new(), ..self.live(node)?.clone() };
                let (parent, at) = (new.parent, self.die(node, false));
                self.items.insert(id, new);
                Change::Renew { old: node, item: id, parent, before: self.insert(id, parent, at) }
            }
            Step::PutBack { node, parent } => {
                let item = self.items.get(&node).filter(|item| item.kept)?;
                if !self.holds(parent, item.kind) {
                    return None;
                }
                Change::PutBack { item: node, parent }
            }
            Step::Text { node, text } => {
                self.live(node).filter(|item| item.kind == Kind::Text)?.text = TEXTS[text];
                Change::Text(node)
            }
            Step::Class { node, class, leaf } => {
                self.live(node)?.class = format!("{}{}", CLASSES[class], if leaf { " leaf" } else { "" });
                Change::Class(node)
            }
            Step::Style { node, style } => {
                self.live(node)?.style = STYLES[style];
                Change::Style(node)
            }
            Step::Number { node, number } => {
                let numbers = &mut self.live(node)?.numbers;
                numbers.retain(|n| n.0 != NUMBERS[number].0);
                if NUMBERS[number].2 != UNIT_UNSET {
                    numbers.push(NUMBERS[number]);
                }
                Change::Number(node, number)
            }
            Step::Label { node, label } => {
                self.live(node)?.label = LABELS[label];
                Change::Label(node)
            }
            Step::Press { node, on } => {
                self.live(node)?.press = on;
                Change::Press(node)
            }
            Step::Sheet(sheet) => {
                // A known sheet keeps its place in the cascade. An empty one is gone.
                let (key, css) = SHEETS[sheet];
                match self.sheets.iter().position(|s| s.0 == key) {
                    Some(at) if css.is_empty() => drop(self.sheets.remove(at)),
                    Some(at) => self.sheets[at].1 = css,
                    None if css.is_empty() => {}
                    None => self.sheets.push((key, css)),
                }
                Change::Sheet(sheet)
            }
            Step::FullPage => {
                self.sheets.retain(|sheet| sheet.0 != FULL_PAGE.0);
                self.sheets.push(FULL_PAGE);
                Change::FullPage
            }
            Step::Window(window) => {
                self.window = WINDOWS[window];
                return None;
            }
            Step::Settings(settings) => {
                self.settings = SETTINGS[settings];
                Change::Settings
            }
            Step::Scroll { .. } | Step::Commit => return None,
        })
    }
}

/// Gives a number below `n`, the same ones for the same seed, also on a target with 32 bits.
pub fn picker(seed: u64) -> impl FnMut(usize) -> usize {
    let mut state = seed.wrapping_add(1).wrapping_mul(0x9e37_79b9_7f4a_7c15);
    move |n| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        ((state >> 11) % n as u64) as usize
    }
}

/// A paragraph of three texts between two other children, in a row that does not wrap or in a low column.
/// Many later steps change only the height of the window, and then no text gets another width by itself.
/// Others change only what is around the paragraph: the box around its parent takes the other direction and asks for
/// other widths, or a text beside it changes. The paragraph can then be measured again and keep its box.
pub fn paragraph(seed: u64, commits: usize, row: bool) -> Vec<Step> {
    let mut pick = picker(seed);
    let around = if row { ROWS } else { COLUMNS };
    // Nothing, padding, a background with a border, another size, only another color.
    let classes = [0, 4, 6, 8, 9];
    let create = |id, kind, parent, class, text| Step::Create { id, kind, parent, at: 9, class, text };
    let mut history = vec![
        create(8, Kind::View, 0, 0, 0),
        Step::Style { node: 8, style: OUTER[pick(3)] },
        create(1, Kind::View, 8, WIDE[pick(2)], 0),
        Step::Style { node: 1, style: around[pick(3)] },
        create(2, Kind::Text, 1, 0, 1 + pick(3)),
        create(3, Kind::Paragraph, 1, 0, 0),
        Step::Style { node: 3, style: OWN[pick(4)] },
        create(4, Kind::Text, 3, classes[pick(5)], 3),
        create(5, Kind::Text, 3, classes[pick(5)], 1 + pick(3)),
        create(6, Kind::Text, 3, classes[pick(5)], 3),
        create(7, Kind::Text, 1, 0, 1 + pick(3)),
        Step::Commit,
    ];
    let (mut narrow, mut low) = (0, 0);
    for _ in 1..commits {
        for _ in 0..1 + pick(4) / 3 {
            let text = 4 + pick(3);
            history.push(match pick(11) {
                what @ 0..=4 => {
                    if what < 4 { low ^= 1 } else { narrow ^= 1 }
                    Step::Window(ROOMS[narrow][low])
                }
                5 => Step::Text { node: text, text: 1 + pick(TEXTS.len() - 1) },
                6 => Step::Class { node: text, class: classes[pick(5)], leaf: false },
                7 => Step::Style { node: 8, style: OUTER[pick(3)] },
                8 => Step::Text { node: [2, 7][pick(2)], text: 1 + pick(3) },
                9 => Step::Class { node: 1, class: WIDE[pick(2)], leaf: false },
                _ if pick(2) == 0 => Step::Style { node: 1, style: around[pick(3)] },
                _ => Step::Style { node: 3, style: OWN[pick(4)] },
            });
        }
        history.push(Step::Commit);
    }
    history
}

/// A few random commits, then a text in a box of fixed size directly in the page, which gets other words in each commit.
/// Often something around it changes in the same commit.
pub fn fixed_text(seed: u64, commits: usize) -> Vec<Step> {
    let mut pick = picker(seed + 1_000_000);
    let mut history = random(seed, 4);
    let (node, other) = (1000, 1001);
    // Nothing, `stiff`, `pad`, `big`, `up`, `stick`, `turn`.
    let class = [0, 3, 4, 8, 11, 14, 16][pick(7)];
    history.extend([
        Step::Create { id: node, kind: Kind::Text, parent: 0, at: pick(8), class, text: 3 },
        Step::Number { node, number: pick(2) },
        Step::Number { node, number: 3 },
        Step::Create { id: other, kind: Kind::View, parent: 0, at: pick(8), class: 0, text: 0 },
        Step::Commit,
    ]);
    for _ in 0..commits {
        let around = match pick(8) {
            0 => Some(Step::Window(pick(RANDOM_WINDOWS))),
            1 => Some(Step::Number { node: other, number: [3, 4][pick(2)] }),
            2 => Some(Step::Class { node: other, class: [0, 4, 6, 10][pick(4)], leaf: false }),
            3 => Some(Step::Number { node, number: [5, 6][pick(2)] }),
            _ => None,
        };
        let (words, text_first) = (Step::Text { node, text: pick(TEXTS.len()) }, pick(2) == 0);
        if text_first { history.push(words) }
        history.extend(around);
        if !text_first { history.push(words) }
        history.push(Step::Commit);
    }
    history
}

/// A history in which nearly every step fits: 8 new nodes, then commits with 0 to 4 steps.
pub fn random(seed: u64, commits: usize) -> Vec<Step> {
    random_page(seed, commits).0
}

/// A random unset usually hits a node with no override. Keep every original commit, then
/// remove each remaining override on its own so we also compare the return to CSS.
pub fn random_with_resets(seed: u64, commits: usize) -> Vec<Step> {
    let (mut history, page) = random_page(seed, commits);
    for (node, item) in page.items {
        if !item.live { continue }
        for (key, _, _) in item.numbers {
            let number = NUMBERS.iter().position(|&(k, _, unit)| k == key && unit == UNIT_UNSET).unwrap();
            history.push(Step::Number { node, number });
            history.push(Step::Commit);
        }
    }
    history
}

fn random_page(seed: u64, commits: usize) -> (Vec<Step>, Page) {
    let mut pick = picker(seed);
    let (mut page, mut history, mut id) = (Page::new(), Vec::new(), 0);
    for commit in 0..commits {
        let steps = if commit == 0 { 8 } else { [0, 1, 1, 1, 2, 4][pick(6)] };
        for _ in 0..steps {
            let mut one = |fits: &dyn Fn(usize, &Item) -> bool| {
                let all: Vec<_> = page.items.iter().filter(|(i, item)| fits(**i, item)).map(|(i, _)| *i).collect();
                if all.is_empty() { 0 } else { all[pick(all.len())] }
            };
            let node = one(&|i, item| i != 0 && item.live);
            let (kept, text) = (one(&|_, item| item.kept), one(&|_, item| item.live && item.kind == Kind::Text));
            let kind = [Kind::View, Kind::View, Kind::Text, Kind::Text, Kind::Paragraph, Kind::Scroll][pick(6)];
            let what = if commit == 0 { 0 } else { pick(32) };
            let child = if what < 6 { kind } else { page.items[&if what == 13 { kept } else { node }].kind };
            let all: Vec<_> = page.items.keys().copied().filter(|&i| page.holds(i, child)).collect();
            let (parent, at) = (all[pick(all.len())], pick(8));
            id += 1;
            let step = match what {
                0..=5 => Step::Create { id, kind, parent, at, class: pick(CLASSES.len()), text: pick(TEXTS.len()) },
                6..=9 => Step::Move { node, parent, at },
                10..=11 => Step::Remove { node, keep: pick(3) == 0 },
                12 => Step::Renew { node, id },
                13 => Step::PutBack { node: kept, parent },
                14..=15 => Step::Text { node: text, text: pick(TEXTS.len()) },
                16..=21 => Step::Class { node, class: pick(CLASSES.len()), leaf: pick(2) == 0 },
                22..=24 => Step::Style { node, style: pick(RANDOM_STYLES) },
                25..=26 => Step::Number { node, number: pick(NUMBERS.len()) },
                27 => Step::Label { node, label: pick(LABELS.len()) },
                28 => Step::Press { node, on: pick(3) != 0 },
                29 => Step::Sheet(pick(SHEETS.len())),
                30 => Step::Window(pick(RANDOM_WINDOWS)),
                _ => Step::Settings(pick(SETTINGS.len())),
            };
            page.change(step);
            history.push(step);
        }
        history.push(Step::Commit);
    }
    (history, page)
}
