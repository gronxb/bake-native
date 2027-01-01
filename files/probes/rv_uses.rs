#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::{KeyboardFrame, TouchFacts};
use bake_core::gesture::{Gesture, Phase, Recognizers};
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_PRESS_STATE, StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::{Tag, VIEW_KIND_SCROLL};
use std::{io::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};

// Everything else that reads the range or the start: one line for each use and each `overflow`, compared between two commits.
const W: [&str; 5] = ["visible", "clip", "hidden", "auto", "scroll"];
const OWN: [(&str, Option<(StyleKey, f64)>); 7] = [("none", None), ("x:visible", Some((StyleKey::OverflowX, 0.))), ("y:visible", Some((StyleKey::OverflowY, 0.))), ("x:auto", Some((StyleKey::OverflowX, 2.))), ("y:auto", Some((StyleKey::OverflowY, 2.))), ("x:hidden", Some((StyleKey::OverflowX, 1.))), ("y:hidden", Some((StyleKey::OverflowY, 1.)))];
fn scrolls(w: &str) -> bool { !["visible", "clip"].contains(&w) }
fn words(i: usize, own: &str) -> String {
    let (mut x, mut y) = (W[i / 5], W[i % 5]);
    if let Some((axis, w)) = own.split_once(':') { if axis == "x" { x = w } else { y = w } }
    let (p, q) = (scrolls(x), scrolls(y));
    if x == "visible" && q { x = "auto"; }
    if y == "visible" && p { y = "auto"; }
    format!("{x}/{y}")
}
struct Page { doc: Box<MockDoc>, outer: *mut Node, node: *mut Node, content: *mut Node }
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let n = doc.create_node(tag);
    doc.set_attr(n, "style", Some(style));
    doc.insert_node(parent, n, null_mut());
    n
}
// `outer` scrolls in both directions, or not at all. `first`: the class that the box has in its first layout.
unsafe fn page(tag: Tag, dir: &str, nest: bool, i: usize, own: usize, first: Option<&str>, more: &str) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir} }} .a {{ overflow: auto }} .q {{ overflow: {} {} }} .none {{ display: none }} {more}", W[i / 5], W[i % 5]).replace("XY", &format!("{} {}", W[i / 5], W[i % 5])));
    let root = doc.root;
    let outer = add(&mut doc, root, if nest { Tag::ScrollView } else { Tag::View }, "width: 200px; height: 200px; flex-shrink: 0");
    let wide = add(&mut doc, outer, Tag::View, if nest { "width: 500px; height: 500px; flex-shrink: 0" } else { "width: 150px; height: 150px; flex-shrink: 0" });
    let node = doc.create_node(tag);
    doc.set_class_list(node, first.unwrap_or("b q"));
    if let Some((key, v)) = OWN[own].1 { doc.set_style(node, key, v, UNIT_POINT); }
    doc.insert_node(wide, node, null_mut());
    let content = add(&mut doc, node, Tag::View, "position: relative; width: 300px; height: 250px; flex-shrink: 0");
    Page { doc, outer, node, content }
}
// What a wheel or a finger does in the gpui host (host/pointer/scroll.rs): the first box up the tree that can move takes it.
unsafe fn wheel(p: &Page, d: (f32, f32)) -> String {
    let mut at = p.content;
    while !at.is_null() {
        let n = &*at;
        if n.effective_view_kind() == VIEW_KIND_SCROLL && !n.holds_scroll() {
            let (_, (mx, my)) = p.doc.node_scroll_metrics(at);
            let next = ((n.scroll_x + d.0).clamp(0., mx.max(0.)), (n.scroll_y + d.1).clamp(0., my.max(0.)));
            if next != (n.scroll_x, n.scroll_y) { return format!("{} by {},{}", if at == p.node { "inner" } else if at == p.outer { "outer" } else { "other" }, next.0 - n.scroll_x, next.1 - n.scroll_y); }
        }
        at = n.parent;
    }
    "nobody".into()
}
unsafe fn calls(doc: &mut MockDoc) -> String {
    let s = format!("e{} r{:?} s{} c{}", doc.host.scroll_events.len(), doc.host.scroll_ranges.iter().map(|r| (r.x, r.y)).collect::<Vec<_>>(), doc.host.calls.iter().filter(|c| format!("{c:?}").starts_with("SetScrollTo")).count(), doc.host.calls.len());
    (doc.host.calls.clear(), doc.host.scroll_ranges.clear(), doc.host.scroll_events.clear());
    s
}
unsafe fn commit(doc: &mut MockDoc) { doc.commit(390., 844.); }

#[test]
fn rv_uses() {
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("RV_OUT").unwrap()).unwrap());
    unsafe { for tag in [Tag::View, Tag::ScrollView] { for dir in ["ltr", "rtl"] { for i in 0..25 { for own in 0..OWN.len() {
        let s = if dir == "rtl" { -1. } else { 1. };
        let key = format!("{tag:?} {dir} {} {} own {} | {}", W[i / 5], W[i % 5], OWN[own].0, words(i, OWN[own].0));
        let mut say = |what: &str, text: String| writeln!(out, "{what} | {key} | {}", text.replace("-0.0", "0.0")).unwrap();
        for late in [false, true] {
            // `late`: it was scrolled under `auto` before it got this style.
            let make = |nest: bool| { let mut p = page(tag, dir, nest, i, own, late.then_some("b a"), ""); commit(&mut p.doc); if late { p.doc.scroll_to(p.node, 60. * s, 70., false); commit(&mut p.doc); p.doc.set_class_list(p.node, "b q"); commit(&mut p.doc); } calls(&mut p.doc); p };
            let when = if late { "after a scroll" } else { "new" };
            let p = make(true);
            say(&format!("range {when}"), { let m = p.doc.node_scroll_metrics(p.node); format!("size {:?} range {:?} end {:?}", m.0, m.1, p.doc.scroll_end(p.node, m.1)) });
            for (name, d) in [("x+", (40., 0.)), ("x-", (-40., 0.)), ("y+", (0., 40.)), ("y-", (0., -40.)), ("xy", (40., 30.))] { say(&format!("wheel {name} {when}"), wheel(&p, d)); }
            for (name, d) in [("x", (-40., 0.)), ("y", (0., -40.))] {
                let mut p = make(false);
                let at = p.doc.node_rect(p.node);
                let from = (at.x + 50., at.y + 50.);
                p.doc.gesture_down(7, from, 1, Recognizers { slop: 5., long_press_ms: None, pan: true, pinch: false });
                let moved = p.doc.gesture_event(7, Phase::Move, (from.0 + d.0, from.1 + d.1), 2);
                say(&format!("drag {name} {when}"), format!("{}", moved.is_some_and(|(_, g)| g == Some(Gesture::Scroll))));
            }
            for (name, css) in [("", ""), ("pan-x", "pan-x"), ("pan-y", "pan-y")] {
                let mut p = make(false);
                if !css.is_empty() { p.doc.set_attr(p.content, "style", Some(&format!("position: relative; width: 300px; height: 250px; flex-shrink: 0; touch-action: {css}"))); }
                p.doc.set_handlers(p.content, HANDLER_PRESS_STATE);
                commit(&mut p.doc);
                let at = p.doc.node_rect(p.node);
                p.doc.touch_down(at.x + 50., at.y + 50., 1, 1000, TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false });
                say(&format!("press waits {name} {when}"), format!("{}", p.doc.touch_deadline().is_some()));
            }
            for (name, to) in [("x", (999., 0.)), ("y", (0., 999.)), ("xy", (999., 999.)), ("back", (-999., -999.)), ("small", (10., 20.))] {
                let mut p = make(true);
                let told = p.doc.scroll_to(p.node, to.0 * s, to.1, false);
                commit(&mut p.doc);
                say(&format!("script {name} {when}"), format!("{told} {:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc)));
            }
            {   // Content that gets smaller and larger again.
                let mut p = make(true);
                let mut text = String::new();
                for size in ["width: 130px; height: 120px", "width: 50px; height: 50px", "width: 400px; height: 400px"] { p.doc.set_attr(p.content, "style", Some(&format!("{size}; flex-shrink: 0"))); commit(&mut p.doc); text += &format!("{:?} {}; ", p.doc.scroll_offset(p.node), calls(&mut p.doc)); }
                say(&format!("content size {when}"), text);
            }
            {   // Hidden with its box and shown again, out of the page and back.
                let mut p = make(true);
                p.doc.set_class_list(p.node, "b q none"); commit(&mut p.doc);
                let a = format!("{:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc));
                p.doc.set_class_list(p.node, "b q"); commit(&mut p.doc);
                say(&format!("display none {when}"), format!("{a}; {:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc)));
                p.doc.set_class_list(p.node, "b a"); commit(&mut p.doc);
                say(&format!("then auto {when}"), format!("{:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc)));
            }
            {   // The style object is the last to change: removed, then `visible`, `hidden` and `auto` on each axis.
                let mut p = make(true);
                let mut text = String::new();
                for (key, v) in [(StyleKey::OverflowX, None), (StyleKey::OverflowY, None), (StyleKey::OverflowX, Some(0.)), (StyleKey::OverflowY, Some(0.)), (StyleKey::OverflowX, Some(2.)), (StyleKey::OverflowX, Some(1.)), (StyleKey::OverflowY, Some(2.))] { p.doc.set_style(p.node, key, v.unwrap_or(0.), if v.is_some() { UNIT_POINT } else { UNIT_UNSET }); commit(&mut p.doc); text += &format!("{:?} {}; ", p.doc.scroll_offset(p.node), calls(&mut p.doc)); }
                say(&format!("object {when}"), text);
            }
        }
        {   // Read and scroll before any layout, and between a change and its commit.
            let mut p = page(tag, dir, false, i, own, None, "");
            let a = format!("{:?} {:?}", p.doc.node_scroll_metrics(p.node).1, p.doc.scroll_offset(p.node));
            p.doc.scroll_to(p.node, 60. * s, 70., false);
            let b = format!("{:?}", p.doc.scroll_offset(p.node));
            commit(&mut p.doc);
            say("before a layout", format!("{a}; {b}; {:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc)));
            let mut p = page(tag, dir, false, i, own, Some("b a"), "");
            commit(&mut p.doc); p.doc.scroll_to(p.node, 60. * s, 70., false); commit(&mut p.doc); calls(&mut p.doc);
            p.doc.set_class_list(p.node, "b q");
            let a = format!("{:?}", p.doc.scroll_offset(p.node));
            p.doc.scroll_to(p.node, 50. * s, 40., false);
            let b = format!("{:?}", p.doc.scroll_offset(p.node));
            commit(&mut p.doc);
            say("change and scroll in one commit", format!("{a}; {b}; {:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc)));
        }
        {   // The keyboard takes the height of the box, and the field lies below (or to the right in `x`).
            let mut p = page(tag, dir, false, i, own, None, "");
            let (node, content) = (p.node, p.content);
            let doc = &mut p.doc;
            let root = doc.root;
            doc.insert_node(root, node, null_mut());
            doc.set_attr(node, "style", Some("width: 200px; height: 800px"));
            doc.set_attr(content, "style", Some("position: relative; width: 600px; height: 2000px; flex-shrink: 0"));
            let field = add(doc, content, Tag::TextInput, "position: absolute; top: 540px; left: 0; width: 100px; height: 40px");
            doc.commit(400., 800.);
            doc.focus_node(field, true);
            for (phase, height) in [(2, 0.), (4, 150.), (1, 300.)] { doc.keyboard_frame(KeyboardFrame { height, phase, progress: height / 300., target: 300., visible: true, ..Default::default() }); }
            calls(doc);
            doc.set_attr(node, "style", Some("width: 200px; height: 300px"));
            doc.commit(400., 800.);
            say("keyboard", format!("{:?} {}", doc.scroll_offset(node), calls(doc)));
        }
        // A transition and an animation that name `overflow`, and another value that really moves.
        for (name, css, on) in [
            ("transition all", ".t { transition: all 200ms linear; opacity: 1 } .on { opacity: 0.2 }", "b t q on"),
            ("transition overflow", ".t { transition: overflow 200ms linear allow-discrete, width 200ms linear } .on { width: 120px }", "b t q on"),
            ("animation overflow", "@keyframes o { from { overflow: auto; opacity: 1 } to { overflow: XY; opacity: 0.2 } } .on { animation: o 200ms linear both }", "b a on"),
            ("animation opacity", "@keyframes o { from { opacity: 1 } to { opacity: 0.2 } } .on { animation: o 200ms linear both }", "b q on"),
        ] {
            let mut p = page(tag, dir, false, i, own, Some("b t a"), css);
            commit(&mut p.doc); p.doc.scroll_to(p.node, 60. * s, 70., false); commit(&mut p.doc); calls(&mut p.doc);
            p.doc.set_class_list(p.node, on); commit(&mut p.doc);
            let mut text = format!("{} {:?} {}; ", p.doc.computed_style_prop(p.node, "overflow"), p.doc.scroll_offset(p.node), calls(&mut p.doc));
            for t in [0., 50., 120., 200., 250.] { p.doc.tick_motion_and_flush(t); text += &format!("{} {:?} {}; ", p.doc.computed_style_prop(p.node, "overflow"), p.doc.scroll_offset(p.node), calls(&mut p.doc)); }
            p.doc.set_class_list(p.node, "b t a"); commit(&mut p.doc);
            for t in [300., 400., 600.] { p.doc.tick_motion_and_flush(t); }
            text += &format!("{:?} {}", p.doc.scroll_offset(p.node), calls(&mut p.doc));
            say(name, text);
        }
        // A List and a field with the same styles.
        if tag == Tag::View { for (name, other) in [("List", Tag::List), ("TextInput", Tag::TextInput), ("textarea", Tag::TextInput)] {
            let mut p = page(other, dir, false, i, own, Some("b a"), "");
            if other == Tag::List { for (key, v) in [(StyleKey::ListItemCount, 20.), (StyleKey::ListItemHeight, 30.)] { p.doc.set_style(p.node, key, v, UNIT_POINT); } }
            if name == "textarea" { p.doc.set_attr(p.node, "data-multiline", Some("true")); p.doc.set_attr(p.node, "multiline", Some("true")); p.doc.set_attr(p.node, "value", Some("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen")); }
            commit(&mut p.doc); p.doc.scroll_to(p.node, 60. * s, 70., false); commit(&mut p.doc); calls(&mut p.doc);
            let mut text = String::new();
            for class in ["b q", "b a", "b q"] { p.doc.set_class_list(p.node, class); commit(&mut p.doc); text += &format!("{:?} {:?} {}; ", p.doc.node_scroll_metrics(p.node), p.doc.scroll_offset(p.node), calls(&mut p.doc)); }
            p.doc.scroll_to(p.node, 999. * s, 999., false); commit(&mut p.doc);
            say(name, format!("kind {} {text}{:?} {} wheel {} {}", (*p.node).effective_view_kind(), p.doc.scroll_offset(p.node), calls(&mut p.doc), wheel(&p, (0., 30.)), wheel(&p, (30., 0.))));
        } }
    } } } } }
}
