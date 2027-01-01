#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::{Node, RV_VISITS};
use bake_core::tags::Tag;
use bake_host::{HostCall, MockViewId};
use std::{collections::BTreeMap, ptr::null_mut, sync::atomic::Ordering::Relaxed};
use support::{MockDoc, mock_doc};

const CHILDREN: usize = 100;
struct Page { doc: Box<MockDoc>, node: *mut Node, kids: Vec<*mut Node> }

unsafe fn page(tag: Tag, dir: &str, flow: &str, from: &str, to: &str, at: (f32, f32)) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} .b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; flex-direction: {flow} }} .a {{ overflow: auto }} .p {{ overflow: {from} }} .p:active {{ overflow: {to} }}"));
    let node = doc.create_node(tag);
    let root = doc.root;
    doc.set_class_list(node, "b a");
    doc.insert_node(root, node, null_mut());
    let mut kids = vec![];
    for _ in 0..CHILDREN {
        let kid = doc.create_node(Tag::View);
        doc.set_attr(kid, "style", Some("width: 300px; height: 20px; flex-shrink: 0"));
        doc.insert_node(node, kid, null_mut());
        kids.push(kid);
    }
    doc.commit(390., 844.);
    if at != (0., 0.) { doc.scroll_to(node, at.0, at.1, false); doc.commit(390., 844.); }
    doc.set_class_list(node, "b p");
    doc.commit(390., 844.);
    Page { doc, node, kids }
}

// What the host has: the frames of the children, the last range, the last place it was sent to.
unsafe fn host(p: &Page) -> (Vec<Option<(f32, f32, f32, f32)>>, (f32, f32), (f32, f32)) {
    let id = |n: *mut Node| MockViewId((*n).view as usize);
    let v = &p.doc.host.views;
    (p.kids.iter().map(|&k| v.get(&id(k)).and_then(|s| s.frame).map(|f| (f.x, f.y, f.w, f.h))).collect(),
        p.doc.host.scroll_ranges.iter().rev().find(|r| r.view == id(p.node)).map_or((-1., -1.), |r| (r.x, r.y)),
        v.get(&id(p.node)).and_then(|s| s.scroll_to).map_or((0., 0.), |s| (s.0, s.1)))
}

#[test]
fn rv_calls() {
    let (mut rows, mut same, mut extra) = (0, 0, 0);
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] { for (dir, flow) in [("ltr", "column"), ("rtl", "column"), ("ltr", "column-reverse")] {
            for (from, to) in [("auto auto", "auto clip"), ("auto auto", "clip auto"), ("hidden auto", "clip auto"), ("auto hidden", "auto clip"), ("auto auto", "clip clip"), ("auto auto", "visible clip"), ("hidden hidden", "hidden clip"), ("auto clip", "clip clip"), ("auto auto", "auto auto; opacity: 0.5")] {
                for scrolled in [false, true] {
                    let s = if dir == "rtl" { -1. } else { 1. };
                    let t = if flow == "column" { 1. } else { -1. };
                    let at = if scrolled { (60. * s, 70. * t) } else { (0., 0.) };
                    let mut p = page(tag, dir, flow, from, to, at);
                    p.doc.take_layout_report();
                    for (way, css) in [("on", to), ("back", from)] {
                        let mut state = p.doc.host.views.clone();
                        let (read0, lay, vis) = (p.doc.scroll_offset(p.node), p.doc.layout_runs, RV_VISITS.load(Relaxed));
                        let ranges0 = p.doc.host.scroll_ranges.len();
                        (p.doc.host.calls.clear(), p.doc.host.scroll_events.clear());
                        p.doc.input.set_active(if way == "on" { p.node } else { null_mut() });
                        p.doc.commit(390., 844.);
                        let report = p.doc.take_layout_report();
                        let (mut moved, mut idle, mut sends, mut other) = (0, 0, vec![], BTreeMap::<String, u32>::new());
                        for call in &p.doc.host.calls {
                            match call {
                                HostCall::SetFrame { view, frame } => { let known = state.get_mut(view); if known.as_ref().is_some_and(|old| old.frame == Some(*frame)) { idle += 1 } else { moved += 1 } if let Some(old) = known { old.frame = Some(*frame); } }
                                HostCall::SetScrollTo { x, y, .. } => sends.push((*x, *y)),
                                other_call => *other.entry(format!("{other_call:?}").split([' ', '{', '(']).next().unwrap().to_owned()).or_default() += 1,
                            }
                        }
                        let ranges: Vec<_> = p.doc.host.scroll_ranges[ranges0..].iter().map(|r| (r.x, r.y)).collect();
                        let read = p.doc.scroll_offset(p.node);
                        let layouts = p.doc.layout_runs - lay;
                        let visits = RV_VISITS.load(Relaxed) - vis;
                        // The same style from the start, at the offset that the app reads now.
                        let fresh = page(tag, dir, flow, css, css, read);
                        let (h, f) = (host(&p), host(&fresh));
                        let bad = [(h.0 != f.0).then(|| format!("frames {:?} not {:?}", h.0[0], f.0[0])), (h.1 != f.1).then(|| format!("range {:?} not {:?}", h.1, f.1)), (h.2 != f.2).then(|| format!("place {:?} not {:?}", h.2, f.2))];
                        let bad: Vec<_> = bad.into_iter().flatten().collect();
                        rows += 1;
                        same += usize::from(bad.is_empty());
                        extra += idle;
                        println!("CALLS {tag:?} {dir} {flow} {from} -> {to} {way} scrolled {scrolled} | read {read0:?} to {read:?} | range {ranges:?} sent {sends:?} frames moved {moved} unchanged {idle} other {other:?} | events {} layout-event {report} layouts {layouts} visits {visits} | host as new: {}", p.doc.host.scroll_events.len(), if bad.is_empty() { "yes".into() } else { bad.join("; ") });
                    }
                }
            }
        } }
    }
    println!("CALLS-TOTAL {rows} rows, {same} as new, {extra} frames sent with an unchanged value");
}

// One `layout` event to JS without any listener, after a commit of the host (`:active`).
#[test]
fn rv_layout_event() {
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] { for dir in ["ltr", "rtl"] {
            for (name, base, active, kid, kid_active) in [
                ("overflow hidden auto -> clip auto", "overflow: hidden auto", "overflow: clip auto", "width: 300px", ""),
                ("overflow auto -> clip auto", "overflow: auto", "overflow: clip auto", "width: 300px", ""),
                ("overflow auto hidden -> auto clip", "overflow: auto hidden", "overflow: auto clip", "width: 300px", ""),
                ("overflow auto -> clip", "overflow: auto", "overflow: clip", "width: 300px", ""),
                ("overflow auto -> visible", "overflow: auto", "overflow: visible", "width: 300px", ""),
                ("colour", "overflow: auto", "background-color: red", "width: 300px", ""),
                ("LAYOUT own width 100 -> 120", "overflow: auto", "width: 120px", "width: 300px", ""),
                ("LAYOUT own width 100 -> 400 (range goes)", "overflow: auto", "width: 400px", "width: 300px", ""),
                ("LAYOUT own padding", "overflow: auto", "padding: 5px", "width: 300px", ""),
                ("LAYOUT child 300 -> 350", "overflow: auto", "", "width: 300px", "width: 350px"),
                ("LAYOUT child 50 -> 300 (range comes)", "overflow: auto", "", "width: 50px", "width: 300px"),
                ("LAYOUT plain box, no scroller", "", "width: 120px", "width: 50px", ""),
                ("LAYOUT direction turns", "overflow: auto", "direction: inherit", "width: 300px", ""),
            ] {
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".b {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir}; {base} }} .b:active {{ {active} }} .k {{ height: 250px; flex-shrink: 0; {kid} }} .b:active .k {{ {kid_active} }}"));
                let (b, k) = (doc.create_node(tag), doc.create_node(Tag::View));
                (doc.set_class_list(b, "b"), doc.set_class_list(k, "k"));
                let root = doc.root;
                (doc.insert_node(root, b, null_mut()), doc.insert_node(b, k, null_mut()));
                doc.commit(390., 844.);
                let first = doc.take_layout_report();
                let mut out = vec![];
                for on in [true, false] {
                    let (l, n) = (doc.layout_runs, doc.layout_changes());
                    doc.input.set_active(if on { b } else { null_mut() });
                    doc.commit(390., 844.);
                    out.push((doc.layout_changes() - n, doc.take_layout_report(), doc.layout_runs - l));
                }
                println!("LAYOUT-EVENT {tag:?} {dir} {name}: on {:?} back {:?} (notes, event, layouts), first {first}", out[0], out[1]);
            }
        } }
    }
}

// An element that is styled again only because of an ancestor has no dirty bit of its own.
#[test]
fn rv_through_ancestor() {
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] { for dir in ["ltr", "rtl"] { for (how, css, hidden, clip) in [
            ("custom property", ".q { overflow: var(--o) } .up { --o: HID } .up:active { --o: CLIP }", "auto hidden", "auto clip"),
            ("custom property x", ".q { overflow: var(--o) } .up { --o: HID } .up:active { --o: CLIP }", "hidden auto", "clip auto"),
            ("inherit", ".q { overflow: inherit } .up { overflow: HID } .up:active { overflow: CLIP }", "auto hidden", "auto clip"),
            ("inherit x", ".q { overflow: inherit } .up { overflow: HID } .up:active { overflow: CLIP }", "hidden auto", "clip auto"),
            ("inherit (old words)", ".q { overflow: inherit } .up { overflow: HID } .up:active { overflow: CLIP }", "auto hidden", "auto scroll"),
            ("selector", ".up .q { overflow: HID } .up:active .q { overflow: CLIP }", "auto hidden", "auto clip"),
        ] {
            let make = |from: &str, to: &str| {
                let mut doc = mock_doc();
                doc.load_stylesheet(&format!(".up {{ width: 200px; height: 200px; flex-shrink: 0 }} .q {{ width: 100px; height: 100px; flex-shrink: 0; direction: {dir} }} {}", css.replace("HID", from).replace("CLIP", to)));
                let (up, mid, q, k) = (doc.create_node(Tag::View), doc.create_node(Tag::View), doc.create_node(tag), doc.create_node(Tag::View));
                (doc.set_class_list(up, "up"), doc.set_class_list(q, "q"));
                if how.starts_with("inherit") { doc.set_attr(mid, "style", Some("overflow: inherit; width: 150px; height: 150px")); }
                doc.set_attr(k, "style", Some("width: 300px; height: 250px; flex-shrink: 0"));
                let root = doc.root;
                (doc.insert_node(root, up, null_mut()), doc.insert_node(up, mid, null_mut()), doc.insert_node(mid, q, null_mut()), doc.insert_node(q, k, null_mut()));
                doc.commit(390., 844.);
                Page { doc, node: q, kids: vec![k] }
            };
            let (mut p, want, back) = (make(hidden, clip), make(clip, clip), make(hidden, hidden));
            let up = (*(*p.node).parent).parent;
            p.doc.input.set_active(up);
            p.doc.commit(390., 844.);
            let (on, fresh_on, value) = (host(&p), host(&want), p.doc.computed_style_prop(p.node, "overflow"));
            p.doc.input.set_active(null_mut());
            p.doc.commit(390., 844.);
            let (off, fresh_off) = (host(&p), host(&back));
            println!("ANCESTOR {} {tag:?} {dir} {how} {hidden} -> {clip} ({value}): {on:?} new {fresh_on:?}; back {off:?} new {fresh_off:?}", if on == fresh_on && off == fresh_off { "ok" } else { "WRONG" });
        } } }
    }
}
