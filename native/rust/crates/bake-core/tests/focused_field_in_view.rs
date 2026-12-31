//! While the on-screen keyboard is shown, a scroll box that gets shorter keeps the focused field in view.
//! The model is the interval of offsets that show the whole field. The result is the one nearest to the
//! offset that the user left, so nothing moves that does not have to.
//! Chromium does it only for the keyboard: without one, a box that gets shorter does not scroll.
#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::doc::KeyboardFrame;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use bake_host::HostCall;
use support::{mock_doc, MockDoc as Doc};

const SHOWN: u8 = 1;
const WILL_SHOW: u8 = 2;
const WILL_HIDE: u8 = 3;
const MOVE: u8 = 4;
const FIELD: f32 = 40.;

/// The offset nearest to `from` that shows the field at `top` in a box of `port`.
fn nearest(from: f32, top: f32, port: f32) -> f32 {
    from.clamp(top + FIELD - port, top)
}

fn keyboard(phase: u8, height: f64) -> KeyboardFrame {
    KeyboardFrame { height, phase, progress: height / 300., target: 300., visible: phase != 0, ..Default::default() }
}

unsafe fn open(doc: &mut Doc) {
    for frame in [keyboard(WILL_SHOW, 0.), keyboard(MOVE, 150.), keyboard(SHOWN, 300.)] {
        doc.keyboard_frame(frame);
    }
}

unsafe fn close(doc: &mut Doc) {
    for frame in [keyboard(WILL_HIDE, 300.), keyboard(MOVE, 150.), keyboard(0, 0.)] {
        doc.keyboard_frame(frame);
    }
}

unsafe fn node(doc: &mut Doc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.insert_node(parent, n, null_mut());
    doc.set_attr(n, "style", Some(style));
    n
}

struct Page { doc: Box<Doc>, around: *mut Node, scroll: *mut Node, content: *mut Node, field: *mut Node }

/// An 800 px page > `around` > a scroll view that fills it > 2000 px of content with a field at `top`.
unsafe fn page(top: f32, from: f32) -> Page {
    let mut doc = mock_doc();
    let root = doc.root;
    let around = node(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
    let scroll = node(&mut doc, around, Tag::ScrollView, "position:relative;flex:1;min-height:0");
    let content = node(&mut doc, scroll, Tag::View, "height:2000px;flex-shrink:0");
    let field = node(&mut doc, content, Tag::TextInput,
        &format!("position:absolute;box-sizing:border-box;height:{FIELD}px;top:{top}px"));
    doc.commit(390., 800.);
    doc.focus_node(field, true);
    doc.set_scroll_offset(scroll, 0., from);
    Page { doc, around, scroll, content, field }
}

unsafe fn assert_in_view(doc: &Doc, field: *mut Node, scroll: *mut Node, what: &str) {
    let (f, s) = (doc.node_rect(field), doc.node_rect(scroll));
    assert!(f.y >= s.y && f.y + f.h <= s.y + s.h, "{what}: {}..{} in {}..{}", f.y, f.y + f.h, s.y, s.y + s.h);
}

/// `KeyboardAvoidingView` with `padding` (1) and `height` (2) makes the scroll view 500 px high.
#[test]
fn an_avoiding_view_keeps_the_field_in_view() {
    unsafe {
        for (kind, name) in [(1, "padding"), (2, "height")] {
            for (top, from) in [(700., 0.), (900., 250.), (460., 0.), (461., 0.), (100., 0.), (600., 600.)] {
                let what = format!("{name}, field at {top}, scrolled by {from}");
                let Page { mut doc, around, scroll, field, .. } = page(top, from);
                doc.bind_keyboard(around, kind, 0., 0.);
                doc.commit(390., 800.);
                open(&mut doc);
                assert_eq!(doc.node_rect(scroll).h, 500., "{what}: the box got shorter");
                assert_eq!((*scroll).scroll_y, nearest(from, top, 500.), "{what}");
                assert_in_view(&doc, field, scroll, &what);
                close(&mut doc);
                assert_eq!((*scroll).scroll_y, nearest(from, top, 500.), "{what}: nothing scrolls back");
            }
        }
    }
}

/// The app makes the box shorter itself, in one or more steps, after the keyboard has settled.
#[test]
fn a_box_that_the_app_makes_shorter_keeps_the_field_in_view() {
    unsafe {
        let Page { mut doc, around, scroll, field, .. } = page(700., 0.);
        open(&mut doc);
        assert_eq!((*scroll).scroll_y, 0., "the box is as high as before");
        let mut offset = 0.;
        for height in [500., 300., 600., 200.] {
            doc.set_attr(around, "style", Some(&format!("height:{height}px;flex-shrink:0")));
            doc.commit(390., 800.);
            offset = nearest(offset, 700., height);
            assert_eq!((*scroll).scroll_y, offset, "{height} px");
            assert_in_view(&doc, field, scroll, &format!("{height} px"));
        }
    }
}

/// Android's `adjustResize`: the window is shorter, and the keyboard covers nothing of it.
#[test]
fn a_shorter_window_keeps_the_field_in_view() {
    unsafe {
        let Page { mut doc, around, scroll, field, .. } = page(700., 0.);
        doc.set_attr(around, "style", Some("height:100%"));
        doc.commit(390., 800.);
        doc.keyboard_frame(KeyboardFrame { target: 0., ..keyboard(SHOWN, 0.) });
        doc.commit(390., 500.);
        assert_eq!((*scroll).scroll_y, nearest(0., 700., 500.));
        assert_in_view(&doc, field, scroll, "500 px");
    }
}

/// Every scroll box around the field, from the inside out.
#[test]
fn each_scroll_box_around_the_field_moves_only_as_far_as_it_must() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let around = node(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
        let outer = node(&mut doc, around, Tag::ScrollView, "position:relative;flex:1;min-height:0");
        let content = node(&mut doc, outer, Tag::View, "height:2000px;flex-shrink:0;padding-top:400px");
        let inner = node(&mut doc, content, Tag::ScrollView, "position:relative;height:360px;flex-shrink:0");
        let long = node(&mut doc, inner, Tag::View, "height:900px;flex-shrink:0");
        let field = node(&mut doc, long, Tag::TextInput, "position:absolute;box-sizing:border-box;height:40px;top:300px");
        doc.commit(390., 800.);
        doc.focus_node(field, true);
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(390., 800.);
        open(&mut doc);
        // The inner box keeps its height and still shows the field, which starts at 700 in the outer one.
        assert_eq!(((*inner).scroll_y, (*outer).scroll_y), (0., 240.));
        assert_in_view(&doc, field, outer, "the outer box");
    }
}

#[test]
fn nothing_scrolls_for_a_field_out_of_view_without_a_keyboard_or_with_a_rule_of_its_own() {
    unsafe {
        // The user has scrolled the field away. A keyboard that opens does not fetch it back.
        let Page { mut doc, around, scroll, .. } = page(1500., 0.);
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(390., 800.);
        open(&mut doc);
        assert_eq!((*scroll).scroll_y, 0., "a field out of view");

        // As in Chromium: `scrollTop` stays 0 when the box alone gets shorter.
        let Page { mut doc, around, scroll, .. } = page(700., 0.);
        doc.set_attr(around, "style", Some("height:500px;flex-shrink:0"));
        doc.commit(390., 800.);
        assert_eq!((*scroll).scroll_y, 0., "no keyboard");

        // `KeyboardAwareScrollView` scrolls by its own clearance, which only its renderer asks for.
        let Page { mut doc, around, scroll, content, .. } = page(700., 0.);
        doc.bind_keyboard(content, 6, 20., 0.);
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(390., 800.);
        open(&mut doc);
        assert_eq!((*scroll).scroll_y, 0., "a KeyboardAwareScrollView");

        // A field that does not fit: the host shows its caret, which the core does not know.
        let Page { mut doc, around, scroll, field, .. } = page(100., 0.);
        doc.set_attr(field, "style", Some("position:absolute;box-sizing:border-box;height:600px;top:100px"));
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(390., 800.);
        open(&mut doc);
        assert_eq!((doc.node_rect(field).h, (*scroll).scroll_y), (600., 0.), "a taller field");

        // No field has the focus.
        let Page { mut doc, around, scroll, field, .. } = page(700., 0.);
        doc.focus_node(null_mut(), false);
        doc.bind_keyboard(around, 1, 0., 0.);
        doc.commit(390., 800.);
        open(&mut doc);
        assert_eq!((*scroll).scroll_y, 0., "no focus");
    }
}

/// One commit makes the box and its content shorter. The offset is past the new end, and at that end the field is
/// above the box. The host gets one offset, the last one, so the app hears one `scroll`.
#[test]
fn a_new_end_and_the_field_move_the_scroll_view_once() {
    unsafe {
        let mut doc = mock_doc();
        let root = doc.root;
        let around = node(&mut doc, root, Tag::View, "height:800px;flex-shrink:0");
        let scroll = node(&mut doc, around, Tag::ScrollView, "flex:1;min-height:0");
        let above = node(&mut doc, scroll, Tag::View, "height:1500px;flex-shrink:0");
        let field = node(&mut doc, scroll, Tag::TextInput, &format!("box-sizing:border-box;height:{FIELD}px;flex-shrink:0"));
        let below = node(&mut doc, scroll, Tag::View, "height:1000px;flex-shrink:0");
        doc.commit(390., 800.);
        doc.focus_node(field, true);
        open(&mut doc);
        doc.set_scroll_offset(scroll, 0., 1400.);
        doc.host.calls.clear();
        doc.set_attr(around, "style", Some("height:500px;flex-shrink:0"));
        doc.set_attr(above, "style", Some("height:300px;flex-shrink:0"));
        doc.set_attr(below, "style", Some("height:700px;flex-shrink:0"));
        doc.commit(390., 800.);
        let end = 300. + FIELD + 700. - 500.;
        assert_eq!((*scroll).scroll_y, nearest(1400f32.min(end), 300., 500.));
        assert_in_view(&doc, field, scroll, "after both");
        let told = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetScrollTo { .. })).count();
        assert_eq!(told, 1);
    }
}
