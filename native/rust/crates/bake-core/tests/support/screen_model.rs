//! What a random screen is made of: a plain description, and the steps that change it.
//! The description is the model. Nothing in it is read back from a document.
use bake_core::{
    style_keys::{StyleKey, UNIT_PERCENT, UNIT_POINT, UNIT_UNSET},
    tags::Tag,
};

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
pub const STYLES: [&str; 15] = [
    "", "width: 50%", "width: auto; height: 40px", "flex-grow: 2; min-width: 0",
    "color: blue; font-size: 1.5em", "background-color: var(--tone, #010203)", "--tone: #00ff00",
    "direction: rtl", "margin: auto", "line-height: 2", "display: none", "padding: 5%",
    "opacity: 0.25", "align-items: center; justify-content: space-between", "text-align: center",
];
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
pub const WINDOWS: [(f32, f32); 4] = [(400., 800.), (320., 480.), (800., 360.), (347.5, 240.)];
/// Dark, scale, right to left.
pub const SETTINGS: [(bool, f32, bool); 5] =
    [(false, 1., false), (true, 1., false), (false, 2., false), (false, 1.5, true), (false, 2.625, false)];

/// A step names a node as "the nth that fits", so each part of a history is a history too.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Create { kind: usize, parent: usize, at: usize, class: usize, text: usize },
    Move { node: usize, parent: usize, at: usize },
    Remove { node: usize, keep: bool },
    /// A new node with the same content takes the place of the old one, as after a new `key`.
    Renew { node: usize },
    /// A removed node is dead, so the document refuses it.
    PutBack { node: usize, parent: usize },
    Text { node: usize, text: usize },
    Class { node: usize, class: usize, leaf: bool },
    Style { node: usize, style: usize },
    Number { node: usize, number: usize },
    Label { node: usize, label: usize },
    Press { node: usize, on: bool },
    Sheet(usize),
    Window(usize),
    Settings(usize),
    Commit,
}

impl Step {
    /// Gives the nth number of the step another value, or says that it is not a larger one.
    pub fn set(&mut self, nth: usize, small: usize) -> bool {
        let mut all: [Option<&mut usize>; 5] = Default::default();
        match self {
            Self::Create { kind, parent, at, class, text } => all = [Some(class), Some(text), Some(at), Some(kind), Some(parent)],
            Self::Move { node, parent, at } => (all[0], all[1], all[2]) = (Some(at), Some(parent), Some(node)),
            Self::PutBack { node, parent } => (all[0], all[1]) = (Some(parent), Some(node)),
            Self::Remove { node, .. } | Self::Renew { node } | Self::Text { node, .. } | Self::Class { node, .. }
            | Self::Style { node, .. } | Self::Number { node, .. } | Self::Label { node, .. } | Self::Press { node, .. } => all[0] = Some(node),
            Self::Sheet(_) | Self::Window(_) | Self::Settings(_) | Self::Commit => {}
        }
        all[nth].take().filter(|n| **n > small).map(|n| *n = small).is_some()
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
    Settings,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub tag: Tag,
    /// None for a paragraph, which holds other texts.
    pub text: Option<&'static str>,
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

/// Item 0 is the root.
#[derive(Clone)]
pub struct Page {
    pub items: Vec<Item>,
    pub sheets: Vec<(&'static str, &'static str)>,
    pub window: (f32, f32),
    /// Dark, scale, right to left.
    pub settings: (bool, f32, bool),
}

impl Page {
    pub fn new() -> Self {
        let root = Item {
            tag: Tag::Root, text: None, class: String::new(), style: "", numbers: Vec::new(), label: None,
            press: false, parent: 0, children: Vec::new(), live: true, kept: false,
        };
        Self { items: vec![root], sheets: vec![("base", BASE)], window: WINDOWS[0], settings: SETTINGS[0] }
    }

    /// The item and all below it, parents first.
    pub fn subtree(&self, item: usize) -> Vec<usize> {
        let mut all = vec![item];
        let mut at = 0;
        while at < all.len() {
            all.extend(&self.items[all[at]].children);
            at += 1;
        }
        all
    }

    fn nth(&self, n: usize, fits: impl Fn(usize) -> bool) -> Option<usize> {
        let all: Vec<_> = (1..self.items.len()).filter(|&i| fits(i)).collect();
        (!all.is_empty()).then(|| all[n % all.len()])
    }

    fn live(&self, n: usize) -> Option<usize> {
        self.nth(n, |i| self.items[i].live)
    }

    /// Boxes hold everything, a paragraph holds texts without children, and a text holds nothing.
    fn parent_for(&self, n: usize, child: &Item, not: &[usize]) -> usize {
        let fits = |i: usize| {
            let item = &self.items[i];
            let paragraph = item.tag == Tag::Text && item.text.is_none();
            item.live && !not.contains(&i) && (item.tag != Tag::Text || (paragraph && child.text.is_some()))
        };
        let all: Vec<_> = (0..self.items.len()).filter(|&i| fits(i)).collect();
        all[n % all.len()]
    }

    fn insert(&mut self, item: usize, parent: usize, at: usize, new: bool) -> Change {
        let children = &mut self.items[parent].children;
        let at = at % (children.len() + 1);
        let before = children.get(at).copied();
        children.insert(at, item);
        self.items[item].parent = parent;
        Change::Insert { item, parent, before, new }
    }

    fn unlink(&mut self, item: usize) {
        let parent = self.items[item].parent;
        self.items[parent].children.retain(|&c| c != item);
    }

    fn die(&mut self, item: usize, keep: bool) {
        self.unlink(item);
        for i in self.subtree(item) {
            (self.items[i].live, self.items[i].kept) = (false, keep);
        }
    }

    /// None when no node fits.
    pub fn change(&mut self, step: Step) -> Option<Change> {
        Some(match step {
            Step::Create { kind, parent, at, class, text } => {
                let (tag, text) = match kind % 6 {
                    0..=1 => (Tag::View, None),
                    2..=3 => (Tag::Text, Some(TEXTS[text])),
                    4 => (Tag::Text, None),
                    _ => (Tag::ScrollView, None),
                };
                let class = CLASSES[class].to_owned();
                let new = Item { tag, text, class, ..self.items[0].clone() };
                let new = Item { children: Vec::new(), ..new };
                let parent = self.parent_for(parent, &new, &[]);
                self.items.push(new);
                self.insert(self.items.len() - 1, parent, at, true)
            }
            Step::Move { node, parent, at } => {
                let item = self.live(node)?;
                let parent = self.parent_for(parent, &self.items[item], &self.subtree(item));
                self.unlink(item);
                self.insert(item, parent, at, false)
            }
            Step::Remove { node, keep } => {
                let item = self.live(node)?;
                self.die(item, keep);
                Change::Remove { item, keep }
            }
            Step::Renew { node } => {
                let old = self.live(node)?;
                let parent = self.items[old].parent;
                let at = self.items[parent].children.iter().position(|&c| c == old)?;
                self.die(old, false);
                let item = self.items.len();
                self.items.push(Item { children: Vec::new(), live: true, ..self.items[old].clone() });
                let before = self.items[parent].children.get(at).copied();
                self.items[parent].children.insert(at, item);
                Change::Renew { old, item, parent, before }
            }
            Step::PutBack { node, parent } => {
                let item = self.nth(node, |i| self.items[i].kept)?;
                Change::PutBack { item, parent: self.parent_for(parent, &self.items[item], &[]) }
            }
            Step::Text { node, text } => {
                let item = self.nth(node, |i| self.items[i].live && self.items[i].text.is_some())?;
                self.items[item].text = Some(TEXTS[text]);
                Change::Text(item)
            }
            Step::Class { node, class, leaf } => {
                let item = self.live(node)?;
                self.items[item].class = format!("{}{}", CLASSES[class], if leaf { " leaf" } else { "" });
                Change::Class(item)
            }
            Step::Style { node, style } => {
                let item = self.live(node)?;
                self.items[item].style = STYLES[style];
                Change::Style(item)
            }
            Step::Number { node, number } => {
                let item = self.live(node)?;
                let numbers = &mut self.items[item].numbers;
                numbers.retain(|n| n.0 != NUMBERS[number].0);
                if NUMBERS[number].2 != UNIT_UNSET {
                    numbers.push(NUMBERS[number]);
                }
                Change::Number(item, number)
            }
            Step::Label { node, label } => {
                let item = self.live(node)?;
                self.items[item].label = LABELS[label];
                Change::Label(item)
            }
            Step::Press { node, on } => {
                let item = self.live(node)?;
                self.items[item].press = on;
                Change::Press(item)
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
            Step::Window(window) => {
                self.window = WINDOWS[window];
                return None;
            }
            Step::Settings(settings) => {
                self.settings = SETTINGS[settings];
                Change::Settings
            }
            Step::Commit => return None,
        })
    }
}
