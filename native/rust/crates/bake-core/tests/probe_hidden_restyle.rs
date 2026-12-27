//! Probe, prints only, never merge: the color of a text under `.open .word`, whose box gets or loses `open` around the
//! time when a box further out is hidden and shown. The color is the one that the host was told.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::{
    node::Node,
    style_keys::{StyleKey, UNIT_POINT},
    tags::Tag,
};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

struct Page {
    doc: Box<MockDoc>,
    outer: *mut Node,
    inner: *mut Node,
    words: *mut Node,
}

/// `outer` > row > `inner` > `words`, on the screen.
unsafe fn page(kind: Tag) -> Page {
    let mut doc = mock_doc();
    doc.set_stylesheet("probe", ".gone { display: none } .open .word { color: #00aa00 } .word { color: #000000 }");
    let [outer, row, inner, words] = [kind, Tag::View, Tag::View, Tag::Text].map(|tag| doc.create_node(tag));
    if kind == Tag::List {
        for (key, value) in [(StyleKey::Width, 200.), (StyleKey::Height, 100.), (StyleKey::ListItemCount, 1.), (StyleKey::ListItemHeight, 40.)] {
            doc.set_style(outer, key, value, UNIT_POINT);
        }
    }
    doc.set_class_list(words, "word");
    doc.set_text(words, "text");
    let root = doc.root;
    for (parent, child) in [(root, outer), (outer, row), (row, inner), (inner, words)] {
        doc.insert_node(parent, child, null_mut());
    }
    doc.commit(400., 800.);
    Page { doc, outer, inner, words }
}

impl Page {
    unsafe fn step(&mut self, step: &str) {
        match step {
            "hide" => self.doc.set_class_list(self.outer, "gone"),
            "show" => self.doc.set_class_list(self.outer, ""),
            "open" => self.doc.set_class_list(self.inner, "open"),
            "close" => self.doc.set_class_list(self.inner, ""),
            "other class" => self.doc.set_class_list(self.inner, "other"),
            "other text" => self.doc.set_text(self.words, "another text"),
            "|" => {
                self.doc.commit(400., 800.);
            }
            _ => unreachable!("{step}"),
        }
    }
}

#[test]
fn the_color_after_hide_and_show() {
    const GREEN: u32 = 0xff00_aa00;
    const BLACK: u32 = 0xff00_0000;
    for (steps, expected) in [
        ("open, |", GREEN),
        ("hide, |, open, |, show, |", GREEN),
        ("hide, |, open, show, |", GREEN),
        ("hide, |, show, open, |", GREEN),
        ("other class, hide, |, open, show, |", GREEN),
        ("other class, hide, |, open, |, show, |", GREEN),
        ("other text, hide, |, open, show, |", GREEN),
        ("hide, |, other text, |, open, |, show, |", GREEN),
        ("hide, |, open, |, close, |, show, |", BLACK),
        ("open, |, other text, hide, |, close, show, |", BLACK),
        // Does a later change repair it?
        ("other class, hide, |, open, show, |, other text, |", GREEN),
        ("other class, hide, |, open, show, |, close, |, open, |", GREEN),
        ("other class, hide, |, open, show, |, close, |", BLACK),
    ] {
        for kind in [Tag::View, Tag::List] {
            unsafe {
                let mut page = page(kind);
                steps.split(", ").for_each(|step| page.step(step));
                let view = &page.doc.host.views[&MockViewId((*page.words).view as usize)];
                let told = view.text_runs.as_ref().map_or(0, |text| text.runs[0].argb);
                let core = (*page.words).computed.inherited.color;
                let verdict = if told == expected { "right" } else { "WRONG" };
                println!("{verdict} {kind:?}: {}: host {told:08x}, core {core:08x}, CSS {expected:08x}", steps);
            }
        }
    }
}
