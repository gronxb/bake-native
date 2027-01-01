//! Every host call of a few cases, one by one, with the names of the boxes. A setter that sends the value its view already has is marked.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, style_keys::{StyleKey, UNIT_POINT, UNIT_UNSET}, tags::Tag};
use bake_host::MockHostConfig;
use std::{collections::HashMap, ptr::null_mut};
use support::{MockDoc, mock_doc};
const CSS: &str = "body { margin: 0 } .b { width: 100px; height: 60px; flex-shrink: 0; background: blue } .l { width: 100px; height: 60px; flex-shrink: 0; margin-top: -50px; background: red }
 .o5 { opacity: .5 } .hid { overflow: hidden } .tr { transform: translateX(3px) } .t { transition: opacity 100ms linear } .none { display: none } .sp { height: 10px; flex-shrink: 0 } .rel { position: relative } .off { margin-left: 7px }";
struct D { doc: Box<MockDoc>, names: HashMap<usize, &'static str>, last: HashMap<String, String> }
impl D {
    fn new() -> D { let mut doc = mock_doc(); unsafe { doc.load_stylesheet(CSS); } D { doc, names: HashMap::from([(MockHostConfig::ROOT_ID.0, "root")]), last: HashMap::new() } }
    unsafe fn div(&mut self, p: *mut Node, c: &str) -> *mut Node { let n = self.doc.create_node(Tag::View); if !c.is_empty() { self.doc.set_class_list(n, c); } self.doc.insert_node(p, n, null_mut()); n }
    unsafe fn class(&mut self, n: *mut Node, c: &str) { self.doc.set_class_list(n, c); self.doc.commit(240., 200.); }
    /// Prints what was called since the last time, without ends of commits. `what`: empty only learns the values.
    unsafe fn tell(&mut self, what: &str) {
        let (mut n, mut again) = (0, 0);
        for c in std::mem::take(&mut self.doc.host.calls) {
            let mut s = format!("{c:?}"); if s == "OnCommitEnd" { continue; }
            let key = s.split(", ").next().unwrap().to_string();
            let setter = s.starts_with("Set") && !key.contains("SetFocus");
            let same = setter && self.last.insert(key, s.clone()).as_ref() == Some(&s);
            for (id, name) in &self.names { s = s.replace(&format!("MockViewId({id})"), name); }
            if s.starts_with("SetVisual") { let o = s.find("opacity: ").map_or("", |i| s[i..].split(',').next().unwrap()); s = format!("SetVisual {{ {} {o} }}", s["SetVisual { ".len()..].split(',').next().unwrap()); }
            n += 1; again += i32::from(same);
            if !what.is_empty() { println!("LIST {what} | {s}{}", if same { "   <- SAME VALUE AGAIN" } else { "" }); }
        }
        if !what.is_empty() { println!("LIST {what} | = {n} calls, {again} with the same value again"); }
    }
}
unsafe fn make(class: &str, wrap: &str) -> (D, [*mut Node; 4]) {
    let mut d = D::new(); let root = d.doc.root; let page = d.div(root, ""); let w = d.div(page, wrap); let b = d.div(w, class); let l = d.div(page, "l"); d.doc.commit(240., 200.);
    for (n, name) in [(page, "page"), (w, "WRAPPER"), (b, "BOX"), (l, "later")] { d.names.insert((*n).view as usize, name); }
    d.tell(""); (d, [page, w, b, l])
}
#[test]
fn rv_list() { unsafe {
    for (kind, class) in [("plain", "b"), ("translucent", "b o5"), ("relative", "b rel")] { for place in ["", "off"] {
        let at = if place.is_empty() { "wrapper at 0,0" } else { "wrapper at 7,0" };
        let (mut d, [_, w, ..]) = make(class, place);
        for (v, unit, what) in [(0.5, UNIT_POINT, "on"), (0., UNIT_UNSET, "off")] { d.doc.set_style(w, StyleKey::Opacity, v, unit); d.doc.commit(240., 200.); d.tell(&format!("{kind} box, {at}: inline opacity of the wrapper {what}")); }
        for (c, what) in [("tr", "on"), ("", "off")] { d.class(w, &format!("{place} {c}")); d.tell(&format!("{kind} box, {at}: transform class of the wrapper {what}")); }
        for (c, what) in [("hid", "on"), ("", "off")] { d.class(w, &format!("{place} {c}")); d.tell(&format!("{kind} box, {at}: clip of the wrapper {what}")); }
        for (c, what) in [("none", "hidden"), ("", "shown")] { d.class(w, &format!("{place} {c}")); d.tell(&format!("{kind} box, {at}: wrapper {what}")); }
        if kind == "relative" { continue; }
        let (mut d, [_, _, b, _]) = make("b t", place);
        for (c, from, what) in [("b t o5", 0., "down"), ("b t", 1000., "up")] { d.class(b, c); for t in 0..8 { d.doc.tick_motion_and_flush(from + f64::from(t) * 25.); } d.tell(&format!("box with a transition, {at}: fade {what}")); }
    } }
    for (kind, class) in [("plain", "b"), ("translucent", "b o5"), ("relative", "b rel")] {
        let (mut d, [page, w, ..]) = make(class, ""); d.doc.insert_node(page, w, null_mut()); d.doc.commit(240., 200.); d.tell(&format!("{kind} box: wrapper moved to the end"));
        for k in 1..=3 { d.doc.set_opacity_direct(w, 1. - k as f32 / 10.); d.doc.commit(240., 200.); d.tell(&format!("{kind} box: direct fade of the wrapper, tick {k}")); }
        d.doc.set_opacity_direct(w, 1.); d.doc.commit(240., 200.); d.tell(&format!("{kind} box: direct fade of the wrapper, end")); d.class(w, "calm"); d.tell(&format!("{kind} box: next ordinary commit"));
        let mut d = D::new(); let id = d.doc.register_custom_view("Panes"); let root = d.doc.root; let c = d.doc.create_custom_node(id); d.doc.insert_node(root, c, null_mut());
        let (p0, p1) = (d.div(c, ""), d.div(c, "")); let b = d.div(p0, class); d.doc.commit(240., 200.);
        for (n, name) in [(c, "NATIVE"), (p0, "pane0"), (p1, "pane1"), (b, "BOX")] { d.names.insert((*n).view as usize, name); } d.tell(&format!("{kind} box in the first pane of a native view: mount"));
    }
} }
