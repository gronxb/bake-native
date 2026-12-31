//! A field gets the focus back from a `Modal` that closes. The keyboard comes back with it only when it was open when the
//! `Modal` opened. An app's own `ref.focus()` opens it always.

mod support;
use bake_core::doc::KeyboardFrame;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host::{FocusChange, HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CLOSED: KeyboardFrame =
    KeyboardFrame { height: 0., target: 0., pan: 0., inset: 0., progress: 0., duration: 0., phase: 0, visible: false };
const OPEN: KeyboardFrame = KeyboardFrame { height: 100., target: 100., progress: 1., phase: 1, visible: true, ..CLOSED };
/// `willHide`: the height is still that of the open keyboard.
const LEAVES: KeyboardFrame = KeyboardFrame { target: 0., phase: 3, ..OPEN };

/// A page of 300 x 240 px with a text field.
struct Page {
    doc: Box<MockDoc>,
    field: *mut Node,
}

impl Page {
    fn new(keyboard: KeyboardFrame) -> Self {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet("bake-modal { position: fixed; inset: 0; width: 100vw; height: 100dvh }");
            let field = doc.create_node(Tag::TextInput);
            doc.insert_node(doc.root, field, null_mut());
            doc.commit(300., 240.);
            doc.focus_node_from_script(field);
            let mut page = Self { doc, field };
            assert_eq!(page.told(field), [FocusChange::Focus], "SETUP: `ref.focus()` opens the keyboard");
            page.doc.keyboard_frame(OPEN);
            page.doc.keyboard_frame(keyboard);
            page
        }
    }

    /// Opens a `Modal` whose only content is a `tag`, which takes the focus.
    fn open(&mut self, tag: Tag, level: Option<&str>) -> (*mut Node, *mut Node) {
        unsafe {
            let doc = &mut self.doc;
            let modal = doc.create_node(Tag::Modal);
            if level.is_some() {
                doc.set_attr(modal, "data-bake-level", level);
                doc.set_attr(modal, "aria-modal", Some("true"));
            }
            let control = doc.create_node(tag);
            doc.set_attr(control, "tabindex", Some("0"));
            doc.insert_node(doc.root, modal, null_mut());
            doc.insert_node(modal, control, null_mut());
            doc.show_modal(modal);
            doc.commit(300., 240.);
            assert_eq!(doc.input.focused, control, "SETUP: the Modal has the focus");
            (modal, control)
        }
    }

    fn close(&mut self, modal: *mut Node) {
        unsafe {
            self.doc.hide_overlay(modal);
            self.doc.commit(300., 240.);
        }
    }

    /// What the host was told about the focus of `node` since the last question.
    fn told(&mut self, node: *mut Node) -> Vec<FocusChange> {
        let asked = MockViewId(unsafe { (*node).view } as usize);
        let calls = std::mem::take(&mut self.doc.host.calls);
        calls.iter().filter_map(|call| match call {
            HostCall::SetFocus { view, focused } if *view == asked => Some(*focused),
            _ => None,
        }).collect()
    }

    fn comes_back(&mut self, modal: *mut Node, node: *mut Node) -> Vec<FocusChange> {
        self.doc.host.calls.clear();
        self.close(modal);
        assert_eq!(self.doc.input.focused, node, "the focus comes back");
        self.told(node)
    }
}

/// The two kinds of layers: the core gives the focus back at once, or in the next commit.
const LEVELS: [Option<&str>; 2] = [None, Some("1")];

#[test]
fn the_keyboard_comes_back_only_when_it_was_open() {
    for level in LEVELS {
        for (keyboard, wanted) in [
            (OPEN, FocusChange::Focus),
            (CLOSED, FocusChange::FocusWithoutKeyboard),
            (LEAVES, FocusChange::FocusWithoutKeyboard),
        ] {
            let mut page = Page::new(keyboard);
            let (modal, _) = page.open(Tag::View, level);
            // A button needs no keyboard, so the system closes it. What was open before still counts.
            unsafe { page.doc.keyboard_frame(CLOSED) };
            let field = page.field;
            assert_eq!(page.comes_back(modal, field), [wanted], "{level:?}, {keyboard:?}");
        }
    }
}

#[test]
fn a_field_in_the_modal_changes_nothing_for_the_field_of_the_page() {
    for level in LEVELS {
        for (before, wanted) in [(OPEN, FocusChange::Focus), (CLOSED, FocusChange::FocusWithoutKeyboard)] {
            for at_the_end in [OPEN, CLOSED] {
                let mut page = Page::new(before);
                let (modal, inner) = page.open(Tag::TextInput, level);
                assert_eq!(page.told(inner), [FocusChange::Focus], "the Modal's own field opens the keyboard");
                unsafe {
                    page.doc.keyboard_frame(OPEN);
                    page.doc.keyboard_frame(at_the_end);
                }
                let field = page.field;
                assert_eq!(page.comes_back(modal, field), [wanted], "{level:?}, {before:?}, {at_the_end:?}");
            }
        }
    }
}

#[test]
fn each_of_two_layers_remembers_its_own_keyboard() {
    for (first, second) in [(OPEN, CLOSED), (CLOSED, OPEN)] {
        let wanted = |keyboard: KeyboardFrame| if keyboard == OPEN { FocusChange::Focus } else { FocusChange::FocusWithoutKeyboard };
        let mut page = Page::new(first);
        let (lower, inner) = page.open(Tag::TextInput, None);
        unsafe { page.doc.keyboard_frame(second) };
        let (upper, _) = page.open(Tag::View, None);
        unsafe { page.doc.keyboard_frame(CLOSED) };
        assert_eq!(page.comes_back(upper, inner), [wanted(second)], "to the field of the lower one");
        let field = page.field;
        assert_eq!(page.comes_back(lower, field), [wanted(first)], "to the page");
    }
}

/// The upper layer was opened from the lower one, which goes first. The page's keyboard is that of the lower one's opening.
#[test]
fn a_layer_that_takes_the_opener_of_another_takes_its_keyboard_too() {
    for (first, wanted) in [(OPEN, FocusChange::Focus), (CLOSED, FocusChange::FocusWithoutKeyboard)] {
        let mut page = Page::new(first);
        let (lower, _) = page.open(Tag::TextInput, None);
        unsafe { page.doc.keyboard_frame(if first == OPEN { CLOSED } else { OPEN }) };
        let (upper, _) = page.open(Tag::View, None);
        page.close(lower);
        let field = page.field;
        assert_eq!(page.comes_back(upper, field), [wanted], "{first:?}");
    }
}

/// The app calls `ref.focus()` in the change that closes the `Modal`.
#[test]
fn a_focus_call_of_the_app_opens_the_keyboard() {
    let mut page = Page::new(CLOSED);
    let (modal, _) = page.open(Tag::View, None);
    let field = page.field;
    page.doc.host.calls.clear();
    unsafe {
        page.doc.hide_overlay(modal);
        page.doc.focus_node_from_script(field);
        page.doc.commit(300., 240.);
    }
    assert_eq!(page.told(field), [FocusChange::Focus]);
}

/// After a quiet give-back and after Back alike: the field has the focus, and the keyboard is closed.
#[test]
fn a_focus_call_on_the_focused_field_opens_a_closed_keyboard() {
    for after_a_modal in [true, false] {
        for keyboard in [CLOSED, LEAVES, OPEN] {
            let wanted = if keyboard == OPEN { vec![] } else { vec![FocusChange::ShowKeyboard] };
            let mut page = Page::new(CLOSED);
            let field = page.field;
            if after_a_modal {
                let (modal, _) = page.open(Tag::View, None);
                assert_eq!(page.comes_back(modal, field), [FocusChange::FocusWithoutKeyboard], "SETUP");
            }
            unsafe {
                page.doc.keyboard_frame(OPEN);
                page.doc.keyboard_frame(keyboard);
                page.doc.commit(300., 240.);
                page.doc.host.calls.clear();
                assert_eq!(page.doc.focus_node_from_script(field), (field, field), "the focus moves");
                assert_eq!((*field).dirty, 0, "a style is dirty");
            }
            assert_eq!(page.told(field), wanted, "after a Modal: {after_a_modal}, {keyboard:?}");
        }
    }
}

/// Only the app asks for the keyboard: not a tap that the host reports, not the runtime that gives the focus back, and
/// not a button.
#[test]
fn nothing_else_opens_the_keyboard_of_a_focused_field() {
    unsafe {
        let mut page = Page::new(CLOSED);
        let field = page.field;
        page.doc.focus_reported(field, true);
        page.doc.give_focus_back(field);
        page.doc.focus_node(field, true);
        assert!(page.told(field).is_empty());

        let button = page.doc.create_node(Tag::View);
        page.doc.set_attr(button, "tabindex", Some("0"));
        page.doc.insert_node(page.doc.root, button, null_mut());
        page.doc.commit(300., 240.);
        page.doc.focus_node_from_script(button);
        page.doc.focus_node_from_script(button);
        assert_eq!(page.told(button), [FocusChange::Focus]);
    }
}

/// The keyboard is no matter of a button, so the host hears an ordinary focus.
#[test]
fn a_button_gets_an_ordinary_focus_back() {
    unsafe {
        let mut page = Page::new(CLOSED);
        let button = page.doc.create_node(Tag::View);
        page.doc.set_attr(button, "tabindex", Some("0"));
        page.doc.insert_node(page.doc.root, button, null_mut());
        page.doc.commit(300., 240.);
        page.doc.focus_node(button, false);
        let (modal, _) = page.open(Tag::View, None);
        assert_eq!(page.comes_back(modal, button), [FocusChange::Focus]);
    }
}
