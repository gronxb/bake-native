//! A part of the page is hidden, things change inside it, and it shows: then the host has what it has of a new page. While it
//! is hidden, an element outside that takes its name from inside has the new name after each commit.
use bake_core::{doc::Doc, node::{DIRTY_SUBTREE, Node}, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::{MockHostConfig, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut};

type MockDoc = Doc<MockHostConfig>;

const CSS: &str = ".gone { display: none } .wide { width: 90px } .red { color: red } .star::before { content: '*' } .hash::before { content: '#' }";

#[derive(Clone)]
struct Item {
    key: &'static str,
    tag: Tag,
    attrs: BTreeMap<&'static str, String>,
    words: Option<String>,
    handlers: u32,
    children: Vec<Item>,
}

fn item(key: &'static str, tag: Tag, attrs: &[(&'static str, &str)], children: Vec<Item>) -> Item {
    Item { key, tag, attrs: attrs.iter().map(|&(name, value)| (name, value.into())).collect(), words: None, handlers: 0, children }
}

fn text(key: &'static str, words: &str) -> Item {
    Item { words: Some(words.into()), ..item(key, Tag::Text, &[], vec![]) }
}

fn find<'a>(items: &'a mut [Item], key: &str) -> Option<&'a mut Item> {
    items.iter_mut().find_map(|one| if one.key == key { Some(one) } else { find(&mut one.children, key) })
}

/// What an app wants on the page, and a document that followed each change.
struct Page {
    items: Vec<Item>,
    doc: Box<MockDoc>,
    nodes: BTreeMap<&'static str, *mut Node>,
}

unsafe fn add(doc: &mut MockDoc, nodes: &mut BTreeMap<&'static str, *mut Node>, parent: *mut Node, before: *mut Node, item: &Item) {
    let node = doc.create_node(item.tag);
    nodes.insert(item.key, node);
    item.attrs.iter().for_each(|(name, value)| doc.set_attr(node, name, Some(value)));
    if let Some(words) = &item.words {
        _ = doc.set_text(node, words);
    }
    doc.set_handlers(node, item.handlers);
    item.children.iter().for_each(|child| add(doc, nodes, node, null_mut(), child));
    doc.insert_node(parent, node, before);
}

impl Page {
    unsafe fn new(items: Vec<Item>) -> Self {
        let mut doc: Box<MockDoc> = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.set_stylesheet("app.css", CSS);
        let (root, mut nodes) = (doc.root, BTreeMap::new());
        items.iter().for_each(|item| add(&mut doc, &mut nodes, root, null_mut(), item));
        doc.commit(320.0, 480.0);
        Self { items, doc, nodes }
    }

    unsafe fn set(&mut self, key: &str, name: &'static str, value: &str) {
        find(&mut self.items, key).unwrap().attrs.insert(name, value.into());
        self.doc.set_attr(self.nodes[key], name, Some(value));
    }

    unsafe fn say(&mut self, key: &str, words: &str) {
        find(&mut self.items, key).unwrap().words = Some(words.into());
        _ = self.doc.set_text(self.nodes[key], words);
    }

    unsafe fn insert(&mut self, parent: &str, at: usize, new: Item) {
        let children = &mut find(&mut self.items, parent).unwrap().children;
        let before = children.get(at).map_or(null_mut(), |next| self.nodes[next.key]);
        let parent = self.nodes[parent];
        add(&mut self.doc, &mut self.nodes, parent, before, &new);
        children.insert(at, new);
    }

    unsafe fn remove(&mut self, parent: &str, key: &str) {
        find(&mut self.items, parent).unwrap().children.retain(|child| child.key != key);
        self.doc.remove_node(self.nodes[parent], self.nodes[key]);
    }

    unsafe fn move_first(&mut self, parent: &str, key: &str) {
        let children = &mut find(&mut self.items, parent).unwrap().children;
        let at = children.iter().position(|child| child.key == key).unwrap();
        let moved = children.remove(at);
        let before = self.nodes[children[0].key];
        children.insert(0, moved);
        self.doc.insert_node(self.nodes[parent], self.nodes[key], before);
    }

    /// Commits, and gives the first line in which the host differs from the host of a new page.
    unsafe fn commit(&mut self) -> Option<String> {
        self.doc.commit(320.0, 480.0);
        let (has, new) = (shown(&self.doc), shown(&Self::new(self.items.clone()).doc));
        let lines = has.len().max(new.len());
        (0..lines).find(|&at| has.get(at) != new.get(at)).map(|at| format!("has {:?}\n  new {:?}", has.get(at), new.get(at)))
    }
}

/// Each view that the host shows, in order, with all that it was told. To be told nothing is the same as to be told the empty value.
fn shown(doc: &MockDoc) -> Vec<String> {
    fn walk(doc: &MockDoc, id: MockViewId, depth: usize, out: &mut Vec<String>) {
        let view = &doc.host.views[&id];
        let name = view.a11y.as_ref().map(|a11y| (a11y.role, a11y.label.clone(), a11y.flags)).unwrap_or_default();
        out.push(format!("{depth} {:?} {:?} {:?} {name:?} press {} {:?} {:?}", view.kind, view.frame, view.text_runs, view.handlers.map_or(0, |(_, mask)| mask), view.visual, view.transform));
        view.children.iter().for_each(|&child| walk(doc, child, depth + 1, out));
    }
    let mut out = Vec::new();
    walk(doc, MockHostConfig::ROOT_ID, 0, &mut out);
    out
}

const CHANGES: [&str; 11] = ["words", "class", "style", "::before", "a handler", "a child added", "a child removed", "a row added", "a row removed", "a row moved", "a box moves in"];

unsafe fn change(page: &mut Page, what: &str, round: usize) {
    let first = round == 0;
    match what {
        "words" => page.say("one", if first { "new" } else { "newer" }),
        "class" => page.set("one", "class", if first { "wide" } else { "red" }),
        "style" => page.set("one", "style", if first { "width: 70px" } else { "width: 80px; color: blue" }),
        "::before" => page.set("one", "class", if first { "star" } else { "hash" }),
        "a handler" => {
            let handlers = if first { HANDLER_PRESS } else { 0 };
            find(&mut page.items, "last").unwrap().handlers = handlers;
            page.doc.set_handlers(page.nodes["last"], handlers);
        }
        "a child added" => page.insert("row", 1, text(if first { "more" } else { "most" }, if first { "more" } else { "most" })),
        "a child removed" => page.remove("row", if first { "two" } else { "one" }),
        "a row added" => page.insert("list", 1, item(if first { "new row" } else { "newer row" }, Tag::View, &[], vec![text(if first { "a" } else { "b" }, "in it")])),
        "a row removed" => page.remove("list", if first { "last" } else { "row" }),
        "a row moved" => page.move_first("list", if first { "row" } else { "last" }),
        // It was on the page, so it has a view and a place.
        _ => {
            let key = if first { "free" } else { "free too" };
            let at = page.items.iter().position(|one| one.key == key).unwrap();
            let moved = page.items.remove(at);
            page.doc.insert_node(page.nodes["list"], page.nodes[key], null_mut());
            find(&mut page.items, "list").unwrap().children.push(moved);
        }
    }
}

fn items(outer: &str, inner: &str) -> Vec<Item> {
    let row = item("row", Tag::View, &[("id", "named")], vec![text("one", "one"), text("two", "two")]);
    let list = item("list", Tag::View, &[], vec![item("top", Tag::View, &[], vec![text("first", "first")]), row, item("last", Tag::View, &[], vec![text("end", "end")])]);
    vec![
        item("group", Tag::View, &[("role", "group"), ("aria-labelledby", "named")], vec![]),
        item("outer", Tag::View, &[("class", outer)], vec![item("inner", Tag::View, &[("class", inner)], vec![list])]),
        item("free", Tag::View, &[], vec![text("loose", "loose")]),
        item("free too", Tag::View, &[], vec![text("loose too", "loose too")]),
    ]
}

/// The boxes that say "something below changed" while one around them does not: `mark_dirty` would stop there.
unsafe fn lost_marks(node: *const Node, clean_around: bool) -> usize {
    let marked = (*node).dirty & DIRTY_SUBTREE != 0;
    usize::from(marked && clean_around) + (*node).children.iter().map(|&child| lost_marks(child, clean_around || !marked)).sum::<usize>()
}

#[test]
fn hidden_part_shows_all_that_changed_in_it() {
    let (mut wrong, mut looked) = (Vec::new(), 0);
    for what in CHANGES {
        for shown_before in [false, true] {
            for way in ["the box", "an inner box hides and shows in it", "a hidden box in it"] {
                unsafe {
                    let inner = if way == "a hidden box in it" { "gone" } else { "" };
                    let mut page = Page::new(if shown_before { items("", "") } else { items("gone", inner) });
                    let mut look = |page: &mut Page, when: &str| {
                        looked += 1;
                        if let Some(line) = page.commit() {
                            wrong.push(format!("{what}, shown before {shown_before}, {way}, {when}:\n  {line}"));
                        } else if lost_marks(page.doc.root, false) != 0 {
                            wrong.push(format!("{what}, shown before {shown_before}, {way}, {when}: a lost mark"));
                        }
                    };
                    if shown_before {
                        page.set("outer", "class", "gone");
                        page.set("inner", "class", inner);
                        look(&mut page, "it hides");
                    }
                    if way == "an inner box hides and shows in it" {
                        page.set("inner", "class", "gone");
                        look(&mut page, "the inner one hides");
                    }
                    for round in 0..2 {
                        change(&mut page, what, round);
                        look(&mut page, ["the first change", "the second change"][round]);
                    }
                    if way == "an inner box hides and shows in it" {
                        page.set("inner", "class", "");
                        look(&mut page, "the inner one shows");
                    }
                    page.set("outer", "class", "");
                    look(&mut page, "it shows");
                    if way == "a hidden box in it" {
                        page.set("inner", "class", "");
                        look(&mut page, "the inner one shows at last");
                    }
                }
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {looked} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
