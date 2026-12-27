//! `:focus-visible` as Chromium 159 decides it, one history per measured row. The expected rings
//! were read from `matches(':focus-visible')` in Chromium, not from this engine.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::focus_visible::press_focus_target;
use bake_core::style_keys::{HANDLER_BUTTON, HANDLER_PRESS};
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_css::ElementState;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Gives the next [`Node`] of a thread the memory of the one that it freed. The system does that when it likes.
struct KeepsPlace;

#[global_allocator]
static ALLOCATOR: KeepsPlace = KeepsPlace;

thread_local! {
    /// The node whose memory is kept, and whether it is free by now. Null in every test that does not ask for it.
    static KEPT: Cell<(*mut u8, bool)> = const { Cell::new((null_mut(), false)) };
}

// SAFETY: every call goes to System with its pointer and layout, but for one block. The thread that names a live node
// keeps the block of it from System when it is freed, and hands it out once, for a `Node` again: so with its own layout.
unsafe impl GlobalAlloc for KeepsPlace {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let (place, is_free) = KEPT.get();
        if is_free && layout == Layout::new::<Node>() {
            KEPT.set((null_mut(), false));
            return place;
        }
        System.alloc(layout)
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if KEPT.get() == (ptr, false) {
            KEPT.set((ptr, true));
            return;
        }
        System.dealloc(ptr, layout)
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        System.alloc_zeroed(layout)
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        System.realloc(ptr, layout, size)
    }
}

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
             bake-modal:not([open]) { display: none }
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
            Open => {
                self.doc.set_attr(self.modal, "open", Some("true"));
                self.doc.show_modal(self.modal);
            }
            Hide => {
                self.doc.hide_overlay(self.modal);
                self.doc.set_attr(self.modal, "open", None);
            }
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

/// A modal without a level, as a sheet is, gives focus back as it closes, not in the next commit.
#[test]
fn a_modal_without_a_level_restores_focus_by_the_same_rule() {
    for (steps, ring) in [(&[Press(Trigger), Open][..], false), (&[Press(Trigger), Open, Key], true)] {
        for by_request in [false, true] {
            unsafe {
                let mut page = Page::new();
                page.doc.set_attr(page.modal, "data-bake-level", None);
                for &step in steps {
                    page.run(step);
                }
                assert_eq!(page.doc.input.focused, page.node(Close), "{steps:?}: open");
                if by_request {
                    page.doc.request_close();
                } else {
                    page.doc.hide_overlay(page.modal);
                }
                assert_eq!(page.doc.input.focused, page.node(Trigger), "{steps:?}, request {by_request}");
                assert_eq!(page.doc.input.focus_visible, ring, "{steps:?}, request {by_request}");
            }
        }
    }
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

/// The element decides what a press gives focus to, not its role: a Pressable stands for
/// `<button>`, any other view for `<div>`. Each is the first press in the app, and then a dialog
/// opens. Chromium's values are the same for the mouse and for a tap.
#[test]
fn the_pressed_element_decides_whether_the_dialog_it_opens_shows_focus() {
    let button = HANDLER_BUTTON | HANDLER_PRESS;
    // (what is pressed, role, handlers, disabled, the parent takes focus) -> (focus, ring)
    let rows = [
        ("Pressable", "button", button, false, false, true, false),
        ("Pressable tab", "tab", button, false, false, true, false),
        ("Pressable checkbox", "checkbox", button, false, false, true, false),
        ("Pressable without onPress", "button", HANDLER_BUTTON, false, false, true, false),
        ("disabled Pressable", "button", HANDLER_BUTTON, true, false, false, true),
        ("disabled Pressable in a control", "button", HANDLER_BUTTON, true, true, false, false),
        ("View with onPress", "", HANDLER_PRESS, false, false, false, true),
        ("View button with onPress", "button", HANDLER_PRESS, false, false, false, true),
        ("View link with onPress", "link", HANDLER_PRESS, false, false, false, true),
        ("View with a role", "button", 0, false, false, false, true),
    ];
    for (name, role, handlers, disabled, in_control, takes_focus, ring) in rows {
        for tap in [false, true] {
            unsafe {
                let mut page = Page::new();
                let parent = page.node(Blank);
                if in_control {
                    page.doc.set_attr(parent, "tabindex", Some("0"));
                }
                let node = page.doc.create_node(Tag::View);
                page.doc.set_class_list(node, "box");
                page.doc.set_handlers(node, handlers);
                if !role.is_empty() {
                    page.doc.set_attr(node, "role", Some(role));
                }
                if disabled {
                    page.doc.set_attr(node, "aria-disabled", Some("true"));
                }
                page.doc.insert_node(parent, node, null_mut());
                page.doc.commit(320., 400.);
                let want = if takes_focus { node } else if in_control { parent } else { null_mut() };
                assert_eq!(press_focus_target(node, &page.doc.overlays), want, "{name}: focus");
                if tap {
                    let frame = page.doc.node_rect(node);
                    let (x, y) = (frame.x + 1., frame.y + 1.);
                    page.doc.set_host_touch_active(x, y, 1);
                    assert_eq!(page.doc.input.active, node, "{name}: hit");
                    page.doc.release_touch(x, y);
                } else {
                    page.doc.note_press(node);
                    page.doc.focus_node(want, false);
                }
                page.run(Open);
                assert_eq!(page.doc.input.focused, page.node(Close), "{name}, tap {tap}");
                assert_eq!(page.doc.input.focus_visible, ring, "{name}, tap {tap}");
            }
        }
    }
}

/// Hosts bind real listeners only: the bit that marks a button stays in the core.
#[test]
fn hosts_never_see_the_button_bit() {
    unsafe {
        let mut page = Page::new();
        let [with_press, without] = [HANDLER_BUTTON | HANDLER_PRESS, HANDLER_BUTTON].map(|mask| {
            let node = page.doc.create_node(Tag::View);
            page.doc.set_handlers(node, mask);
            page.doc.insert_node(page.doc.root, node, null_mut());
            node
        });
        page.doc.commit(320., 400.);
        assert_eq!((*with_press).applied.handlers, Some(HANDLER_PRESS));
        assert_eq!((*without).applied.handlers, Some(0));
    }
}

/// A button without a listener takes focus from a press, but costs the host nothing: the same views, the same
/// calls and the same hit as a view that is no button.
#[test]
fn a_button_without_a_listener_is_mounted_and_hit_as_a_view_without_one() {
    let mount = |handlers| unsafe {
        let mut page = Page::new();
        let node = page.doc.create_node(Tag::View);
        page.doc.set_class_list(node, "box");
        page.doc.set_attr(node, "role", Some("button"));
        page.doc.set_handlers(node, handlers);
        page.doc.insert_node(page.doc.root, node, null_mut());
        page.doc.commit(320., 400.);
        let frame = page.doc.node_rect(node);
        page.doc.set_host_touch_active(frame.x + 1., frame.y + 1., 1);
        assert_eq!(page.doc.input.active, node, "hit");
        let takes_focus = press_focus_target(node, &page.doc.overlays) == node;
        (page.doc.host.calls.clone(), (*node).hears_input(), takes_focus)
    };
    let (view, button) = (mount(0), mount(HANDLER_BUTTON));
    assert_eq!(button.0, view.0, "host calls");
    assert_eq!((view.1, view.2), (false, false));
    assert_eq!((button.1, button.2), (false, true));
    assert!(mount(HANDLER_BUTTON | HANDLER_PRESS).1);
}

/// The focused node is freed during the tap, and a new one in its memory gets the focus. The tap was not on the old
/// node, so the new one keeps its ring.
#[test]
fn a_node_that_reuses_a_freed_focused_nodes_memory_keeps_its_ring() {
    unsafe {
        let mut page = Page::new();
        let old = page.doc.create_node(Tag::View);
        page.doc.set_attr(old, "tabindex", Some("0"));
        page.doc.insert_node(page.doc.root, old, null_mut());
        page.doc.commit(320., 400.);
        page.doc.focus_node_from_script(old);
        let (x, y) = page.touch_down(Blank);

        page.doc.remove_node(page.doc.root, old);
        Doc::release_node_async(old);
        KEPT.set((old.cast(), false));
        page.doc.commit(320., 400.);
        page.doc.drain_release_queue();
        let new = page.doc.create_node(Tag::View);
        assert_eq!(new, old, "a node in the memory of the freed one");
        page.doc.set_attr(new, "tabindex", Some("0"));
        page.doc.insert_node(page.doc.root, new, null_mut());
        page.doc.focus_node_from_script(new);
        assert!(page.doc.input.focus_visible);
        page.doc.release_touch(x, y);
        assert_eq!(page.doc.input.focused, new);
        assert!(page.doc.input.focus_visible);
    }
}

/// A dialog open on load has its ring in the first frame, before any JavaScript, and showing it
/// again as the app starts changes nothing.
#[test]
fn a_baked_open_dialog_has_its_ring_in_the_first_frame() {
    let css = ".box { width: 40px; height: 20px; background-color: white }
               .box:focus-visible { background-color: #42e58b }
               bake-modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0 }";
    unsafe {
        let mut source = mock_doc();
        source.load_stylesheet(css);
        let modal = source.create_node(Tag::Modal);
        for (name, value) in [("data-bake-level", "1"), ("aria-modal", "true"), ("open", "true")] {
            source.set_attr(modal, name, Some(value));
        }
        let close = source.create_node(Tag::View);
        source.set_class_list(close, "box");
        source.set_attr(close, "role", Some("tab"));
        source.set_handlers(close, HANDLER_BUTTON);
        source.insert_node(modal, close, null_mut());
        source.insert_node(source.root, modal, null_mut());
        source.commit(320., 400.);
        let bytes = encode_baked_from_doc(&source, css, 0, 0, 320., 400.);

        let mut doc = mock_doc();
        load_baked(&mut doc, &bytes, None).expect("load .baked");
        doc.commit(320., 400.);
        let modal = (&(*doc.root).children)[0];
        let close = (&(*modal).children)[0];
        let green = 0xff42e58b;
        assert_eq!((doc.input.focused, doc.input.focus_visible), (close, true), "first frame");
        let view = bake_host::MockViewId((*close).view as usize);
        let painted = doc.host.calls.iter().rev().find_map(|call| match call {
            bake_host::HostCall::SetVisual { view: v, visual } if *v == view => Some(visual.bg_argb),
            _ => None,
        });
        assert_eq!(painted, Some(green), "painted in the first frame");

        // What the renderer does when it adopts the snapshot.
        doc.set_handlers(close, HANDLER_BUTTON | HANDLER_PRESS);
        doc.show_modal(modal);
        doc.commit(320., 400.);
        assert_eq!((doc.input.focused, doc.input.focus_visible), (close, true), "after JavaScript starts");
        assert_eq!((*close).computed.background_color, green);
    }
}
