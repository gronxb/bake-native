//! `:focus-visible` as Chromium 159 decides it, one history per measured row. The expected rings
//! were read from `matches(':focus-visible')` in Chromium, not from this engine.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_css::ElementState;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

#[derive(Clone, Copy, Debug, PartialEq)]
enum At {
    Trigger,
    Other,
    Field,
    /// Plain content: nothing on it takes focus.
    Blank,
    /// The only control in the dialog.
    Close,
}
use At::*;

#[derive(Clone, Copy, Debug)]
enum Do {
    /// A mouse press, which moves focus as a desktop host moves it.
    Press(At),
    /// A finger down and up. Touch hosts leave focus where it was.
    Tap(At),
    /// A finger down that turned into a scroll.
    Scroll(At),
    Key,
    /// A key with Control, Alt or Meta held.
    Shortcut,
    Tab,
    /// `element.focus()`.
    Script(At),
    Open,
    Hide,
}
use Do::*;

struct Page {
    doc: Box<MockDoc>,
    nodes: [*mut Node; 5],
    modal: *mut Node,
}

impl Page {
    unsafe fn new() -> Self {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            "body { margin: 0 } .box { width: 40px; height: 20px }
             bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100dvh }",
        );
        let modal = doc.create_node(Tag::Modal);
        doc.set_attr(modal, "data-bake-level", Some("1"));
        doc.set_attr(modal, "aria-modal", Some("true"));
        let mut nodes = [null_mut(); 5];
        for at in [Trigger, Other, Field, Blank, Close] {
            let node = doc.create_node(if at == Field { Tag::TextInput } else { Tag::View });
            doc.set_class_list(node, "box");
            if !matches!(at, Field | Blank) {
                doc.set_attr(node, "tabindex", Some("0"));
            }
            let parent = if at == Close { modal } else { doc.root };
            doc.insert_node(parent, node, null_mut());
            nodes[at as usize] = node;
        }
        doc.insert_node(doc.root, modal, null_mut());
        doc.commit(320., 400.);
        Self { doc, nodes, modal }
    }

    fn node(&self, at: At) -> *mut Node {
        self.nodes[at as usize]
    }

    unsafe fn touch_down(&mut self, at: At) -> (f32, f32) {
        let node = self.node(at);
        let frame = self.doc.node_rect(node);
        let (x, y) = (frame.x + 1., frame.y + 1.);
        let surface = if self.doc.overlays.is_open(self.modal) { 2 } else { 1 };
        self.doc.set_host_touch_active(x, y, surface);
        assert_eq!(self.doc.input.active, node);
        (x, y)
    }

    unsafe fn run(&mut self, step: Do) {
        match step {
            Press(at) => {
                let node = self.node(at);
                self.doc.note_press(node);
                let target = if at == Blank { null_mut() } else { node };
                let visible = self.doc.press_shows_focus(target);
                self.doc.focus_node(target, visible);
            }
            Tap(at) => {
                let (x, y) = self.touch_down(at);
                self.doc.release_touch(x, y);
            }
            Scroll(at) => {
                self.touch_down(at);
                self.doc.set_host_touch_active(0., 0., 0);
            }
            Key => self.doc.note_key_down(false),
            Shortcut => self.doc.note_key_down(true),
            Tab => {
                self.doc.note_key_down(false);
                self.doc.focus_next(false);
            }
            Script(at) => {
                let node = self.node(at);
                self.doc.focus_node_from_script(node);
            }
            Open => self.doc.show_modal(self.modal),
            Hide => self.doc.hide_overlay(self.modal),
        }
        self.doc.commit(320., 400.);
    }
}

/// Runs each history on a new page, then reads what has focus and whether it shows.
fn check(rows: &[(&str, &[Do], At, bool)]) {
    for &(name, steps, focused, ring) in rows {
        unsafe {
            let mut page = Page::new();
            for &step in steps {
                page.run(step);
            }
            let node = page.node(focused);
            assert_eq!(page.doc.input.focused, node, "{name}: what has focus");
            assert_eq!(page.doc.input.focus_visible, ring, "{name}: ring");
            assert_eq!((*node).element_state.contains(ElementState::FOCUS_VISIBLE), ring, "{name}: selector");
        }
    }
}

#[test]
fn a_dialog_shows_its_first_focus_by_what_the_user_did_last() {
    check(&[
        ("load, no input", &[Open], Close, true),
        ("mouse on the trigger", &[Press(Trigger), Open], Close, false),
        ("mouse on plain content", &[Press(Blank), Open], Close, true),
        ("Tab, then Enter", &[Tab, Key, Open], Close, true),
        ("mouse, then Tab and Enter", &[Press(Other), Tab, Key, Open], Close, true),
        ("Tab, then mouse on the trigger", &[Tab, Tab, Press(Trigger), Open], Close, false),
        ("tap on the trigger", &[Tap(Trigger), Open], Close, false),
        ("tap on plain content", &[Tap(Blank), Open], Close, true),
        ("Tab, then tap on the trigger", &[Tab, Tab, Tap(Trigger), Open], Close, false),
        ("typing, then tap on the trigger", &[Press(Field), Key, Tap(Trigger), Open], Close, false),
    ]);
}

#[test]
fn script_focus_shows_by_what_the_user_did_last() {
    check(&[
        ("load, no input", &[Script(Other)], Other, true),
        ("mouse", &[Press(Trigger), Script(Other)], Other, false),
        ("mouse, then plain content", &[Press(Trigger), Press(Blank), Script(Other)], Other, false),
        ("mouse, then a key", &[Press(Trigger), Key, Script(Other)], Other, true),
        ("mouse, a key, plain content", &[Press(Trigger), Key, Press(Blank), Script(Other)], Other, false),
        ("mouse, then a shortcut", &[Press(Trigger), Shortcut, Script(Other)], Other, false),
        ("plain content, then a key", &[Press(Blank), Key, Script(Other)], Other, true),
        ("Tab, then plain content", &[Tab, Press(Blank), Script(Other)], Other, true),
        ("mouse into a field", &[Press(Field), Script(Other)], Other, false),
        ("mouse into a field, then typing", &[Press(Field), Key, Script(Other)], Other, true),
        ("mouse, then a field", &[Press(Trigger), Script(Field)], Field, true),
        ("tap", &[Tap(Trigger), Script(Other)], Other, false),
        ("tap, then a key", &[Tap(Trigger), Key, Script(Other)], Other, true),
        ("tap into a field", &[Tap(Field), Script(Other)], Other, false),
        ("scroll from a control", &[Scroll(Trigger), Script(Other)], Other, true),
        ("a key, then a scroll", &[Tap(Other), Key, Scroll(Trigger), Script(Other)], Other, true),
    ]);
}

#[test]
fn a_closing_dialog_shows_restored_focus_by_what_closed_it() {
    check(&[
        ("mouse open, Escape", &[Press(Trigger), Open, Key, Hide], Trigger, true),
        ("mouse open, script close", &[Press(Trigger), Open, Hide], Trigger, false),
        ("mouse open, mouse close", &[Press(Trigger), Open, Press(Close), Hide], Trigger, false),
        ("key open, Escape", &[Script(Trigger), Key, Open, Key, Hide], Trigger, true),
        // Close already had focus, so the press moves none.
        ("key open, mouse close", &[Script(Trigger), Key, Open, Press(Close), Hide], Trigger, true),
        ("key open, tap close", &[Script(Trigger), Key, Open, Tap(Close), Hide], Trigger, true),
        ("reopened by script", &[Open, Hide, Open], Close, true),
    ]);
}

#[test]
fn a_press_keeps_the_ring_of_what_it_is_on_and_takes_it_from_the_rest() {
    check(&[
        ("mouse on the focused control", &[Script(Trigger), Press(Trigger)], Trigger, true),
        ("mouse on another control", &[Script(Trigger), Press(Other)], Other, false),
        ("tap on the focused control", &[Script(Trigger), Tap(Trigger)], Trigger, true),
        ("tap elsewhere", &[Script(Trigger), Tap(Other)], Trigger, false),
        ("scroll elsewhere", &[Script(Trigger), Scroll(Other)], Trigger, true),
        ("tap away from a field", &[Script(Field), Tap(Other)], Field, true),
    ]);
}

/// The page can open a dialog or move focus while the finger is still down.
#[test]
fn a_release_leaves_focus_the_page_moved_during_the_tap() {
    unsafe {
        let mut page = Page::new();
        page.run(Script(Trigger));
        let (x, y) = page.touch_down(Blank);
        page.run(Script(Other));
        assert!(page.doc.input.focus_visible);
        page.doc.release_touch(x, y);
        assert_eq!(page.doc.input.focused, page.node(Other));
        assert!(page.doc.input.focus_visible);
    }
}

/// Only a tap that takes a ring away asks the host for a commit.
#[test]
fn a_release_asks_for_a_commit_only_when_a_ring_goes() {
    unsafe {
        let mut page = Page::new();
        let (x, y) = page.touch_down(Other);
        assert!(!page.doc.release_touch(x, y).0);
        page.run(Key);
        page.run(Script(Trigger));
        let (x, y) = page.touch_down(Other);
        assert!(page.doc.release_touch(x, y).0);
        page.doc.commit(320., 400.);
        let (x, y) = page.touch_down(Other);
        assert!(!page.doc.release_touch(x, y).0);
    }
}
