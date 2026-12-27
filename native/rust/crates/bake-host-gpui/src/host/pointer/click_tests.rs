//! A click whose page changes between the press and the release (#790). Chromium is the reference for each case.
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_BUTTON, HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;

use crate::host::BakeDesktopHost;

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
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        if KEPT.get() == (ptr, false) {
            KEPT.set((ptr, true));
            return;
        }
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        unsafe { System.alloc_zeroed(layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        unsafe { System.realloc(ptr, layout, size) }
    }
}

/// `body` runs with `add(parent, tag, name, class)`, which logs `<type>@<name>` of its events.
fn page(body: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .box { display: flex; width: 200px; height: 40px } .half { width: 200px; height: 20px }
         .up { margin-top: -40px } .down { margin-top: 200px } .gone { display: none } .unseen { visibility: hidden } .seen { visibility: visible }
         .sheet { position: absolute; inset: auto 0 0 0; height: 200px; margin: 0; padding: 0; border: 0 } .fill { position: absolute; inset: 0; z-index: -1 }
         .modal { position: fixed; inset: 0; margin: 0; padding: 0; border: 0; width: 100vw; height: 100vh }",
    );
    let js = format!(
        r#"
        var root = __bn.root(), names = {{}}, on = {{}};
        var VIEW = {view}, FIELD = {field}, MODAL = {modal}, CHECKBOX = {checkbox}, PRESS = {press}, POINTER = {pointer};
        // What a `<Pressable>` sends: a press focuses a `<button>`, but not a `<div role="button">` (Chromium 159).
        var BUTTON = PRESS | {stands_for_button};
        function add(parent, tag, name, cls, handlers) {{
            return place(parent, __bn.create(tag), name, cls, handlers);
        }}
        function place(parent, n, name, cls, handlers) {{
            __bn.className(n, cls);
            if (handlers) {{ __bn.handlers(n, handlers); if (handlers & PRESS) __bn.attr(n, "role", "button"); }}
            __bn.insert(parent, n, null);
            names[__bn.key(n)] = name;
            return n;
        }}
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "pointerover" || type === "pointerout") return 0;
            var event = type + "@" + names[key];
            if (type !== "pointerdown" && type !== "pointerup") console.log("ev=" + event);
            if (on[event]) {{ on[event](); __bn.commit(); }}
            return 1;
        }};
        {body}
        __bn.commit();
        "#,
        view = Tag::View as u32,
        field = Tag::TextInput as u32,
        modal = Tag::Modal as u32,
        checkbox = bake_core::custom_view::CUSTOM_TYPE_CHECKBOX,
        press = HANDLER_PRESS,
        pointer = HANDLER_POINTER,
        stands_for_button = HANDLER_BUTTON,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "click.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

/// Presses at `(20, from)` and releases at `(20, to)`.
fn click(host: &mut BakeDesktopHost, from: f32, to: f32) -> String {
    host.handle_pointer_down(20.0, from);
    host.commit_current();
    host.handle_pointer_up(20.0, to);
    host.handle_click(20.0, to);
    host.commit_current();
    events(host)
}

fn events(host: &BakeDesktopHost) -> String {
    host.logs().iter().filter_map(|(_, m)| m.strip_prefix("ev=")).collect::<Vec<_>>().join(",")
}

fn child(host: &BakeDesktopHost, index: usize) -> *mut Node {
    unsafe { (&(*host.doc.root).children)[index] }
}

const TWO_FIELDS: &str = r#"
    var ra = add(root, VIEW, "ra", "box"), a = add(ra, FIELD, "a", "box");
    var rb = add(root, VIEW, "rb", "box"), b = add(rb, FIELD, "b", "box");"#;

#[test]
fn a_field_whose_row_moves_keeps_the_focus() {
    let mut host = page(&format!(r#"{TWO_FIELDS}
        on["focus@a"] = () => {{ __bn.className(ra, "box down"); __bn.className(rb, "box up"); __bn.insert(root, ra, null); }};"#));
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    assert!(!host.doc.input.focused.is_null());
}

#[test]
fn a_field_whose_row_is_hidden_blurs_once_and_no_other_takes_the_focus() {
    for hide in ["gone", "unseen"] {
        let mut host = page(&format!(r#"{TWO_FIELDS} on["focus@a"] = () => __bn.className(ra, "box {hide}");"#));
        assert_eq!(click(&mut host, 20.0, 20.0), "focus@a,blur@a", "{hide}");
        assert!(host.doc.input.focused.is_null(), "{hide}");
    }
}

#[test]
fn a_visible_field_in_a_row_with_hidden_visibility_keeps_the_focus() {
    let mut host = page(r#"var ra = add(root, VIEW, "ra", "box"), a = add(ra, FIELD, "a", "box seen");
        on["focus@a"] = () => __bn.className(ra, "box unseen");"#);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    assert!(!host.doc.input.focused.is_null());
}

#[test]
fn a_layout_change_during_a_press_leaves_the_focus_in_the_field() {
    // The list of #720: a line above it fills, and an empty edge lies under the pointer at the release.
    let mut host = page(r#"var line = add(root, VIEW, "line", ""), a = add(root, FIELD, "a", "box");"#);
    host.handle_pointer_down(20.0, 10.0);
    let line = child(&host, 0);
    unsafe { host.doc.set_attr(line, "class", Some("half")) };
    host.commit_current();
    host.handle_pointer_up(20.0, 10.0);
    host.handle_click(20.0, 10.0);
    host.commit_current();
    assert_eq!(events(&host), "focus@a");
    assert_eq!(host.doc.input.focused, child(&host, 1));
}

#[test]
fn a_button_that_comes_under_the_pointer_is_not_pressed() {
    let body = r#"var a = add(root, FIELD, "a", "box"), b = add(root, VIEW, "b", "box", BUTTON);
        on["focus@a"] = () => __bn.className(b, "box up");"#;
    let mut host = page(body);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
    // Pressed itself, it still answers.
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a,blur@a,focus@b,press@b");
}

#[test]
fn a_button_that_moves_away_after_the_press_is_not_pressed() {
    let mut host = page(r#"var a = add(root, VIEW, "a", "box", BUTTON | POINTER);
        on["pointerdown@a"] = () => __bn.className(a, "box down");"#);
    assert_eq!(click(&mut host, 20.0, 20.0), "focus@a");
}

#[test]
fn a_press_and_release_on_two_children_of_a_button_press_it_once() {
    let mut host = page(r#"var a = add(root, VIEW, "a", "", BUTTON); add(a, VIEW, "x", "half"); add(a, VIEW, "y", "half");"#);
    assert_eq!(click(&mut host, 18.0, 22.0), "focus@a,press@a");
}

#[test]
fn a_checkbox_answers_only_to_its_own_press() {
    let body = r#"var a = add(root, VIEW, "a", "box", POINTER), s = place(root, __bn.createCustom(CHECKBOX), "s", "box", PRESS);"#;
    let mut host = page(&format!(r#"{body} on["pointerdown@a"] = () => __bn.className(s, "box up");"#));
    assert!(!click(&mut host, 20.0, 20.0).contains("@s"));
    let mut host = page(body);
    assert!(click(&mut host, 60.0, 60.0).contains("change@s"));
}

#[test]
fn a_pressed_node_that_leaves_the_tree_makes_no_click() {
    // Its parent would be the common ancestor, and Chromium does not click it either.
    let mut host = page(r#"var a = add(root, VIEW, "a", "box", BUTTON), x = add(a, VIEW, "x", "half", POINTER);
        on["pointerdown@x"] = () => { __bn.remove(a, x); };"#);
    assert_eq!(click(&mut host, 10.0, 10.0), "focus@a");
}

#[test]
fn a_press_on_plain_content_and_a_release_on_a_button_press_nothing() {
    let mut host = page(r#"add(root, VIEW, "plain", "box"); add(root, VIEW, "b", "box", BUTTON);"#);
    assert_eq!(click(&mut host, 38.0, 42.0), "");
}

#[test]
fn a_pressed_button_whose_row_the_page_moves_makes_no_click() {
    // Measured in Chromium with `insertBefore` and `moveBefore`: the button is under the pointer all the time.
    let body = |moved: &str, before: &str| format!(r#"
        var ra = add(root, VIEW, "ra", "box"), a = add(ra, VIEW, "a", "box", BUTTON | POINTER), rb = add(root, VIEW, "rb", "");
        on["pointerdown@a"] = () => __bn.insert(root, {moved}, {before});"#);
    assert_eq!(click(&mut page(&body("ra", "null")), 20.0, 20.0), "focus@a");
    // Another row that moves around it changes nothing.
    assert_eq!(click(&mut page(&body("rb", "ra")), 20.0, 20.0), "focus@a,press@a");
}

const SHEET: &str = r#"
    var sheet = add(root, MODAL, "sheet", "sheet"), f = add(sheet, FIELD, "f", "half");
    __bn.attr(sheet, "open", ""); names[__bn.key(sheet)] = "sheet";"#;

#[test]
fn a_sheet_closes_only_for_a_press_and_a_release_beside_it() {
    // Chromium, `<dialog closedby="any">`: a text selection that ends beside the dialog does not close it.
    let closes = |from, to| click(&mut page(SHEET), from, to).contains("dismiss@sheet");
    let inside = {
        let host = page(SHEET);
        (0..480).map(|y| y as f32).find(|&y| matches!(host.click_route(20.0, y), super::ClickRoute::Node { .. })).unwrap()
    };
    let beside = if inside > 0.0 { inside - 1.0 } else { 479.0 };
    assert!(!closes(inside, beside), "from the field to the backdrop");
    assert!(!closes(beside, inside), "from the backdrop to the field");
    assert!(closes(beside, beside));
}

#[test]
fn a_modal_closes_only_for_a_press_and_a_release_outside() {
    // The parts of a `<Modal>`: "out" lies behind the content and closes it.
    let events = |from, to| click(&mut page(r#"
        var m = add(root, MODAL, "m", "modal"); __bn.attr(m, "data-bake-level", "1");
        add(m, VIEW, "out", "fill", PRESS); add(m, FIELD, "f", "half"); __bn.showModal(m);"#), from, to);
    assert_eq!(events(18.0, 22.0), "focus@f");
    assert!(!events(22.0, 18.0).contains("press"));
    assert!(events(60.0, 60.0).contains("press@out"));
}

#[test]
fn a_new_sheet_in_the_memory_of_the_pressed_one_stays_open() {
    let mut host = page("");
    let root = host.doc.root;
    let backdrop = |host: &BakeDesktopHost, sheet| {
        matches!(host.click_route(300.0, 470.0), super::ClickRoute::DismissSheet(node) if node == sheet)
    };
    unsafe {
        let mut show = |host: &mut BakeDesktopHost, sheet| {
            host.doc.set_attr(sheet, "class", Some("sheet"));
            host.doc.set_attr(sheet, "open", Some(""));
            host.doc.insert_node(root, sheet, null_mut());
            host.commit_current();
        };
        let sheet = host.doc.create_node(Tag::Modal);
        show(&mut host, sheet);
        assert!(backdrop(&host, sheet));
        host.handle_pointer_down(300.0, 470.0);

        host.doc.remove_node(root, sheet);
        Doc::release_node_async(sheet);
        KEPT.set((sheet.cast(), false));
        assert_eq!(host.doc.drain_release_queue(), 1);
        let next = host.doc.create_node(Tag::Modal);
        assert_eq!(next, sheet, "a node in the memory of the freed sheet");
        show(&mut host, next);
        assert!(backdrop(&host, next));
        host.handle_pointer_up(300.0, 470.0);
        host.handle_click(300.0, 470.0);
        assert!((*next).get_attr("open").is_some());
    }
}
