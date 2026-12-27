//! The rows of a random list, the steps that change it, and the app's description of the page.
//! The description is the model. Nothing in it is read back from a document.
use crate::screen_model::{SETTINGS, WINDOWS, picker};

/// How the slots and what is in a row look. No rule counts slots: their number is up to the host.
pub const SHEET: &str = "
    .list { flex-shrink: 0 } .slot { overflow: hidden; width: 100% } .gone { display: none }
    .card { background-color: var(--tone, #ddeeff); border: 2px solid #334455; border-radius: 8px }
    .tone { --tone: #ffcc00 } .pad { padding: 6px; margin: 3px 5px } .turn { transform: translateX(5px) rotate(10deg) }
    .side { flex-direction: row } .clip { overflow: hidden; opacity: 0.5 }
    .wide { width: 90px } @media (min-width: 350px) { .wide { width: 300px } }
    .open .word { color: #00aa00; padding-left: 9px } .word { font-size: 13px }";
pub const CLASSES: [&str; 8] = ["", "card", "card tone pad", "turn card", "side pad", "clip card", "wide card", "open card"];
pub const WORDS: [&str; 5] = ["a", "some words", "a longer text that has to wrap on a small screen", "한국어 text", "last"];
pub const LABELS: [Option<&str>; 3] = [None, Some("Close"), Some("Open")];
/// The height of every row, in px.
pub const HEIGHTS: [f32; 3] = [40., 52., 33.5];
/// The height of the list, in px.
pub const PORTS: [f32; 3] = [200., 120., 333.];
/// How many rows the app keeps at `Step::Count`.
pub const COUNTS: [usize; 6] = [0, 1, 3, 12, 40, 7];
/// Places to scroll to: sevenths of the range, and one past its end.
pub const PLACES: usize = 9;

/// What a row shows. The numbers are places in the lists above.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look { pub class: usize, pub words: usize, pub label: usize, pub press: bool, pub more: bool }

impl Look {
    /// Another look for each of 240 numbers. Neighbours have other words.
    pub fn of(n: usize) -> Self {
        Self { class: n % CLASSES.len(), words: n % WORDS.len(), label: n % LABELS.len(), press: n % 2 == 0, more: n % 16 > 11 }
    }
}

/// A step that does not fit the list does nothing, so each part of a history is a history too.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Step {
    Commit,
    Insert { at: usize, look: usize },
    Remove { at: usize },
    Swap { a: usize, b: usize },
    Look { at: usize, look: usize },
    Count(usize),
    RowHeight(usize),
    ListHeight(usize),
    Window(usize),
    Settings(usize),
    Show(bool),
    /// The user scrolls: the host moves its view and binds the rows at once.
    UserScroll(usize),
    /// `scrollTo` of the app.
    AppScroll(usize),
    /// `scrollToIndex`, and `scrollToEnd` for the last place.
    ToRow(usize),
}

/// The kinds of step, as `kind` names them.
pub const KINDS: [&str; 13] = [
    "Insert", "Remove", "Swap", "Look", "Count", "RowHeight", "ListHeight", "Window", "Settings", "Show", "UserScroll", "AppScroll", "ToRow",
];

impl Step {
    pub fn kind(self) -> String {
        format!("{self:?}").split([' ', '(']).next().unwrap().to_owned()
    }
}

/// What the app wants on the page.
#[derive(Clone, Debug)]
pub struct Page {
    pub rows: Vec<Look>,
    pub height: usize,
    pub port: usize,
    pub window: (f32, f32),
    pub settings: (bool, f32, bool),
    pub shown: bool,
}

impl Page {
    pub fn new() -> Self {
        Self { rows: (0..12).map(Look::of).collect(), height: 0, port: 0, window: WINDOWS[0], settings: SETTINGS[0], shown: true }
    }

    pub fn row_height(&self) -> f32 {
        HEIGHTS[self.height]
    }

    pub fn list_height(&self) -> f32 {
        PORTS[self.port]
    }

    /// The largest offset of the list.
    pub fn end(&self) -> f32 {
        (self.rows.len() as f32 * self.row_height() - self.list_height()).max(0.)
    }

    /// The offset that a scroll step asks for.
    pub fn place(&self, place: usize) -> f32 {
        if place + 1 == PLACES { self.end() + 500. } else { self.end() * place as f32 / 7. }
    }

    /// Changes the description. The scrolls belong to the host.
    pub fn change(&mut self, step: Step) {
        let count = self.rows.len();
        match step {
            Step::Insert { at, look } => self.rows.insert(at.min(count), Look::of(look)),
            Step::Remove { at } if count > 0 => { self.rows.remove(at % count); }
            Step::Swap { a, b } if count > 0 => self.rows.swap(a % count, b % count),
            Step::Look { at, look } if count > 0 => self.rows[at % count] = Look::of(look),
            Step::Count(n) => {
                self.rows.truncate(COUNTS[n]);
                self.rows.extend((self.rows.len()..COUNTS[n]).map(Look::of));
            }
            Step::RowHeight(n) => self.height = n,
            Step::ListHeight(n) => self.port = n,
            Step::Window(n) => self.window = WINDOWS[n],
            Step::Settings(n) => self.settings = SETTINGS[n],
            Step::Show(shown) => self.shown = shown,
            _ => {}
        }
    }
}

/// `commits` commits with one or two steps before each.
pub fn random(seed: u64, commits: usize) -> Vec<Step> {
    let mut pick = picker(seed);
    let mut history = vec![Step::Commit];
    let mut shown = true;
    for _ in 0..commits {
        for _ in 0..1 + pick(2) {
            // Most changes come near the start, where the rows are on the screen more often.
            let at = if pick(3) == 0 { pick(40) } else { pick(8) };
            let step = match pick(18) {
                0 | 1 => Step::Insert { at, look: pick(240) },
                2 | 3 => Step::Remove { at },
                4 => Step::Swap { a: at, b: pick(12) },
                5 | 6 => Step::Look { at, look: pick(240) },
                7 | 8 => Step::Count(pick(COUNTS.len())),
                9 => Step::RowHeight(pick(HEIGHTS.len())),
                10 => Step::ListHeight(pick(PORTS.len())),
                11 => Step::Window(pick(WINDOWS.len())),
                12 => Step::Settings(pick(SETTINGS.len())),
                13 => Step::Show(!shown),
                14 => Step::AppScroll(pick(PLACES)),
                15 => Step::ToRow(pick(PLACES)),
                _ => Step::UserScroll(pick(PLACES)),
            };
            // A hidden list soon comes back.
            let step = if !shown && pick(2) == 0 { Step::Show(true) } else { step };
            if let Step::Show(now) = step { shown = now }
            history.push(step);
        }
        history.push(Step::Commit);
    }
    history
}
