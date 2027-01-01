#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::tags::Tag;
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const SIZE: &str = "width: 100px; height: 100px; flex-shrink: 0";

/// A box of 100 x 100 around content of 300 x 250 that the app has scrolled 60 from its start and 70 down.
unsafe fn scrolled(tag: Tag, dir: &str, css: &str) -> (Box<MockDoc>, *mut bake_core::node::Node, *mut bake_core::node::Node) {
    let mut doc = mock_doc();
    doc.load_stylesheet(css);
    let (around, node, content) = (doc.create_node(Tag::View), doc.create_node(tag), doc.create_node(Tag::View));
    let root = doc.root;
    doc.insert_node(root, around, null_mut());
    doc.insert_node(around, node, null_mut());
    doc.insert_node(node, content, null_mut());
    doc.set_attr(content, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
    doc.set_class_list(node, "b a");
    doc.commit(390., 844.);
    doc.scroll_to(node, if dir == "rtl" { -60. } else { 60. }, 70., false);
    doc.commit(390., 844.);
    (doc, around, node)
}

/// What the change of this commit and of two empty ones after it says: the offset, the `scroll` events, and how often the host
/// was sent to an offset and got a range.
unsafe fn seen(doc: &mut MockDoc, node: *mut bake_core::node::Node, change: impl FnOnce(&mut MockDoc)) -> ((f32, f32), usize, usize, usize) {
    (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
    change(doc);
    for _ in 0..3 {
        doc.commit(390., 844.);
    }
    let sent = doc.host.calls.iter().filter(|call| matches!(call, HostCall::SetScrollTo { .. })).count();
    (doc.scroll_offset(node), doc.host.scroll_events.len(), sent, doc.host.scroll_ranges.len())
}

/// A box that is no scroll container on both axes sends no `scroll` event, and has its old offset when it scrolls again, as a
/// `div` in Chromium 159.0.8154.6.
#[test]
fn a_scrolled_box_has_its_offset_again_after_clip() {
    let mut wrong = Vec::new();
    for dir in ["ltr", "rtl"] { for way in ["class", "inline", "hover", "active", "ancestor"] { for tag in [Tag::View, Tag::ScrollView] {
        for (from, to) in [("auto auto", "clip clip"), ("hidden hidden", "clip clip"), ("auto auto", "visible clip")] {
            unsafe {
                let css = format!(".b {{ {SIZE}; direction: {dir} }} .a {{ overflow: auto }} .p {{ overflow: {from} }} .q {{ overflow: {to} }} .h:hover {{ overflow: {to} }} .k:active {{ overflow: {to} }} .up .p {{ overflow: {to} }}");
                let (mut doc, around, node) = scrolled(tag, dir, &css);
                doc.set_class_list(node, match way { "class" | "inline" | "ancestor" => "b p", "hover" => "b p h", _ => "b p k" });
                doc.commit(390., 844.);
                let [on, back] = [true, false].map(|on| seen(&mut doc, node, |doc| match way {
                    "class" => doc.set_class_list(node, if on { "b q" } else { "b p" }),
                    "inline" => doc.set_attr(node, "style", on.then(|| format!("overflow: {to}")).as_deref()),
                    "hover" => doc.input.set_hover(if on { node } else { null_mut() }),
                    "active" => doc.input.set_active(if on { node } else { null_mut() }),
                    _ => doc.set_class_list(around, if on { "up" } else { "" }),
                }));
                let old = (if dir == "rtl" { -60. } else { 60. }, 70.);
                let right = if tag == Tag::ScrollView {
                    // A gap: a ScrollView still reads its position while it clips, Chromium reads 0. Its host hears nothing.
                    (on, back) == ((old, 0, 0, 0), (old, 0, 0, 0))
                } else {
                    (on.0, on.1, back.0, back.1) == ((0., 0.), 0, old, 0)
                };
                if !right {
                    wrong.push(format!("{dir} {way} {tag:?} {from} to {to}: {on:?}, back {back:?}"));
                }
            }
        }
    } } }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}

/// `clip` beside an axis that is a scroll container brings its own axis to the start, with one `scroll` event, and the way back
/// moves nothing. A `View` and a `ScrollView` do the same as a `div` in Chromium 159.0.8154.6.
#[test]
fn clip_beside_a_scrolling_axis_moves_once() {
    let mut wrong = Vec::new();
    for tag in [Tag::View, Tag::ScrollView] { for (dir, sign) in [("ltr", 1.), ("rtl", -1.)] {
        for (from, to, (x, y)) in [
            ("auto auto", "auto clip", (60., 0.)),
            ("auto auto", "clip auto", (0., 70.)),
            ("hidden hidden", "hidden clip", (60., 0.)),
            ("auto hidden", "auto clip", (60., 0.)),
        ] {
            unsafe {
                let css = format!(".b {{ {SIZE}; direction: {dir} }} .a {{ overflow: auto }} .p {{ overflow: {from} }} .q {{ overflow: {to} }}");
                let (mut doc, _, node) = scrolled(tag, dir, &css);
                doc.set_class_list(node, "b p");
                doc.commit(390., 844.);
                let on = seen(&mut doc, node, |doc| doc.set_class_list(node, "b q"));
                let back = seen(&mut doc, node, |doc| doc.set_class_list(node, "b p"));
                // The start of this content is at its right end, which has an offset in the host only while that axis has a range.
                let start_moves = usize::from(dir == "rtl" && x == 0.);
                let stays = (x * sign, y);
                if (on, back) != ((stays, 1, 1, 1), (stays, 0, start_moves, 1)) {
                    wrong.push(format!("{tag:?} {dir} {from} to {to}: {on:?}, back {back:?}"));
                }
            }
        }
    } }
    assert!(wrong.is_empty(), "{} wrong:\n{}", wrong.len(), wrong.join("\n"));
}
