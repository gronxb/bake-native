//! Each block keeps whether a margin in it may go through its upper edge, until something in it changes (Taffy patch 28). After
//! every change the boxes lie where those of a new page with the same styles do, which remembers nothing.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
#[path = "support/screen_model.rs"]
#[allow(dead_code)]
mod screen_model;
use bake_core::events::bounding_client_rect;
use bake_core::node::Node;
use bake_core::tags::Tag;
use screen_model::picker;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SHEET: &str = "body { margin: 0 } .box { display: block } \
    .em { margin-top: 0.5em } .rem { margin-top: 0.5rem } .over:hover { margin-top: 9px } .off:hover { display: none } \
    @media (min-width: 250px) { .wide { margin-top: 12px } .hide { display: none } } \
    @media (max-height: 150px) { .low { margin-top: -5px } }";
const CLASSES: [&str; 9] = ["", "", "em", "rem", "over", "off", "wide", "hide", "low"];
const STYLES: [&str; 16] = [
    "height: 50px",
    "height: 50px",
    "height: 50px",
    "height: 30px; margin-top: 20px",
    "height: 50px; margin-top: 7px",
    "",
    "margin-bottom: 11px",
    "height: 0",
    "height: 50px; padding-top: 1px",
    "height: 50px; border-top: 1px solid",
    "height: 50px; overflow: hidden",
    "height: 50px; position: absolute",
    "height: 50px; display: none; margin-top: 20px",
    "height: 50px; display: flex",
    "min-height: 20px",
    "margin-top: 5%",
];
/// The one of `STYLES` that makes a flex box.
const FLEX: usize = 13;
const ROOT_SIZES: [&str; 3] = ["", "html { font-size: 20px }", "html { font-size: 30px }"];

#[derive(Clone)]
struct Item {
    id: usize,
    /// The id of the box around it; 0 is the measured one on the page.
    parent: usize,
    style: usize,
    class: usize,
    font: usize,
    hidden: bool,
}

/// The boxes, parents before their children and siblings in order.
#[derive(Clone)]
struct Page {
    items: Vec<Item>,
    window: (f32, f32),
    root_size: usize,
    hovered: Option<usize>,
}

struct Shown {
    doc: Box<MockDoc>,
    nodes: Vec<(usize, *mut Node)>,
}

impl Shown {
    fn node(&self, id: usize) -> *mut Node {
        self.nodes.iter().find(|(other, _)| *other == id).unwrap().1
    }

    unsafe fn dress(&mut self, item: &Item) {
        let node = self.node(item.id);
        self.doc.set_class_list(node, &format!("box {}", CLASSES[item.class]));
        let hidden = if item.hidden { "; display: none" } else { "" };
        self.doc.set_attr(node, "style", Some(&format!("{}; font-size: {}px{hidden}", STYLES[item.style], 10 + 10 * item.font)));
    }

    unsafe fn add(&mut self, item: &Item, before: Option<usize>) {
        let node = self.doc.create_node(Tag::View);
        self.nodes.push((item.id, node));
        self.dress(item);
        let (parent, before) = (self.node(item.parent), before.map_or(null_mut(), |id| self.node(id)));
        self.doc.insert_node(parent, node, before);
    }

    unsafe fn finish(&mut self, page: &Page) {
        self.doc.set_stylesheet("size", ROOT_SIZES[page.root_size]);
        let hovered = page.hovered.map_or(null_mut(), |id| self.node(id));
        self.doc.input.set_hover(hovered);
        self.doc.commit(page.window.0, page.window.1);
    }

    unsafe fn new(page: &Page) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(SHEET);
        let (root, outer) = (doc.root, doc.create_node(Tag::View));
        doc.set_attr(outer, "style", Some("display: block; position: absolute; top: 0; width: 100px"));
        doc.insert_node(root, outer, null_mut());
        let mut shown = Self { doc, nodes: vec![(0, outer)] };
        for item in &page.items {
            shown.add(item, None);
        }
        shown.finish(page);
        shown
    }

    fn places(&self, page: &Page) -> Vec<(usize, [f32; 4])> {
        let ids = std::iter::once(0).chain(page.items.iter().map(|item| item.id));
        ids.map(|id| {
            let rect = unsafe { bounding_client_rect(self.node(id)) };
            (id, [rect.x, rect.y, rect.w, rect.h])
        })
        .collect()
    }
}

/// Changes one thing of the page and of what is shown of it. Says what.
unsafe fn change(page: &mut Page, shown: &mut Shown, pick: &mut impl FnMut(usize) -> usize, next: &mut usize) -> String {
    let at = pick(page.items.len());
    match pick(15) {
        0..=2 => page.items[at].style = pick(STYLES.len()),
        3..=5 => page.items[at].class = pick(CLASSES.len()),
        6 => page.items[at].font = pick(3),
        // Changes in a hidden box count when it is shown again.
        12..=14 => page.items[at].hidden = !page.items[at].hidden,
        7 => {
            page.window = ([280., 240.][pick(2)], [160., 140.][pick(2)]);
            return format!("window {:?}", page.window);
        }
        8 => {
            page.hovered = (pick(4) > 0).then_some(page.items[at].id);
            return format!("hover {:?}", page.hovered);
        }
        9 => {
            page.root_size = pick(ROOT_SIZES.len());
            return format!("root size {}", page.root_size);
        }
        10 => {
            let mut gone = vec![page.items[at].id];
            for item in &page.items {
                if gone.contains(&item.parent) {
                    gone.push(item.id);
                }
            }
            if gone.len() == page.items.len() {
                return "nothing".into();
            }
            if page.hovered.is_some_and(|id| gone.contains(&id)) {
                page.hovered = None;
                shown.doc.input.set_hover(null_mut());
            }
            let (parent, node) = (shown.node(page.items[at].parent), shown.node(gone[0]));
            shown.doc.remove_node(parent, node);
            page.items.retain(|item| !gone.contains(&item.id));
            return format!("without {gone:?}");
        }
        _ => {
            let sibling = page.items[at].clone();
            let item = Item { id: *next, parent: sibling.parent, style: pick(STYLES.len()), class: pick(CLASSES.len()), font: 0, hidden: false };
            *next += 1;
            shown.add(&item, Some(sibling.id));
            page.items.insert(at, item.clone());
            return format!("{} {:?} {:?} before {}", item.id, STYLES[item.style], CLASSES[item.class], sibling.id);
        }
    }
    let item = page.items[at].clone();
    shown.dress(&item);
    let hidden = if item.hidden { ", hidden" } else { "" };
    format!("{} {:?} {:?} font {}{hidden}", item.id, STYLES[item.style], CLASSES[item.class], item.font)
}

#[test]
fn a_changed_page_lies_like_a_new_one() {
    let (mut moved, mut steps) = (0, 0);
    for seed in 0..150 {
        let mut pick = picker(seed);
        let mut page = Page { items: Vec::new(), window: (280., 160.), root_size: 0, hovered: None };
        for id in 1..=10 {
            // Mostly boxes in each other, as a margin goes through many of them only then.
            let parent = if pick(4) > 0 { id - 1 } else { pick(id) };
            page.items.push(Item { id, parent, style: pick(8), class: 0, font: 0, hidden: false });
        }
        // Boxes that are no block keep no answer of their own.
        for id in 11..=14 {
            page.items.push(Item { id, parent: 1 + pick(10), style: FLEX, class: 0, font: 0, hidden: false });
        }
        let mut next = 15;
        unsafe {
            let mut shown = Shown::new(&page);
            let mut before = shown.places(&page);
            let mut said = Vec::new();
            for _ in 0..40 {
                said.push(change(&mut page, &mut shown, &mut pick, &mut next));
                shown.finish(&page);
                let (got, want) = (shown.places(&page), Shown::new(&page).places(&page));
                assert_eq!(got, want, "seed {seed}, after {said:#?}");
                moved += usize::from(got[0] != before[0]);
                steps += 1;
                before = got;
            }
        }
    }
    assert!(moved * 10 > steps, "only {moved} of {steps} changes moved the outer box");
}
