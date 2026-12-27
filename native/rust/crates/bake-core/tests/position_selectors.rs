//! A selector can ask where a node stands: `:first-child`, `:nth-child(2n)`, `a + b`, `.open .x`.
//! When a child comes, goes or moves, the nodes that ask restyle, and no others.
//!
//! The model of each edit is a new list that gets its final rows in one commit. That a new list is
//! right itself is measured in Chromium 159.0.8154.6: `position_selectors.chromium.html` is what this prints
//! in the directory of this file, with `file://` and the full path of the page:
//!
//! `chrome-headless-shell --dump-dom position_selectors.html`
//!
//! Found by the random screens of #1164.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;

use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const FADE: &str = "{ opacity: 0.5 }";

/// A row with the class `name`. `#s` is the string that React puts between elements.
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, name: &str, before: *mut Node) -> *mut Node {
    let node = doc.create_node(if name == "text" || name == "#s" { Tag::Text } else { Tag::View });
    if name == "#s" {
        doc.set_attr(node, "data-bake-text", Some("1"));
        doc.set_text(node, "string");
    } else {
        doc.set_attr(node, "class", Some(name));
        let inner = doc.create_node(Tag::View);
        doc.set_attr(inner, "class", Some("inner"));
        doc.insert_node(node, inner, null_mut());
    }
    doc.insert_node(parent, node, before);
    node
}

struct Page {
    doc: Box<MockDoc>,
    list: *mut Node,
    rows: Vec<(*mut Node, &'static str)>,
}

impl Page {
    unsafe fn new(css: &str, rows: &[&'static str]) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(css);
        let mut page = Self { doc, list: null_mut(), rows: Vec::new() };
        page.start(rows);
        page
    }

    /// A new list in the place of the old one. The document keeps its stylesheets, which are slow to read.
    unsafe fn start(&mut self, rows: &[&'static str]) {
        let root = self.doc.root;
        self.rows.clear();
        self.doc.clear_children(root);
        self.list = self.doc.create_node(Tag::View);
        self.doc.set_attr(self.list, "class", Some("list"));
        self.doc.insert_node(root, self.list, null_mut());
        rows.iter().for_each(|name| self.insert(self.rows.len(), name));
        self.commit();
    }

    unsafe fn commit(&mut self) -> u32 {
        self.doc.commit(400., 800.).nodes_visited
    }

    unsafe fn insert(&mut self, at: usize, name: &'static str) {
        let before = self.rows.get(at).map_or(null_mut(), |row| row.0);
        let node = add(&mut self.doc, self.list, name, before);
        self.rows.insert(at, (node, name));
    }

    unsafe fn remove(&mut self, at: usize) {
        let (node, _) = self.rows.remove(at);
        self.doc.remove_node(self.list, node);
    }

    unsafe fn move_to(&mut self, from: usize, to: usize) {
        let row = self.rows.remove(from);
        let before = self.rows.get(to).map_or(null_mut(), |row| row.0);
        self.doc.insert_node(self.list, row.0, before);
        self.rows.insert(to, row);
    }

    unsafe fn clear(&mut self) {
        self.rows.clear();
        self.doc.clear_children(self.list);
    }

    /// The opacity of each row and of the node in it.
    unsafe fn shown(&self) -> Vec<(&'static str, f32, f32)> {
        self.rows.iter().map(|&(node, name)| {
            let inner = (*node).children.first().map_or(1., |&c| (*c).computed.opacity);
            (name, (*node).computed.opacity, inner)
        }).collect()
    }

    /// Commits, and compares with a new list in `model`.
    unsafe fn check(&mut self, model: &mut Page, what: &str) {
        self.commit();
        let names: Vec<_> = self.rows.iter().map(|row| row.1).collect();
        model.start(&names);
        assert_eq!(self.shown(), model.shown(), "{what}");
    }
}

const SELECTORS: [&str; 27] = [
    ".a:first-child",
    ".a:last-child",
    ".a:only-child",
    ".a:not(:first-child)",
    ".list > :not(:last-child)",
    ".a:nth-child(2n)",
    ".a:nth-child(3)",
    ".a:nth-last-child(2)",
    ".a:nth-last-child(2n + 1)",
    ".a:first-of-type",
    ".a:last-of-type",
    ".a:only-of-type",
    ".text:first-of-type",
    ".text:last-of-type",
    ".text:only-of-type",
    ".a:nth-child(1 of .b, .a)",
    ".b + .a",
    ".b + .a + .a",
    ".b ~ .a",
    ".a:first-child .inner",
    ".a:last-child .inner",
    ".a:first-child + .a",
    ".a:nth-child(2) ~ .a .inner",
    ".a:has(+ .b)",
    ".a:has(~ .b) .inner",
    ".a:not(:has(+ .a))",
    ":is(.b:first-child + .a) + .a",
];

/// The edits of one commit, by name.
type Edit = (&'static str, unsafe fn(&mut Page));

const EDITS: [Edit; 15] = [
    ("insert first", |p| unsafe { p.insert(0, "b") }),
    ("insert in the middle", |p| unsafe { p.insert(2, "a") }),
    ("insert last", |p| unsafe { p.insert(p.rows.len(), "b") }),
    ("insert a text first", |p| unsafe { p.insert(0, "text") }),
    ("insert a string first", |p| unsafe { p.insert(0, "#s") }),
    ("remove the first", |p| unsafe { p.remove(0) }),
    ("remove from the middle", |p| unsafe { p.remove(p.rows.len() / 2) }),
    ("remove the last", |p| unsafe { p.remove(p.rows.len() - 1) }),
    ("last to first", |p| unsafe { p.move_to(p.rows.len() - 1, 0) }),
    ("first to last", |p| unsafe { p.move_to(0, p.rows.len() - 1) }),
    ("replace one", |p| unsafe {
        p.remove(1);
        p.insert(1, "b");
    }),
    ("insert and remove at one place", |p| unsafe {
        p.insert(1, "b");
        p.remove(1);
    }),
    ("both ends", |p| unsafe {
        p.insert(0, "a");
        p.insert(p.rows.len(), "a");
    }),
    ("all but one", |p| unsafe {
        while p.rows.len() > 1 {
            p.remove(1);
        }
    }),
    ("all new", |p| unsafe {
        p.clear();
        ["b", "a", "text", "a"].iter().enumerate().for_each(|(i, name)| p.insert(i, name));
    }),
];

const LISTS: [&[&str]; 7] = [
    &["a", "a", "a", "a"],
    &["b", "a", "a", "b", "a"],
    &["a", "b", "text", "a", "text"],
    &["text", "text", "text"],
    &["a", "text", "a"],
    &["#s", "a", "b", "a"],
    &["a", "a", "a", "b", "a", "a", "a"],
];

#[test]
fn every_edit_of_a_child_list_shows_what_a_new_document_shows() {
    unsafe {
        for selector in SELECTORS {
            let css = format!("{selector} {FADE}");
            let [mut page, mut model] = [Page::new(&css, &[]), Page::new(&css, &[])];
            for list in LISTS {
                for (what, edit) in EDITS {
                    page.start(list);
                    edit(&mut page);
                    page.check(&mut model, &format!("{selector}, {list:?}: {what}"));
                    // The next commit starts from what this one left.
                    for (what_next, next) in [EDITS[0], EDITS[7], EDITS[8]] {
                        if page.rows.len() > 1 {
                            next(&mut page);
                            page.check(&mut model, &format!("{selector}, {list:?}: {what}, then {what_next}"));
                        }
                    }
                }
            }
        }
    }
}

#[test]
fn every_child_is_styled_as_in_chromium() {
    unsafe {
        let edits: [Edit; 8] = [
            ("nothing", |_| {}), EDITS[0], EDITS[4], EDITS[5], EDITS[6], EDITS[7], EDITS[8], EDITS[12],
        ];
        let mut count = 0;
        let mut wrong = Vec::new();
        for line in include_str!("position_selectors.chromium.html").lines().filter(|line| line.contains('\t')) {
            let line = line.rsplit_once("<body>").map_or(line, |(_, line)| line).replace("&gt;", ">");
            let line = line.trim_end_matches("</body></html>");
            let [selector, what, chromium] = line.split('\t').collect::<Vec<_>>().try_into().unwrap();
            assert_eq!(selector, SELECTORS[count / edits.len()]);
            let (name, edit) = edits[count % edits.len()];
            assert_eq!(what, name);
            let mut page = Page::new(&format!("{selector} {FADE}"), &["#s", "a", "b", "#s", "a", "text", "a"]);
            edit(&mut page);
            page.commit();
            let faded = |opacity: f32| u8::from(opacity == 0.5);
            let shown: Vec<_> = page.shown().iter().map(|&(name, row, inner)| match name {
                "#s" => "--".to_owned(),
                _ => format!("{}{}", faded(row), faded(inner)),
            }).collect();
            if shown.join(" ") != chromium {
                wrong.push(format!("{selector}, {what}: {} and not {chromium}", shown.join(" ")));
            }
            count += 1;
        }
        assert_eq!(count, SELECTORS.len() * edits.len());
        assert!(wrong.is_empty(), "{} of {count}:\n{}", wrong.len(), wrong.join("\n"));
    }
}

/// CSS: only elements have a place, and a string makes its parent no longer empty.
#[test]
fn a_string_is_no_sibling_but_its_parent_is_not_empty() {
    unsafe {
        let shown = |selector: &str, rows: &[&'static str]| {
            let page = Page::new(&format!("{selector} {FADE}"), rows);
            ((*page.list).computed.opacity, page.shown().last().map(|row| row.1))
        };
        assert_eq!(shown(".a:only-child", &["#s", "a"]).1, Some(0.5));
        assert_eq!(shown(".list:empty", &["#s"]).0, 1.);
        assert_eq!(shown(".list:has(*)", &["#s"]).0, 1.);
        assert_eq!(shown(".list:has(*)", &["#s", "a"]).0, 0.5);
    }
}

/// Most pairs of an edit and a selector change nothing, so these say what must change.
#[test]
fn a_child_gets_and_loses_a_style_by_its_place() {
    unsafe {
        let faded = |page: &Page| page.shown().iter().map(|row| row.1 == 0.5).collect::<Vec<_>>();
        let cases: [(&str, &[&str], Edit, &[bool], &[bool]); 7] = [
            (".a:first-child", &["a", "a"], EDITS[0], &[true, false], &[false, false, false]),
            (".a:last-child", &["a", "a"], EDITS[7], &[false, true], &[true]),
            (".b + .a", &["b", "a", "a"], EDITS[5], &[false, true, false], &[false, false]),
            (".text:first-of-type", &["a", "text", "text"], EDITS[6], &[false, true, false], &[false, true]),
            (".text:last-of-type", &["a", "text", "text", "a"], ("remove it", |p| p.remove(2)),
                &[false, false, true, false], &[false, true, false]),
            (".text:only-of-type", &["a", "text", "a"], EDITS[3], &[false, true, false], &[false; 4]),
            (".text:only-of-type", &["a", "text", "a", "text"], EDITS[7], &[false; 4], &[false, true, false]),
        ];
        for (selector, list, (what, edit), before, after) in cases {
            let mut page = Page::new(&format!("{selector} {FADE}"), list);
            assert_eq!(faded(&page), before, "{selector} before");
            edit(&mut page);
            page.commit();
            assert_eq!(faded(&page), after, "{selector}: {what}");
        }
    }
}

#[test]
fn a_subtree_with_a_new_parent_takes_the_styles_of_its_new_ancestors() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".open .inner { opacity: 0.5 } .shut > .a { opacity: 0.25 }");
        let root = doc.root;
        let [open, shut] = ["open", "shut"].map(|name| add(&mut doc, root, name, null_mut()));
        let moved = add(&mut doc, shut, "a", null_mut());
        let inner = (&(*moved).children)[0];
        doc.commit(400., 800.);
        assert_eq!([(*moved).computed.opacity, (*inner).computed.opacity], [0.25, 1.]);
        doc.insert_node(open, moved, null_mut());
        doc.commit(400., 800.);
        assert_eq!([(*moved).computed.opacity, (*inner).computed.opacity], [1., 0.5]);
        doc.insert_node(shut, moved, null_mut());
        doc.commit(400., 800.);
        assert_eq!([(*moved).computed.opacity, (*inner).computed.opacity], [0.25, 1.]);
    }
}

const ROWS: usize = 1_000;

/// Nodes visited by the commit of one edit.
unsafe fn visited(page: &mut Page, edit: impl FnOnce(&mut Page)) -> u32 {
    assert_eq!(page.commit(), 0);
    edit(page);
    let visited = page.commit();
    assert_eq!(page.commit(), 0, "nothing is left to do");
    visited
}

/// As Tailwind writes `space-y-4`, `divide-y`, `first:` and `last:`.
const SPACING: &str = ".list > :not(:last-child) { margin-bottom: 4px } .a:first-child, .a:last-child { opacity: 0.5 }";

#[test]
fn a_row_at_the_end_restyles_a_few_rows_however_long_the_list_is() {
    unsafe {
        let [mut plain, mut short, mut long] =
            [("", ROWS), (SPACING, 10), (SPACING, ROWS)].map(|(css, rows)| Page::new(css, &vec!["a"; rows]));
        let append: Edit = ("append", |p| p.insert(p.rows.len(), "a"));
        let in_front: Edit = ("in front", |p| p.insert(0, "a"));
        for (what, edit) in [append, EDITS[7], in_front] {
            let [plain, short, long] = [&mut plain, &mut short, &mut long].map(|page| visited(page, |p| edit(p)));
            assert_eq!(short, long, "{what}");
            assert!(long <= plain + 2, "{what}: {long} nodes, {plain} without selectors");
        }
        let mut numbered = Page::new(".a:nth-child(2n) { opacity: 0.5 }", &["a"; 200]);
        assert!(visited(&mut numbered, |p| p.insert(0, "a")) > 200, "every number changes");
        assert!(visited(&mut numbered, |p| p.insert(p.rows.len(), "a")) < 10);
    }
}

#[test]
fn many_new_rows_in_one_commit_cost_one_visit_each() {
    unsafe {
        // Each :nth-child counts its siblings when it is matched, so that one takes fewer rows.
        for (css, rows) in [(".a:first-child { opacity: 0.5 }", ROWS), (".a:nth-child(2n) { opacity: 0.5 }", 200)] {
            let [watched, plain] = [css, ""].map(|css| {
                visited(&mut Page::new(css, &[]), |p| (0..rows).for_each(|i| p.insert(i, "a")))
            });
            assert_eq!(watched, plain, "{css}");
        }
    }
}

unsafe fn baked(doc: &mut MockDoc, parent: *mut Node, name: &str, before: *mut Node) -> *mut Node {
    let node = doc.create_baked_node(Tag::View);
    doc.set_attr(node, "class", Some(name));
    doc.insert_node(parent, node, before);
    node
}

/// What the document remembers of a list must go with the list: its address can come back at once.
#[test]
fn a_new_parent_at_the_address_of_an_old_one_starts_without_a_past() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(".a:first-child { opacity: 0.5 } .a:nth-last-child(2) { opacity: 0.25 }");
        let root = doc.root;
        let mut came_back = 0;
        for _ in 0..200 {
            // A node that stays on each side of the list: an allocator that joins free neighbours (glibc) then keeps the
            // gap of the list as it is, and gives it to the next node.
            let before = baked(&mut doc, root, "stays", null_mut());
            let old = baked(&mut doc, root, "list", null_mut());
            let after = baked(&mut doc, root, "stays", null_mut());
            let first = baked(&mut doc, old, "a", null_mut());
            (0..7).for_each(|_| _ = baked(&mut doc, old, "a", null_mut()));
            doc.commit(400., 800.);
            baked(&mut doc, old, "a", first);
            doc.remove_node(root, old);
            let new: Vec<_> = (0..4).map(|_| baked(&mut doc, root, "list", null_mut())).collect();
            came_back += usize::from(new.contains(&old));
            for &list in &new {
                baked(&mut doc, list, "a", null_mut());
                baked(&mut doc, list, "a", null_mut());
            }
            doc.commit(400., 800.);
            for &list in &new {
                let shown: Vec<_> = (*list).children.iter().map(|&c| (*c).computed.opacity).collect();
                assert_eq!(shown, [0.25, 1.]);
                doc.remove_node(root, list);
            }
            doc.remove_node(root, before);
            doc.remove_node(root, after);
        }
        assert!(came_back > 0, "no address came back, so this shows nothing");
    }
}

/// Dark mode restyles every node, and until then no list is watched.
#[test]
fn a_list_can_change_before_and_after_the_environment_in_one_commit() {
    unsafe {
        let css = ".a:first-child { opacity: 0.5 } .a:nth-child(2n) { opacity: 0.25 }";
        let [mut page, mut model] = [Page::new(css, &["a"; 8]), Page::new(css, &[])];
        page.insert(0, "a");
        page.doc.set_environment(true, 1., false, "en");
        page.clear();
        page.insert(0, "a");
        page.insert(1, "a");
        page.check(&mut model, "dark mode in between");
        page.insert(0, "a");
        page.check(&mut model, "and the next commit");
    }
}
