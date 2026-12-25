//! `pointer-events` (CSS UI 4 §8.1) is inherited, and the core resolves it. A host only learns, for each view, whether
//! the view itself leaves its touches to what lies under it: bit 3 of `border_curve`. The core's own hit test says the
//! same. Every kind of node, and every way the value can change.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::node::Node;
use bake_core::tags::{TAG_COUNT, Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 }
    .behind, .around { position: absolute; left: 0; top: 0; width: 280px; height: 420px }
    .subject { position: absolute; left: 30px; top: 60px; width: 200px; height: 100px }
    .off { pointer-events: none }
    .on { pointer-events: auto }";

struct Page {
    doc: Box<MockDoc>,
    behind: *mut Node,
    /// Covers `behind` and holds the subject.
    around: *mut Node,
    subject: *mut Node,
}

impl Page {
    unsafe fn new(make: impl FnOnce(&mut MockDoc) -> *mut Node) -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(CSS);
        let (behind, around) = (doc.create_node(Tag::View), doc.create_node(Tag::View));
        let subject = make(&mut doc);
        let mut page = Self {
            doc,
            behind,
            around,
            subject,
        };
        let root = page.doc.root;
        page.doc.insert_node(root, behind, null_mut());
        page.doc.insert_node(root, around, null_mut());
        page.doc.insert_node(around, subject, null_mut());
        page.doc.set_class_list(behind, "behind");
        page.set("around", "subject");
        page
    }

    unsafe fn set(&mut self, around: &str, subject: &str) {
        self.doc.set_class_list(self.around, around);
        self.doc.set_class_list(self.subject, subject);
        self.doc.commit(390., 844.);
    }

    /// Whether the host was told that the subject leaves its touches, and what the core's hit test hits.
    unsafe fn passes(&self) -> (bool, &'static str) {
        let told = (*self.subject)
            .applied
            .visual
            .is_some_and(|v| v.border_curve & 0x08 != 0);
        let hit = self.doc.hit_test(130., 110.);
        let hit = [
            (self.subject, "subject"),
            (self.around, "around"),
            (self.behind, "behind"),
        ]
        .into_iter()
        .find_map(|(node, name)| (node == hit).then_some(name));
        (told, hit.unwrap_or("something else"))
    }
}

#[test]
fn the_host_learns_of_none_for_every_kind_of_view() {
    let mut wrong = Vec::new();
    let tags = (0..TAG_COUNT)
        .filter_map(Tag::from_u32)
        .filter(|tag| !matches!(tag, Tag::Root | Tag::Modal | Tag::Custom));
    let customs = (1..=18).chain([100]);
    let kinds = tags.map(Ok).chain(customs.map(Err));
    for kind in kinds {
        unsafe {
            let mut page = Page::new(|doc| match kind {
                Ok(tag) => doc.create_node(tag),
                Err(id) => doc.create_custom_node(id),
            });
            for (around, subject, hit) in [
                ("around", "subject", "subject"),
                ("around", "subject off", "around"),
                ("around", "subject", "subject"),
                ("around off", "subject", "behind"),
                ("around off", "subject on", "subject"),
                ("around off", "subject", "behind"),
                ("around", "subject", "subject"),
            ] {
                page.set(around, subject);
                let got = page.passes();
                if got != (hit != "subject", hit) {
                    wrong.push(format!(
                        "{kind:?} `{around}` > `{subject}`: host {}, core {}",
                        got.0, got.1
                    ));
                }
            }
        }
    }
    assert!(
        wrong.is_empty(),
        "{} wrong:\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}
