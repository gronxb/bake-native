//! The number may rise too often, never too seldom. A generated series of changes keeps the answers
//! a host would keep and compares each with a fresh search after every step.
use super::*;
use crate::style_keys::{UNIT_PERCENT, UNIT_UNSET};
use bake_host::MockHostConfig;
use std::ptr::null_mut;

type TestDoc = Doc<MockHostConfig>;

/// `Kind` and `Generated` have no step here: `each_change_is_seen_and_each_place_is_needed` has a page for each place.
const ALL: [Change; 11] = [
    Change::Document,
    Change::Viewport,
    Change::Frame,
    Change::Paint,
    Change::DirectColor,
    Change::DirectOpacity,
    Change::Moved,
    Change::Removed,
    Change::Cleared,
    Change::Layer,
    Change::OwnScreen,
];

/// `edge` just fills a page of 844 and no longer one of 844.3.
const SHEET: &str = "
    .fill { position: absolute; top: 0; left: 0; width: 390px; height: 844px }
    .part { position: absolute; top: 0; left: 0; width: 100%; height: 80% }
    .half { position: absolute; top: 0; left: 0; width: 390px; height: 500px }
    .edge { position: absolute; top: 0; left: 0; width: 390px; height: 633px }
    .low { position: absolute; top: 20px; left: 0; width: 390px; height: 844px }
    .flow { position: relative; flex: none; width: 390px; height: 844px } .gap { flex: none; height: 100px }
    .black { background: #000 } .white { background: #fff } .veil { background: rgba(0, 0, 0, 0.5) }
    .photo { background: url(photo.png) }
    .is-dark { color-scheme: dark } .is-light { color-scheme: light } .is-normal { color-scheme: normal }
    .gone { display: none } .unseen { visibility: hidden } .zero { opacity: 0 } .faint { opacity: 0.5 }
    .fades { transition: background-color 100ms linear, opacity 100ms linear }
    .flips { animation: flip 200ms linear }
    @keyframes flip { from { background-color: #000 } to { background-color: #fff } }";

const BODIES: [&str; 5] = [
    "",
    ":root { color-scheme: dark }",
    "body { background: #000 }",
    "body { background: #fff url(photo.png) }",
    "@media (prefers-color-scheme: dark) { body { background: #111 } }",
];

struct Rng(u64);

impl Rng {
    /// SplitMix64.
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^ (z >> 31)
    }

    fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }

    fn pick<T: Copy>(&mut self, from: &[T]) -> T {
        from[self.below(from.len())]
    }

    fn classes(&mut self) -> String {
        [
            self.pick(&["fill", "fill", "part", "part", "half", "edge", "edge", "low", "flow", "flow", "gap", ""]),
            self.pick(&["", "", "black", "white", "veil", "photo"]),
            self.pick(&["", "", "", "is-dark", "is-light", "is-normal"]),
            self.pick(&["", "", "", "", "", "", "gone", "unseen", "zero", "faint"]),
            self.pick(&["", "", "fades", "flips"]),
        ]
        .join(" ")
    }
}

struct Kept {
    page: *mut Node,
    version: u64,
    look: PageLook,
}

struct World {
    doc: Box<TestDoc>,
    rng: Rng,
    /// Every node in the tree but the root.
    nodes: Vec<*mut Node>,
    kept: Vec<Kept>,
    /// The pages this host asks about. Null: the root.
    pages: Vec<*mut Node>,
    now_ms: f64,
    size: (f32, f32),
}

fn new_doc() -> Box<TestDoc> {
    TestDoc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID)
}

unsafe fn version(doc: &TestDoc) -> u64 {
    *doc.page_background_changes_ptr()
}

unsafe fn look(doc: &TestDoc, page: *mut Node) -> PageLook {
    doc.page_look(page, 0, 0)
}

/// The answer of a search that leaves no marks, so that it cannot help the one under test.
unsafe fn fresh(doc: &TestDoc, page: *mut Node) -> PageLook {
    let nodes = || std::iter::once(doc.root).chain(doc.nodes.iter().copied());
    let marks: Vec<bool> = nodes().map(|n| (*n).page_asked.get()).collect();
    let state = &doc.page_background;
    let (fills, known) = (state.fills.get(), state.known.take());
    let answer = look(doc, page);
    for (node, mark) in nodes().zip(marks) {
        (*node).page_asked.set(mark);
    }
    state.fills.set(fills);
    state.known.set(known);
    answer
}

impl World {
    unsafe fn new(seed: u64, muted: Option<Change>) -> Self {
        let mut doc = new_doc();
        doc.page_background.muted = muted;
        doc.load_stylesheet(SHEET);
        doc.commit(390., 844.);
        let mut rng = Rng(seed);
        // A host that never asks about the root sees changes the root's own search would report.
        let pages = if rng.below(3) == 0 { vec![] } else { vec![null_mut()] };
        Self { doc, rng, nodes: Vec::new(), kept: Vec::new(), pages, now_ms: 0., size: (390., 844.) }
    }

    unsafe fn inside(node: *mut Node, mut maybe: *mut Node) -> bool {
        while !maybe.is_null() && maybe != node {
            maybe = (*maybe).parent;
        }
        maybe == node
    }

    unsafe fn place(&mut self, node: *mut Node) {
        let mut parents = vec![self.doc.root];
        parents.extend(self.nodes.iter().copied().filter(|&n| !Self::inside(node, n)));
        // The last nodes too: deep trees reach the wrappers inside a page.
        let parent = if self.rng.below(2) == 0 { parents[parents.len() - 1] } else { self.rng.pick(&parents) };
        // An app has no name for the boxes that the page paints itself.
        let siblings: Vec<_> =
            (*parent).children.iter().copied().filter(|&c| c != node && (*c).page_box().is_none()).collect();
        let before = if siblings.is_empty() || self.rng.below(2) == 0 { null_mut() } else { self.rng.pick(&siblings) };
        self.doc.insert_node(parent, node, before);
    }

    unsafe fn commit(&mut self) {
        self.doc.commit(self.size.0, self.size.1);
    }

    unsafe fn step(&mut self) -> &'static str {
        let node = if self.nodes.is_empty() { null_mut() } else { self.rng.pick(&self.nodes) };
        match self.rng.below(25) {
            _ if node.is_null() => self.add(),
            0 | 1 if self.nodes.len() < 12 => self.add(),
            2 | 3 => {
                let gone: Vec<_> = self.nodes.iter().copied().filter(|&n| Self::inside(node, n)).collect();
                self.nodes.retain(|n| !gone.contains(n));
                self.pages.retain(|p| !gone.contains(p));
                self.kept.retain(|k| !gone.contains(&k.page));
                self.doc.remove_node((*node).parent, node);
                "remove"
            }
            4 | 5 => {
                self.place(node);
                "move"
            }
            24 => {
                let gone: Vec<_> = self.nodes.iter().copied().filter(|&n| n != node && Self::inside(node, n)).collect();
                self.nodes.retain(|n| !gone.contains(n));
                self.pages.retain(|p| !gone.contains(p));
                self.kept.retain(|k| !gone.contains(&k.page));
                self.doc.clear_children(node);
                "clear"
            }
            6..=8 => {
                if self.rng.below(3) == 0 {
                    // The animation alone: any other change on the box hides whether its first frame is told.
                    let old = &(*node).classes;
                    let mut classes: Vec<_> = old.iter().filter(|c| *c != "flips").cloned().collect();
                    if classes.len() == old.len() {
                        classes.push("flips".to_owned());
                    }
                    self.doc.set_class_list(node, &classes.join(" "));
                    return "animation class";
                }
                let classes = self.rng.classes();
                self.doc.set_class_list(node, &classes);
                "class"
            }
            9 => {
                let node = if self.rng.below(3) == 0 { self.doc.root } else { node };
                let argb = self.rng.pick(&[0xff00_0000u32, 0xffff_ffff, 0]);
                self.doc.set_style(node, StyleKey::BackgroundColor, f64::from(argb), UNIT_POINT);
                "inline background"
            }
            10 => {
                self.doc.set_on_own_screen(node);
                "own screen"
            }
            11 => {
                self.doc.show_modal(node);
                "open overlay"
            }
            12 => {
                match self.rng.below(2) {
                    0 => self.doc.hide_overlay(node),
                    _ => {
                        self.doc.request_close();
                    }
                }
                "close overlay"
            }
            13 => {
                let dark = !self.doc.dark_mode;
                self.doc.set_environment(dark, 2., false, "en");
                "system mode"
            }
            14 => {
                let body = self.rng.pick(&BODIES);
                self.doc.set_stylesheet("theme", body);
                "stylesheet"
            }
            15 => {
                // Often by less than half a pixel: then no style is worked out again, and only `Viewport` tells.
                self.size = match self.size {
                    (390., 844.) if self.rng.below(4) != 0 => (390., 844.3),
                    (390., 844.3) if self.rng.below(4) != 0 => (390., 844.),
                    _ => self.rng.pick(&[(390., 844.), (844., 390.), (390., 844.3), (390., 600.)]),
                };
                self.commit();
                "viewport"
            }
            16 | 17 => {
                self.now_ms += 30.;
                if self.rng.below(2) == 0 {
                    self.doc.tick_motion_and_flush(self.now_ms);
                } else {
                    self.doc.tick_motion(self.now_ms);
                }
                "motion"
            }
            18 | 19 => {
                // Often a page itself: its size alone can turn a box of the same size into its background.
                let pages: Vec<_> = self.pages.iter().copied().filter(|p| !p.is_null()).collect();
                let node = if pages.is_empty() || self.rng.below(2) == 0 { node } else { self.rng.pick(&pages) };
                let (key, values): (_, &[f64]) = self.rng.pick(&[
                    (StyleKey::Width, &[390., 100.][..]),
                    (StyleKey::Height, &[844., 844., 500., 0.][..]),
                    (StyleKey::Order, &[-1., 1.][..]),
                    (StyleKey::ZIndex, &[-1., 5.][..]),
                ]);
                if self.rng.below(4) == 0 {
                    self.doc.set_style(node, key, 0., UNIT_UNSET);
                } else {
                    let value = self.rng.pick(values);
                    self.doc.set_style(node, key, value, UNIT_POINT);
                }
                "inline size or order"
            }
            20 => {
                self.doc.set_opacity_direct(node, self.rng.pick(&[0., 0.5, 1.]));
                "direct opacity"
            }
            21 => {
                let values = [(0., UNIT_POINT), (0.5, UNIT_POINT), (1., UNIT_POINT), (0., UNIT_UNSET)];
                let (value, unit) = self.rng.pick(&values);
                self.doc.set_style(node, StyleKey::Opacity, value, unit);
                "inline opacity"
            }
            _ => {
                self.commit();
                "commit"
            }
        }
    }

    unsafe fn add(&mut self) -> &'static str {
        let node = self.doc.create_node(Tag::View);
        let classes = self.rng.classes();
        self.doc.set_class_list(node, &classes);
        self.place(node);
        self.nodes.push(node);
        if self.rng.below(3) == 0 {
            self.pages.push(node);
        }
        "add"
    }

    /// The first answer that is kept and wrong.
    unsafe fn first_wrong(&mut self, steps: usize) -> Option<String> {
        let mut history = Vec::new();
        for _ in 0..steps {
            history.push(self.step());
            let now = version(&self.doc);
            for kept in &self.kept {
                if kept.version == now && kept.look != fresh(&self.doc, kept.page) {
                    let page = if kept.page.is_null() { "the root" } else { "a page" };
                    return Some(format!("{page} is no longer {:?}, after {history:?}", kept.look));
                }
            }
            // Not after every step, so that one signal does not hide that another one is missing.
            if self.pages.is_empty() || self.rng.below(2) == 0 {
                continue;
            }
            let page = self.rng.pick(&self.pages);
            self.kept.retain(|k| k.page != page);
            self.kept.push(Kept { page, version: now, look: look(&self.doc, page) });
        }
        None
    }
}

/// Enough that the rarest signals (`DirectColor`, `Cleared`) are missed when they are not sent.
const SEEDS: u64 = 800;
const STEPS: usize = 150;

fn first_wrong(mut seeds: std::ops::Range<u64>, muted: Option<Change>) -> Option<String> {
    seeds.find_map(|seed| unsafe {
        World::new(seed, muted).first_wrong(STEPS).map(|wrong| format!("seed {seed}: {wrong}"))
    })
}

#[test]
fn a_kept_answer_is_the_answer_of_a_fresh_search() {
    const PART: u64 = SEEDS / 8;
    let wrong: Vec<_> = std::thread::scope(|threads| {
        let parts: Vec<_> =
            (0..8).map(|i| threads.spawn(move || first_wrong(i * PART..(i + 1) * PART, None))).collect();
        parts.into_iter().filter_map(|part| part.join().unwrap()).collect()
    });
    assert_eq!(wrong, [""; 0]);
}

/// Calibration: without one of the signals the generated changes find a wrong answer.
#[test]
fn every_signal_is_needed() {
    let idle: Vec<_> = std::thread::scope(|threads| {
        let runs = ALL.map(|s| (s, threads.spawn(move || first_wrong(0..SEEDS, Some(s)))));
        runs.into_iter().filter_map(|(s, run)| run.join().unwrap().is_none().then_some(s)).collect()
    });
    assert_eq!(idle, [], "nobody misses these signals");
}

/// Each way a box that did not fill the page becomes the one that does, or stops being it. The
/// answer turns round every time, so a number that stays is a wrong bar on the screen.
#[test]
fn a_box_that_starts_or_stops_filling_the_page_raises_the_number() {
    /// Page, a gap of 100px in the flow, the black box, a white page after it.
    struct Boxes {
        page: *mut Node,
        gap: *mut Node,
        black: *mut Node,
    }
    type Change = unsafe fn(&mut TestDoc, &Boxes);
    unsafe {
        let cases: [(&str, &str, bool, Change); 13] = [
            ("a new box in front of the others", "gone", true, |doc, b| {
                let new = doc.create_node(Tag::View);
                doc.set_class_list(new, "fill black");
                doc.insert_node(b.page, new, b.gap);
            }),
            ("a box moved here from another parent", "gone", true, |doc, b| {
                let (other, new) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
                doc.set_class_list(new, "fill black");
                doc.insert_node(b.gap, other, null_mut());
                doc.insert_node(other, new, null_mut());
                doc.commit(390., 844.);
                doc.insert_node(b.page, new, b.gap);
            }),
            ("removed", "fill black", false, |doc, b| doc.remove_node(b.page, b.black)),
            ("behind the white page in the tree", "fill black", false, |doc, b| {
                doc.insert_node(b.page, b.black, null_mut());
            }),
            ("order", "flow black", true, |doc, b| doc.set_style(b.black, StyleKey::Order, -1., UNIT_POINT)),
            ("position", "flow black", true, |doc, b| doc.set_class_list(b.black, "fill black")),
            ("top", "low black", true, |doc, b| doc.set_class_list(b.black, "fill black")),
            ("a gap above it that goes", "flow black", true, |doc, b| doc.set_class_list(b.gap, "gone")),
            ("size", "half black", true, |doc, b| doc.set_style(b.black, StyleKey::Height, 844., UNIT_POINT)),
            ("display", "fill black gone", true, |doc, b| doc.set_class_list(b.black, "fill black")),
            ("visibility", "fill black", false, |doc, b| doc.set_class_list(b.black, "fill black unseen")),
            ("a background that starts", "fill", true, |doc, b| doc.set_class_list(b.black, "fill black")),
            ("a background that ends", "fill black", false, |doc, b| doc.set_class_list(b.black, "fill")),
        ];
        for (what, class, becomes_dark, change) in cases {
            let mut doc = new_doc();
            doc.load_stylesheet(SHEET);
            let mut add = |parent: Option<*mut Node>, class: &str| {
                let node = doc.create_node(Tag::View);
                doc.set_class_list(node, class);
                let parent = parent.unwrap_or(doc.root);
                doc.insert_node(parent, node, null_mut());
                node
            };
            let page = add(None, "fill");
            let boxes = Boxes { page, gap: add(Some(page), "gap"), black: add(Some(page), class) };
            add(Some(page), "fill white");
            doc.commit(390., 844.);
            for asked in [null_mut(), page] {
                assert_eq!(look(&doc, asked).page_is_dark, !becomes_dark, "{what}: before");
            }
            let before = version(&doc);
            change(&mut doc, &boxes);
            doc.commit(390., 844.);
            assert_ne!(version(&doc), before, "{what}");
            for asked in [null_mut(), page] {
                assert_eq!(look(&doc, asked).page_is_dark, becomes_dark, "{what}: after");
            }
        }
    }
}

/// The root gets another size, as in a card or after a rotation: a box that was too small fills it.
#[test]
fn a_root_of_another_size_raises_the_number() {
    unsafe {
        let mut doc = new_doc();
        doc.load_stylesheet(SHEET);
        for class in ["half black", "part white"] {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(doc.root, node, null_mut());
        }
        doc.commit(390., 844.);
        assert!(!look(&doc, null_mut()).page_is_dark, "500px of 844px are a card");
        let before = version(&doc);
        doc.commit(390., 600.);
        assert_ne!(version(&doc), before);
        assert!(look(&doc, null_mut()).page_is_dark, "500px of 600px are the page");
    }
}

/// A pushed page gets shorter around a box that keeps its frame. Nobody asked about the root, so
/// only the page's own size tells.
#[test]
fn a_page_of_another_size_raises_the_number() {
    unsafe {
        let mut doc = new_doc();
        doc.load_stylesheet(SHEET);
        let [page, black] = ["fill white", "half black"].map(|class| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            node
        });
        doc.insert_node(doc.root, page, null_mut());
        doc.insert_node(page, black, null_mut());
        doc.commit(390., 844.);
        assert!(!look(&doc, page).page_is_dark, "500px of 844px are a card");
        let before = version(&doc);
        doc.set_style(page, StyleKey::Height, 500., UNIT_POINT);
        doc.commit(390., 844.);
        assert_ne!(version(&doc), before);
        assert!(look(&doc, page).page_is_dark, "500px of 500px are the page");
    }
}

/// The search goes by the order in the tree, where the first page of a stack comes first. So a
/// `z-index` changes no answer, and the number may stay.
#[test]
fn a_z_index_changes_no_answer() {
    unsafe {
        let mut doc = new_doc();
        doc.load_stylesheet(SHEET);
        let [_, black] = ["fill white", "fill black"].map(|class| {
            let node = doc.create_node(Tag::View);
            doc.set_class_list(node, class);
            doc.insert_node(doc.root, node, null_mut());
            node
        });
        for z in [0., 5., -1.] {
            doc.set_style(black, StyleKey::ZIndex, z, UNIT_POINT);
            doc.commit(390., 844.);
            assert!(!look(&doc, null_mut()).page_is_dark, "z-index {z}");
        }
    }
}

/// A page with a list that grows and a text under it, and a host that asked about both pages.
unsafe fn page_with_a_list() -> (Box<TestDoc>, *mut Node, *mut Node, *mut Node) {
    let mut doc = new_doc();
    doc.load_stylesheet(
        ".page { width: 390px; height: 844px; background: #000 }
         .list { width: 390px; min-height: 844px; flex-shrink: 0 } .row { height: 60px }",
    );
    let page = doc.create_node(Tag::View);
    let list = doc.create_node(Tag::View);
    let title = doc.create_node(Tag::Text);
    doc.set_class_list(page, "page");
    doc.set_class_list(list, "list");
    doc.set_text(title, "0");
    doc.insert_node(doc.root, page, null_mut());
    doc.insert_node(page, list, null_mut());
    doc.insert_node(page, title, null_mut());
    doc.commit(390., 844.);
    assert!(look(&doc, null_mut()).page_is_dark);
    assert!(look(&doc, page).page_is_dark);
    (doc, page, list, title)
}

#[test]
fn text_transforms_and_new_rows_need_no_search() {
    unsafe {
        let (mut doc, page, list, title) = page_with_a_list();
        let before = version(&doc);
        for i in 0..100 {
            doc.set_text(title, &format!("{i} seconds"));
            doc.commit(390., 844.);
        }
        assert_eq!(version(&doc), before, "text");
        for i in 0..100 {
            doc.set_style(page, StyleKey::TranslateX, f64::from(i), UNIT_POINT);
            doc.commit(390., 844.);
            doc.set_style(list, StyleKey::TranslateX, f64::from(i), UNIT_PERCENT);
            doc.commit(390., 844.);
        }
        assert_eq!(version(&doc), before, "transforms");
        for _ in 0..100 {
            let row = doc.create_node(Tag::View);
            doc.set_class_list(row, "row");
            doc.insert_node(list, row, null_mut());
            doc.commit(390., 844.);
        }
        assert!(doc.layout.frame((*list).layout_id).h >= 6000., "calibration: the list grew");
        assert_eq!(version(&doc), before, "list rows");
        for _ in 0..50 {
            let last = *(&(*list).children).last().unwrap();
            doc.remove_node(list, last);
            doc.commit(390., 844.);
        }
        assert_eq!(version(&doc), before, "removed rows");
        doc.set_style(list, StyleKey::BackgroundColor, f64::from(0xffff_ffffu32), UNIT_POINT);
        assert_ne!(version(&doc), before, "calibration: the page's own colour");
    }
}

#[test]
fn a_color_animation_needs_one_search_per_frame_and_none_after_it() {
    unsafe {
        let mut doc = new_doc();
        doc.load_stylesheet(SHEET);
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "fill white fades");
        doc.insert_node(doc.root, page, null_mut());
        doc.commit(390., 844.);
        assert!(!look(&doc, page).page_is_dark);
        doc.set_class_list(page, "fill black fades");
        doc.commit(390., 844.);
        let mut answers = Vec::new();
        for frame in 0..=5 {
            let before = version(&doc);
            doc.tick_motion_and_flush(1000. + f64::from(frame) * 20.);
            // The first frame still paints the old colour.
            assert_eq!(version(&doc), before + u64::from(frame > 0), "frame {frame}");
            answers.push(look(&doc, page).page_is_dark);
        }
        assert_eq!((answers[0], answers[5]), (false, true), "{answers:?}");
        let before = version(&doc);
        for frame in 0..10 {
            doc.tick_motion_and_flush(2000. + f64::from(frame) * 20.);
            doc.commit(390., 844.);
        }
        assert_eq!(version(&doc), before);
    }
}

/// The box keeps its own white. The animation paints it black in the commit that starts it, before the first tick.
#[test]
fn the_first_frame_of_an_animation_raises_the_number() {
    for muted in [None, Some(Change::Paint)] {
        unsafe {
            let mut doc = new_doc();
            doc.load_stylesheet(SHEET);
            let page = doc.create_node(Tag::View);
            doc.set_class_list(page, "fill white");
            doc.insert_node(doc.root, page, null_mut());
            doc.commit(390., 844.);
            assert!(!look(&doc, null_mut()).page_is_dark);
            doc.page_background.muted = muted;
            let before = version(&doc);
            doc.set_class_list(page, "fill white flips");
            doc.commit(390., 844.);
            assert_eq!(version(&doc) != before, muted.is_none(), "without {muted:?}");
            assert!(fresh(&doc, null_mut()).page_is_dark, "the first frame is black");
            assert_eq!(look(&doc, null_mut()).page_is_dark, muted.is_none(), "a kept answer without {muted:?}");
        }
    }
}

/// A fade from a `ViewRef` skips the commit. It costs a search where the page starts to show through
/// the box and where it no longer does, and none on the frames between. Those two steps of a positioned
/// box can change what is painted on top, so its view gets them with the next commit, and so does the answer.
#[test]
fn a_direct_fade_raises_the_number_only_where_it_starts_and_ends() {
    for (position, waits) in [("static", false), ("absolute", true)] {
        unsafe {
            let mut doc = new_doc();
            doc.load_stylesheet(SHEET);
            let page = doc.create_node(Tag::View);
            doc.set_class_list(page, "black");
            let style = format!("position: {position}; width: 390px; height: 844px; flex-shrink: 0");
            doc.set_attr(page, "style", Some(&style));
            doc.insert_node(doc.root, page, null_mut());
            doc.commit(390., 844.);
            assert_eq!(look(&doc, null_mut()).page_argb, 0xff00_0000);
            for (opacity, rises, argb) in
                [(0.9, 1, 0), (0.5, 0, 0), (0.1, 0, 0), (0., 0, 0), (0.1, 0, 0), (0.9, 0, 0), (1., 1, 0xff00_0000)]
            {
                let before = version(&doc);
                let shown = look(&doc, null_mut());
                doc.set_opacity_direct(page, opacity);
                if waits && rises > 0 {
                    assert_eq!((version(&doc), look(&doc, null_mut())), (before, shown), "{position}, before the commit");
                    doc.commit(390., 844.);
                }
                assert_eq!(version(&doc), before + rises, "{position}, to {opacity}");
                assert_eq!(look(&doc, null_mut()).page_argb, argb, "{position}, at {opacity}");
            }
        }
    }
}

/// A modal costs a search where it opens and where it closes, and none on the frames while it is open.
#[test]
fn a_modal_raises_the_number_where_it_opens_and_closes() {
    for window in [None, Some((400., 900.))] {
        unsafe {
            let mut doc = new_doc();
            doc.load_stylesheet(SHEET);
            if let Some((w, h)) = window {
                doc.set_modal_viewport(w, h, 0., 0., 0., 0.);
            }
            let page = doc.create_node(Tag::View);
            doc.set_class_list(page, "fill black");
            doc.insert_node(doc.root, page, null_mut());
            doc.commit(390., 844.);
            assert_eq!(look(&doc, null_mut()).page_argb, 0xff00_0000);
            let mut rises = Vec::new();
            for open in [true, false] {
                let before = version(&doc);
                if open { doc.show_modal(page) } else { doc.hide_overlay(page) }
                let told = version(&doc);
                doc.commit(390., 844.);
                assert_eq!(look(&doc, null_mut()).page_argb, if open { 0 } else { 0xff00_0000 }, "{window:?}");
                let shown = version(&doc);
                for _ in 0..10 {
                    mark_dirty(page, DIRTY_VISUAL);
                    doc.commit(390., 844.);
                }
                rises.push((told - before, shown - told, version(&doc) - shown));
            }
            assert_eq!(rises, [(1, 0, 0), (1, 0, 0)], "at the change, in its commit, in ten more: {window:?}");
        }
    }
}

#[test]
fn each_document_has_its_own_number() {
    unsafe {
        let (mut one, page, ..) = page_with_a_list();
        let (other, ..) = page_with_a_list();
        let before = (version(&one), version(&other));
        one.set_class_list(page, "");
        one.commit(390., 844.);
        assert_ne!(version(&one), before.0);
        assert_eq!(version(&other), before.1);
    }
}
