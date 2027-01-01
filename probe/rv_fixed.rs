//! Fixed cases: host calls by kind, shapes of the host tree and the ends of touches. Prints `FIX name | value` at both commits.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::doc::TouchFacts;
use bake_core::events::{hit_test, paint_children};
use bake_core::node::Node;
use bake_core::style::Transform2D;
use bake_core::style_keys::{HANDLER_PRESS, StyleKey, UNIT_POINT, UNIT_UNSET};
use bake_core::tags::Tag;
use bake_host::MockViewId;
use std::collections::BTreeMap;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

const CSS: &str = "body { margin: 0 } .b { width: 100px; height: 60px; flex-shrink: 0; background: blue } .l { width: 100px; height: 60px; flex-shrink: 0; margin-top: -50px; background: red }
 .o5 { opacity: .5 } .hid { overflow: hidden } .tr { transform: translateX(3px) } .press:active { opacity: .5 } .hov:hover { opacity: .5 } .bg:hover { background: green } .bg:active { background: green }
 .t { transition: opacity 100ms linear } .none { display: none } .sp { height: 10px; flex-shrink: 0 } .rel { position: relative } .grow { transition: height 100ms linear; height: 70px } .big { height: 170px }
 .dark-hov { } @media (prefers-color-scheme: dark) { .dark-hov:hover { opacity: .5 } } @media (min-width: 300px) { .wide-hov:hover { opacity: .5 } }";

struct D { doc: Box<MockDoc>, w: f32 }
impl D {
    fn new(extra: &str) -> D { let mut doc = mock_doc(); unsafe { doc.load_stylesheet(&format!("{CSS}{extra}")); } D { doc, w: 240. } }
    unsafe fn add(&mut self, tag: Tag, p: *mut Node, c: &str) -> *mut Node {
        let n = self.doc.create_node(tag); if !c.is_empty() { self.doc.set_class_list(n, c); } self.doc.insert_node(p, n, null_mut()); n
    }
    unsafe fn div(&mut self, p: *mut Node, c: &str) -> *mut Node { self.add(Tag::View, p, c) }
    unsafe fn commit(&mut self) { self.doc.commit(self.w, 200.); }
    unsafe fn class(&mut self, n: *mut Node, c: &str) { self.doc.set_class_list(n, c); self.commit(); }
    fn clear(&mut self) { self.doc.host.calls.clear(); }
    /// The calls since the last one, by kind.
    fn said(&mut self) -> String {
        let mut m: BTreeMap<String, u32> = BTreeMap::new();
        let calls = std::mem::take(&mut self.doc.host.calls);
        for c in &calls { let s = format!("{c:?}"); *m.entry(s[..s.find(|c: char| !c.is_alphanumeric()).unwrap_or(s.len())].into()).or_default() += 1; }
        format!("{} {m:?}", calls.len())
    }
    unsafe fn holder(&self, n: *mut Node) -> usize { let id = MockViewId((*n).view as usize); self.doc.host.views.iter().find(|(_, v)| !v.released && v.children.contains(&id)).map_or(0, |(k, _)| k.0) }
    unsafe fn inside(&self, n: *mut Node, p: *mut Node) -> &'static str { let h = self.holder(n); if h == 0 { "nowhere" } else if h == (*p).view as usize { "in its parent" } else { "lifted" } }
}
fn say(name: &str, v: impl std::fmt::Display) { println!("FIX {name} | {v}"); }

#[test]
fn rv_calls() { unsafe {
    // 20 boxes that move.
    for (name, class) in [("20 translucent boxes move", "b o5"), ("20 plain boxes move", "b"), ("20 relative boxes move", "b rel")] {
        let mut d = D::new(""); let root = d.doc.root; let sp = d.div(root, "sp");
        for _ in 0..20 { let w = d.div(root, ""); d.div(w, class); }
        d.commit(); say(&format!("mount, {name}"), d.said());
        d.doc.set_style(sp, StyleKey::Height, 20., UNIT_POINT); d.commit(); say(name, d.said());
    }
    // One box in one and two wrappers, and a later sibling.
    for depth in [1, 2] { for (name, class) in [("plain", "b"), ("translucent", "b o5"), ("pressed", "b press"), ("hovered", "b hov"), ("fading", "b t")] {
        let mut d = D::new(""); let root = d.doc.root; let page = d.div(root, ""); let mut w = page; for _ in 0..depth { w = d.div(w, ""); }
        let b = d.div(w, class); let _l = d.div(page, "l"); d.commit(); d.clear();
        let mut note = |d: &mut D, what: &str| say(&format!("{name} in {depth}: {what}"), d.said());
        d.class(b, &format!("{class} calm")); note(&mut d, "a class without rules");
        if class == "b" { d.class(b, "b o5"); d.class(b, "b"); note(&mut d, "style at rest translucent and back"); }
        if class == "b t" { d.class(b, "b t o5"); for t in 0..8 { d.doc.tick_motion_and_flush(t as f64 * 25.); } note(&mut d, "fade down"); d.class(b, "b t"); for t in 0..8 { d.doc.tick_motion_and_flush(1000. + t as f64 * 25.); } note(&mut d, "fade up"); }
        for (what, which) in [("press on and off", 0), ("hover on and off", 1), ("focus on and off", 2)] {
            for target in [b, null_mut()] { match which { 0 => d.doc.input.set_active(target), 1 => d.doc.input.set_hover(target), _ => { d.doc.input.set_focus(target, true); } } d.commit(); }
            note(&mut d, what);
        }
        for o in [0.9, 1.] { d.doc.set_opacity_direct(b, o); d.commit(); note(&mut d, &format!("direct opacity {o}")); }
        for x in [1., 2.] { d.doc.set_transform_direct(b, Transform2D { tx: x, ..Transform2D::IDENTITY }); d.commit(); note(&mut d, &format!("direct transform {x}")); }
    } }
    // The wrapper changes.
    for (name, class) in [("plain", "b"), ("translucent", "b o5"), ("relative", "b rel")] {
        let make = |extra: &str, wrap: &str| { let mut d = D::new(extra); let root = d.doc.root; let page = d.div(root, ""); let w = d.div(page, wrap); let b = d.div(w, class); let l = d.div(page, "l"); d.commit(); d.clear(); (d, page, w, b, l) };
        let (mut d, _, w, ..) = make("", "");
        for v in [0.5, 1.] { if v < 1. { d.doc.set_style(w, StyleKey::Opacity, v, UNIT_POINT); } else { d.doc.set_style(w, StyleKey::Opacity, 0., UNIT_UNSET); } d.commit(); }
        say(&format!("wrapper of {name}: inline opacity on and off (a pressed style function)"), d.said());
        for c in ["tr", "", "tr", ""] { d.class(w, c); } say(&format!("wrapper of {name}: transform class twice on and off"), d.said());
        for c in ["hid", ""] { d.class(w, c); } say(&format!("wrapper of {name}: clip on and off"), d.said());
        for c in ["none", ""] { d.class(w, c); } say(&format!("wrapper of {name}: hidden and shown"), d.said());
        let (mut d, _, w, ..) = make("", "bg");
        for n in [w, null_mut()] { d.doc.input.set_hover(n); d.commit(); d.doc.input.set_active(n); d.commit(); } say(&format!("wrapper of {name}: other hovered and pressed look"), d.said());
        let (mut d, page, w, ..) = make("", "");
        d.doc.insert_node(page, w, null_mut()); d.commit(); say(&format!("wrapper of {name}: moved to the end"), d.said());
        d.doc.remove_node(page, w); d.commit(); say(&format!("wrapper of {name}: removed"), d.said());
        let (mut d, _, w, ..) = make("", "");
        for k in 1..=60 { d.doc.set_opacity_direct(w, 1. - k as f32 / 100.); d.commit(); } say(&format!("wrapper of {name}: 60 direct fade ticks"), d.said());
        d.doc.set_opacity_direct(w, 1.); d.commit(); d.class(w, "calm"); say(&format!("wrapper of {name}: end of the fade and the next commit"), d.said());
        for k in 1..=60 { d.doc.set_transform_direct(w, Transform2D { tx: k as f32, ..Transform2D::IDENTITY }); d.commit(); } say(&format!("wrapper of {name}: 60 direct transform ticks"), d.said());
        let (mut d, _, w, ..) = make("", "t"); d.class(w, "t o5"); d.doc.tick_motion_and_flush(0.); d.clear(); let mut fast = 0; for k in 1..5 { fast += i32::from(d.doc.tick_motion_and_flush(k as f64 * 20.)); } say(&format!("wrapper of {name}: 4 ticks of a css fade, {fast} without a commit"), d.said());
        let (mut d, page, ..) = make("", ""); let first = (&(*page).children)[0]; let sp = d.doc.create_node(Tag::View); d.doc.set_class_list(sp, "grow"); d.doc.insert_node(page, sp, first); d.commit(); d.clear();
        d.class(sp, "grow big"); for k in 0..6 { d.doc.tick_motion_and_flush(k as f64 * 20.); } say(&format!("wrapper of {name}: pushed down by a height transition, 6 ticks"), d.said());
    }
} }

#[test]
fn rv_shapes() { unsafe {
    for (name, class) in [("plain", "b"), ("translucent", "b o5"), ("relative", "b rel")] {
        // A native view that shows its children by their number.
        let mut d = D::new(""); let id = d.doc.register_custom_view("Panes"); let root = d.doc.root; let c = d.doc.create_custom_node(id); d.doc.insert_node(root, c, null_mut());
        let (p0, p1) = (d.div(c, ""), d.div(c, "")); let b = d.div(p0, class); let b1 = d.div(p1, "b"); d.commit();
        let kids = d.doc.host.views[&MockViewId((*c).view as usize)].children.len();
        say(&format!("custom view with 2 panes, {name} box in the first"), format!("{kids} children, box {}, box of pane 2 {}", d.inside(b, p0), d.inside(b1, p1)));
        d.class(p0, "calm"); d.class(b, "b"); d.class(b, class); d.clear();
        // A list row, a dialog, a scroll view, a button.
        for (what, tag) in [("scroll view", Tag::ScrollView), ("dialog", Tag::Modal), ("list", Tag::List)] {
            let mut d = D::new(""); let root = d.doc.root; let s = d.add(tag, root, "b"); if tag == Tag::Modal { d.doc.set_attr(s, "open", Some("")); }
            if tag == Tag::List { d.doc.set_style(s, StyleKey::ListItemCount, 1., UNIT_POINT); }
            let w = d.div(s, ""); if tag == Tag::List { d.doc.set_list_slot_layout(w, Some(0), 0., 0.); } let w2 = d.div(w, ""); let b = d.div(w2, class); d.commit();
            say(&format!("{name} box in 2 wrappers in a {what}"), format!("{}; in the {what} itself {}, in the outer wrapper {}", d.inside(b, w2), d.holder(b) == (*s).view as usize, d.holder(b) == (*w).view as usize));
        }
        let mut d = D::new(""); let root = d.doc.root; let w = d.div(root, ""); d.doc.set_attr(w, "role", Some("button")); let w2 = d.div(w, ""); let b = d.div(w2, class); d.commit();
        say(&format!("{name} box in a wrapper in a button"), format!("{}; in the button {}", d.inside(b, w2), d.holder(b) == (*w).view as usize));
        // Text: an inline box and an inline block of a paragraph.
        for display in ["inline", "inline-block"] {
            let mut d = D::new(&format!(".i {{ display: {display}; width: 20px; height: 10px }} .p {{ width: 200px }}")); let root = d.doc.root; let w = d.div(root, ""); let p = d.add(Tag::Text, w, "p");
            let t = d.add(Tag::Text, p, ""); d.doc.set_text(t, "abc"); let i = d.add(Tag::Text, p, &class.replace('b', "i")); d.doc.set_text(i, "de"); d.commit();
            say(&format!("{name} {display} in a text"), format!("views {}, held by the text {}, nowhere {}, hit {}", d.doc.host.views.len(), d.holder(i) == (*p).view as usize, d.holder(i) == 0, hit_test(d.doc.root, &d.doc.overlays, 24., 8.) == i));
            d.clear(); for c in ["i o5", "i"] { d.class(i, c); } say(&format!("{name} {display} in a text: on and off"), d.said());
        }
        // Shapes of an svg.
        let mut d = D::new(""); let root = d.doc.root; let w = d.div(root, ""); let svg = d.add(Tag::Svg, w, "b"); let g = d.div(svg, ""); d.doc.set_attr(g, "data-bake-svg", Some("g")); let r = d.div(g, class); d.doc.set_attr(r, "data-bake-svg", Some("rect")); d.commit();
        say(&format!("{name} shape in a group of an svg"), format!("views {}, shape {}, root holds {}", d.doc.host.views.len(), d.inside(r, g), paint_children(root, &d.doc.overlays).len()));
    }
} }

const MOUSE: TouchFacts = TouchFacts { mouse: true, stopped_scroll: false, host_can_scroll: false };

#[test]
fn rv_touch() { unsafe {
    type Act = unsafe fn(&mut D, [*mut Node; 4]) -> bool;
    unsafe fn lift(d: &mut D, _: [*mut Node; 4]) -> bool { d.doc.touch_lift(10., 10., 2000).commit }
    unsafe fn cancel(d: &mut D, _: [*mut Node; 4]) -> bool { d.doc.touch_cancel().commit }
    unsafe fn host_cancel(d: &mut D, _: [*mut Node; 4]) -> bool { d.doc.set_host_touch_active(0., 0., 0) }
    unsafe fn again(d: &mut D, _: [*mut Node; 4]) -> bool { d.doc.touch_down(200., 190., 1, 1500, MOUSE).commit }
    unsafe fn hide(d: &mut D, n: [*mut Node; 4]) -> bool { d.class(n[1], "none"); let c = d.doc.touch_lift(10., 10., 2000).commit; if c { d.commit(); } d.class(n[1], ""); false }
    unsafe fn reinsert(d: &mut D, n: [*mut Node; 4]) -> bool { let p = n[0]; d.doc.insert_node(p, n[1], null_mut()); d.commit(); d.doc.touch_lift(10., 10., 2000).commit }
    unsafe fn listen_gone(d: &mut D, n: [*mut Node; 4]) -> bool { d.doc.set_handlers(n[2], 0); d.commit(); d.doc.touch_lift(10., 10., 2000).commit }
    unsafe fn clip(d: &mut D, n: [*mut Node; 4]) -> bool { d.class(n[1], "hid"); let c = d.doc.touch_lift(10., 10., 2000).commit; if c { d.commit(); } d.class(n[1], ""); false }
    let acts: [(&str, Act); 8] = [("lift", lift), ("cancel", cancel), ("host cancel", host_cancel), ("a second touch elsewhere", again), ("wrapper hidden and shown", hide), ("wrapper moved", reinsert), ("handler gone", listen_gone), ("wrapper clips for a while", clip)];
    // `deep`: the finger is on a child of the box. `from`, `to`: the box at rest before and during the touch.
    for deep in [false, true] { for (from, to) in [("b", "b o5"), ("b o5", "b"), ("b press", "b press o5"), ("b hov", "b hov o5")] { for (name, act) in acts {
        let mut d = D::new(""); let root = d.doc.root; let page = d.div(root, ""); let w = d.div(page, ""); let b = d.div(w, from); let k = if deep { d.div(b, "sp") } else { b }; let l = d.div(page, "l");
        d.doc.set_handlers(b, HANDLER_PRESS); d.commit();
        let c = d.doc.touch_down(5., 5., 1, 1000, MOUSE).commit; if c { d.commit(); }
        d.clear(); d.class(b, to); let during = d.inside(b, w); let n = d.said();
        let asked = act(&mut d, [page, w, b, l]); if asked { d.commit(); }
        let want = if to.contains("o5") { "lifted" } else { "in its parent" }; let got = d.inside(b, w);
        say(&format!("touch{} {from} -> {to}, {name}", if deep { " on a child" } else { "" }), format!("during: {during} ({}), after: {got}{}", n.split(' ').next().unwrap(), if got == want { "" } else { " STALE" })); let _ = k;
    } } }
    // Removed under the touch, then a new one in its place.
    let mut d = D::new(""); let root = d.doc.root; let page = d.div(root, ""); let w = d.div(page, ""); let b = d.div(w, "b"); d.doc.set_handlers(b, HANDLER_PRESS); d.commit(); d.doc.touch_down(5., 5., 1, 1000, MOUSE); d.class(b, "b o5"); d.doc.remove_node(w, b); d.commit(); let b2 = d.div(w, "b o5"); d.commit();
    let c = d.doc.touch_lift(5., 5., 1100).commit; say("touch: box removed, a new one comes", format!("{} commit {c}", d.inside(b2, w)));
    // A row that gets other data under the finger.
    let mut d = D::new(""); let root = d.doc.root; let list = d.add(Tag::List, root, "b"); d.doc.set_style(list, StyleKey::ListItemCount, 9., UNIT_POINT); let slot = d.div(list, ""); let w = d.div(slot, ""); let b = d.div(w, "b"); d.doc.set_handlers(b, HANDLER_PRESS); d.commit();
    d.doc.set_list_slot_layout(slot, Some(0), 0., 0.); d.commit(); d.doc.touch_down(5., 5., 1, 1000, MOUSE); d.class(b, "b o5"); let during = d.inside(b, w); d.doc.set_list_slot_row(slot, Some(5)); d.commit();
    say("touch: the row is reused", format!("during {during}, after {}", d.inside(b, w))); let c = d.doc.touch_lift(5., 5., 1100).commit; if c { d.commit(); } say("touch: the row is reused, then lift", d.inside(b, w));
} }

#[test]
fn rv_stale() { unsafe {
    // A wrapper that gets, or loses, a state rule: with the sheet, the theme, the width of the page.
    let see = |d: &mut D, w: *mut Node, b: *mut Node, name: &str, want: &str| { let got = d.inside(b, w); say(&format!("stale: {name}"), format!("{got}{}", if got == want { "" } else { " NOT AS EXPECTED" })); };
    let make = |wrap: &str| { let mut d = D::new(""); let root = d.doc.root; let g = d.div(root, "g"); let w = d.div(g, wrap); let b = d.div(w, "b o5"); d.commit(); (d, g, w, b) };
    let (mut d, _, w, b) = make("w"); see(&mut d, w, b, "start", "lifted");
    d.doc.set_stylesheet("x", ".w:hover { opacity: .5 }"); d.commit(); see(&mut d, w, b, "a sheet with a state rule comes", "in its parent");
    d.doc.set_stylesheet("x", ".w:hover { color: red }"); d.commit(); see(&mut d, w, b, "the rule no longer makes a layer", "lifted");
    d.doc.set_stylesheet("x", ".g:hover .w { opacity: .5 }"); d.commit(); see(&mut d, w, b, "group", "in its parent");
    d.doc.set_stylesheet("x", ""); d.commit(); see(&mut d, w, b, "the sheet goes", "lifted");
    let (mut d, _, w, b) = make("dark-hov"); see(&mut d, w, b, "light", "lifted"); d.doc.set_environment(true, 1., false, "en"); d.commit(); see(&mut d, w, b, "dark", "in its parent"); d.doc.set_environment(false, 1., false, "en"); d.commit(); see(&mut d, w, b, "light again", "lifted");
    let (mut d, _, w, b) = make("wide-hov"); see(&mut d, w, b, "narrow", "lifted"); d.w = 320.; d.commit(); see(&mut d, w, b, "wide", "in its parent"); d.w = 240.; d.commit(); see(&mut d, w, b, "narrow again", "lifted");
    // The look of a hovered box is known, then the sheet changes what it is at rest.
    let (mut d, _, w, b) = make(""); d.class(b, "b hov"); for n in [b, null_mut(), b] { d.doc.input.set_hover(n); d.commit(); } see(&mut d, w, b, "hovered", "in its parent");
    d.doc.set_stylesheet("x", ".b { opacity: .9 }"); d.commit(); see(&mut d, w, b, "hovered, translucent at rest by a new sheet", "lifted"); d.doc.set_stylesheet("x", ""); d.commit(); d.doc.input.set_hover(null_mut()); d.commit(); see(&mut d, w, b, "and back", "in its parent");
    // Variables of a hovered ancestor, in both orders.
    for css in [".g:hover { --o: .5 } .v { opacity: var(--o, 1) }", ".g { --o: .5 } .g:hover { --o: 1 } .v { opacity: var(--o) }", ".g:not(:hover) { --o: .5 } .v { opacity: var(--o, 1) }"] {
        let (mut d, g, w, b) = make(""); d.class(b, "b v"); d.doc.set_stylesheet("x", css); d.commit(); let rest = d.inside(b, w); for n in [g, null_mut(), b, null_mut(), g] { d.doc.input.set_hover(n); d.commit(); let now = d.inside(b, w); if now != rest { say(&format!("stale: {css}"), format!("MOVED {rest} -> {now}")); } } say(&format!("stale: {css}"), rest);
        let mut f = D::new(""); let root = f.doc.root; let g = f.div(root, "g"); let w = f.div(g, ""); let b = f.div(w, "b v"); f.doc.set_stylesheet("x", css); f.doc.input.set_hover(g); f.commit(); say(&format!("stale: {css}, built hovered"), f.inside(b, w));
    }
} }
