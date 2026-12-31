//! How often layout asks the host for the font of a text whose font stays the same. On Android each question is a call
//! into Java that makes two objects.
#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::Cell;
use std::ffi::c_void;

mod support;
use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::tags::Tag;
use support::{MockDoc as Doc, mock_doc};

thread_local! {
    static ASKED: Cell<u32> = const { Cell::new(0) };
    /// The app has registered the font `Later`. Its letters are twice as high as those of the font before it.
    static REGISTERED: Cell<bool> = const { Cell::new(false) };
}

unsafe fn metrics(_: *mut c_void, families: &[String], size: f32, _: u16, _: bool) -> Option<HostFontMetrics> {
    ASKED.set(ASKED.get() + 1);
    let later = REGISTERED.get() && families.iter().any(|f| f == "Later");
    let ascent = if later { size * 2.0 } else { size };
    Some(HostFontMetrics { ascent, descent: size * 0.25, normal_line_height: size * 1.25, ..Default::default() })
}

unsafe fn add(doc: &mut Doc, parent: *mut Node, kind: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(kind);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, std::ptr::null_mut());
    node
}

/// The page of the Android byte test (`CommitAllocationDeviceTest.kt`, `BREAKS`): the questions of each commit that
/// changes the width of the text's box. Both widths were laid out before the first one that counts.
unsafe fn questions(text_style: &str) -> Vec<u32> {
    let mut doc = mock_doc();
    // As Android: it measures a text whose style has a font family. The page has one, from the user agent's `:root`.
    doc.styled_measure = Some(|_, _, text, _, _, _, _, width, _, _| {
        let w = text.chars().count() as f32 * 6.0;
        Some((w.min(width), (w / width).ceil().max(1.0) * 12.0))
    });
    doc.styled_font_metrics = Some(metrics);
    let root = doc.root;
    let page = add(&mut doc, root, Tag::View, "width: 280px; height: 160px");
    add(&mut doc, page, Tag::View, "height: 20px");
    let clip = add(&mut doc, page, Tag::View, "height: 100px; overflow: hidden");
    let moving = add(&mut doc, clip, Tag::View, "width: 100px; height: 20px; flex-shrink: 0");
    let holder = add(&mut doc, page, Tag::View, "width: 90px; height: 28px");
    let line = add(&mut doc, holder, Tag::Text, text_style);
    doc.set_text(line, "abcd efgh");
    doc.commit(280.0, 160.0);
    let mut commit = |odd: bool| {
        ASKED.set(0);
        let (height, width) = if odd { (60, 40) } else { (20, 90) };
        doc.set_attr(moving, "style", Some(&format!("width: 100px; height: {height}px; flex-shrink: 0")));
        doc.set_attr(holder, "style", Some(&format!("width: {width}px; height: 28px")));
        doc.commit(280.0, 160.0);
        ASKED.get()
    };
    for i in 0..4 {
        commit(i % 2 == 0);
    }
    (0..6).map(|i| commit(i % 2 == 0)).collect()
}

#[test]
fn a_text_in_a_box_that_changes_asks_for_its_font_no_more() {
    let asked = |style| unsafe { questions(style) };
    let spaced = asked("font-family: Times; font-size: 10px; line-height: 14px; letter-spacing: 1px");
    let plain = asked("font-family: Times; font-size: 10px; line-height: 14px");
    assert_eq!((spaced, plain), (vec![0; 6], vec![0; 6]), "questions of each commit, with spacing and without");
}

/// The width of a field without a width of its own comes from its font too, by another way than a line of a text.
#[test]
fn a_field_and_a_text_in_one_font_ask_for_it_once() {
    const FONT: &str = "font-family: Own; font-size: 10px; line-height: 14px";
    for kinds in [[Tag::TextInput, Tag::Text], [Tag::Text, Tag::TextInput]] {
        unsafe {
            let mut doc = mock_doc();
            doc.styled_measure = Some(|_, _, text, _, _, _, _, width, _, _| {
                Some(((text.chars().count() as f32 * 6.0).min(width), 12.0))
            });
            doc.styled_font_metrics = Some(metrics);
            let root = doc.root;
            for kind in kinds {
                let node = add(&mut doc, root, kind, FONT);
                if kind == Tag::Text {
                    doc.set_text(node, "abcd");
                }
            }
            ASKED.set(0);
            doc.commit(280.0, 160.0);
            assert_eq!(doc.default_width_runs(), 1, "SETUP: the field has its width from the font, {kinds:?}");
            assert_eq!(ASKED.get(), 1, "questions about the font, {kinds:?}");
        }
    }
}

/// Two texts that stand on one baseline. Returns how far the first one is below the second.
unsafe fn step(doc: &mut Doc, [first, second]: [*mut Node; 2]) -> f32 {
    doc.commit(280.0, 160.0);
    doc.node_layout_frame(first).y - doc.node_layout_frame(second).y
}

unsafe fn on_one_baseline(doc: &mut Doc, styles: [&str; 2]) -> [*mut Node; 2] {
    let root = doc.root;
    let row = add(doc, root, Tag::View, "width: 280px; flex-direction: row; align-items: baseline");
    styles.map(|style| {
        let text = add(doc, row, Tag::Text, style);
        doc.set_text(text, "ab");
        text
    })
}

/// In lines of 40 px the baselines are 23 px down at 10 px and 27 px down at 20 px. `Later` has it at 28 px at 10 px.
#[test]
fn a_font_that_is_registered_later_moves_the_baseline() {
    unsafe {
        REGISTERED.set(false);
        let mut doc = mock_doc();
        doc.styled_font_metrics = Some(metrics);
        let styles =
            ["font-family: Later; font-size: 10px; line-height: 40px", "font-family: Other; font-size: 20px; line-height: 40px"];
        let texts = on_one_baseline(&mut doc, styles);
        let before = step(&mut doc, texts);
        REGISTERED.set(true);
        doc.invalidate_font_metrics();
        assert_eq!((before, step(&mut doc, texts)), (4.0, -1.0));
    }
}

/// In lines of 80 px the baselines are 46 px down at 16 px, 52 px at 32 px and 64 px at 64 px.
#[test]
fn a_new_font_scale_moves_the_baseline() {
    unsafe {
        let mut doc = mock_doc();
        doc.styled_font_metrics = Some(metrics);
        let texts = on_one_baseline(&mut doc, ["font-size: 1rem; line-height: 80px", "font-size: 2rem; line-height: 80px"]);
        let before = step(&mut doc, texts);
        doc.set_font_scale(2.0);
        assert_eq!((before, step(&mut doc, texts)), (6.0, 12.0));
    }
}
