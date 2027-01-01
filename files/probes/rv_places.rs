#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::Node;
use bake_core::style_keys::{HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT};
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

// What is inside a box whose start moves without a layout: the place in the page, the place in the parent, and who is told.
struct Page { doc: Box<MockDoc>, up: *mut Node, scrollers: Vec<*mut Node>, all: Vec<(&'static str, *mut Node)> }

unsafe fn page(tag: Tag, dir: &str, flow: &str, position: &str, rules: &str) -> Page {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("body {{ margin: 0 }} .up {{ position: relative; margin-left: 17.3px; align-items: flex-start }} .above {{ width: 10px; height: 10.4px; flex-shrink: 0 }}
        .s {{ width: 200.3px; height: 150px; flex-shrink: 0; border: 2px solid; padding: 3px; direction: {dir}; flex-direction: {flow}; position: {position} }}
        .t {{ width: 120.5px; height: 90px; flex-shrink: 0; direction: {dir}; flex-direction: {flow}; position: {position} }} {rules}"));
    let root = doc.root;
    let mut all = vec![];
    let mut add = |doc: &mut MockDoc, name: &'static str, parent: *mut Node, tag: Tag, class: &str, style: &str| {
        let node = doc.create_node(tag);
        doc.set_class_list(node, class);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(parent, node, null_mut());
        all.push((name, node));
        node
    };
    let d = &mut *doc;
    let up = add(d, "up", root, Tag::View, "up", "");
    add(d, "above", up, Tag::View, "above", "");
    let s = add(d, "outer scroller", up, tag, "s", "");
    let wide = add(d, "wide", s, Tag::View, "", "width: 400.6px; height: 90px; flex-shrink: 0");
    add(d, "flow child of wide", wide, Tag::View, "", "width: 20px; height: 9px; margin-left: 4.7px");
    add(d, "absolute left in wide", wide, Tag::View, "", "position: absolute; left: 12px; top: 8px; width: 20px; height: 20px");
    add(d, "absolute right in wide", wide, Tag::View, "", "position: absolute; right: 5px; bottom: 6px; width: 20px; height: 20px");
    add(d, "fixed in wide", wide, Tag::View, "", "position: fixed; left: 3px; top: 4px; width: 20px; height: 20px");
    let rel = add(d, "relative card", s, Tag::View, "", "position: relative; width: 250px; height: 40px; flex-shrink: 0");
    add(d, "absolute in card", rel, Tag::View, "", "position: absolute; right: 5.3px; top: 7px; width: 9px; height: 9px");
    add(d, "sticky", s, Tag::View, "", "position: sticky; top: 4px; left: 6px; width: 40px; height: 20px; flex-shrink: 0");
    add(d, "absolute in outer", s, Tag::View, "", "position: absolute; left: 30px; top: 210px; width: 25px; height: 25px");
    let t = add(d, "inner scroller", s, tag, "t", "");
    let kid = add(d, "content of inner", t, Tag::View, "", "width: 260.2px; height: 170px; flex-shrink: 0");
    add(d, "box in inner", kid, Tag::View, "", "width: 15px; height: 15px; margin-left: 2.2px");
    add(d, "absolute in inner", kid, Tag::View, "", "position: absolute; right: 1px; top: 2px; width: 15px; height: 15px");
    doc.commit(390., 844.);
    Page { doc, up, scrollers: vec![s, t], all }
}

type Box4 = (f32, f32, f32, f32);
unsafe fn read(p: &Page) -> Vec<(Box4, Box4, Box4, Box4)> {
    let b = |f: bake_core::style::Frame| ((f.x * 100.).round() / 100., (f.y * 100.).round() / 100., (f.w * 100.).round() / 100., (f.h * 100.).round() / 100.);
    p.all.iter().map(|&(_, n)| { let o = p.doc.offset_box(n); (b(p.doc.node_rect(n)), b(p.doc.node_layout_frame(n)), b(o.offset), b(o.client)) }).collect()
}
unsafe fn scroll(p: &mut Page, at: &[(f32, f32)]) {
    for (&n, a) in p.scrollers.clone().iter().zip(at) { p.doc.scroll_to(n, a.0, a.1, false); }
    p.doc.commit(390., 844.);
}

#[test]
fn rv_places() {
    let (mut rows, mut values, mut moved_rects, mut told) = (0, 0, 0, 0);
    let mut wrong_offset = vec![];
    let (mut wrong_fresh, mut wrong_frame, mut wrong_after, mut silent, mut needless) = (vec![], vec![], vec![], vec![], 0);
    unsafe {
        for tag in [Tag::View, Tag::ScrollView] { for dir in ["ltr", "rtl"] { for flow in ["column", "column-reverse", "row", "row-reverse"] { for position in ["static", "relative"] {
            for (from, to) in [("hidden auto", "clip auto"), ("clip auto", "hidden auto"), ("auto hidden", "auto clip"), ("auto clip", "auto hidden")] {
                for which in ["outer", "inner", "both", "both and a layout"] { for scrolled in [false, true] {
                    let (s0, t0) = match which { "outer" => (".up:active .s", ""), "inner" => ("", ".up:active .t"), _ => (".up:active .s", ".up:active .t") };
                    let rule = |sel: &str, v: &str| if sel.is_empty() { String::new() } else { format!("{sel} {{ overflow: {v} }} ") };
                    let more = if which == "both and a layout" { ".up:active .above { height: 40px; width: 33px }" } else { "" };
                    let (live_css, fixed_css) = (
                        format!(".up {{ --os: {from}; --ot: {from} }} .s {{ overflow: var(--os) }} .t {{ overflow: var(--ot) }} .up:active {{ {}{} }} {more}", if s0.is_empty() { String::new() } else { format!("--os: {to};") }, if t0.is_empty() { String::new() } else { format!("--ot: {to};") }),
                        format!(".s, .t {{ overflow: {from} }} {}{}{}", rule(&s0.replace(":active", ""), to), rule(&t0.replace(":active", ""), to), more.replace(":active", "")));
                    let mut p = page(tag, dir, flow, position, &live_css);
                    let (sx, sy) = (if (dir == "rtl") != (flow == "row-reverse") { -1. } else { 1. }, if flow == "column-reverse" { -1. } else { 1. });
                    if scrolled { scroll(&mut p, &[(31. * sx, 17. * sy), (22. * sx, 13. * sy)]); }
                    let name = format!("{tag:?} {dir} {flow} {position} {from} -> {to} {which} scrolled {scrolled}");
                    let (before, l) = (read(&p), p.doc.layout_runs);
                    p.doc.input.set_active(p.up);
                    p.doc.commit(390., 844.);
                    let ran = p.doc.layout_runs != l;
                    if ran != (which == "both and a layout") { wrong_after.push(format!("{name}: layout ran {ran}")); }
                    let after = read(&p);
                    let at: Vec<_> = p.scrollers.iter().map(|&n| p.doc.scroll_offset(n)).collect();
                    let mut new = page(tag, dir, flow, position, &fixed_css);
                    if at.iter().any(|&a| a != (0., 0.)) { scroll(&mut new, &at); }
                    let same_at = new.scrollers.iter().zip(&at).all(|(&n, &a)| new.doc.scroll_offset(n) == a);
                    let fresh = read(&new);
                    rows += 1;
                    for (i, (b, a)) in before.iter().zip(&after).enumerate() {
                        values += 1;
                        if same_at && a.0 != fresh[i].0 { wrong_fresh.push(format!("{name}: {} rect {:?} new {:?}", p.all[i].0, a.0, fresh[i].0)); }
                        if a.1 != fresh[i].1 { wrong_frame.push(format!("{name}: {} frame {:?} new {:?}, before {:?}", p.all[i].0, a.1, fresh[i].1, b.1)); }
                        if same_at && (a.2, a.3) != (fresh[i].2, fresh[i].3) { wrong_offset.push(format!("{name}: {} offset and client {:?} new {:?}, before {:?}", p.all[i].0, (a.2, a.3), (fresh[i].2, fresh[i].3), (b.2, b.3))); }
                        moved_rects += usize::from(a.0 != b.0);
                    }
                    if !same_at { wrong_fresh.push(format!("{name}: offsets {at:?} cannot be set in a new page")); }
                    // The same after a layout.
                    let root = p.doc.root;
                    let extra = p.doc.create_node(Tag::View);
                    p.doc.set_attr(extra, "style", Some("height: 1px"));
                    p.doc.insert_node(root, extra, null_mut());
                    p.doc.commit(390., 844.);
                    let later = read(&p);
                    for (i, a) in after.iter().enumerate() { if *a != later[i] { wrong_after.push(format!("{name}: {} {a:?} then {:?}", p.all[i].0, later[i])); } }
                    // One listener at a time: is it told when what it reads is another value?
                    if scrolled { continue; }
                    let mut q = page(tag, dir, flow, position, &live_css);
                    for (k, kind) in [HANDLER_LAYOUT, HANDLER_PARENT_LAYOUT].into_iter().enumerate() { for i in 0..before.len() {
                        q.doc.set_handlers(q.all[i].1, kind);
                        q.doc.commit(390., 844.);
                        for on in [true, false] {
                            let was = read(&q)[i];
                            q.doc.take_layout_report();
                            q.doc.input.set_active(if on { q.up } else { null_mut() });
                            q.doc.commit(390., 844.);
                            let (report, now) = (q.doc.take_layout_report(), read(&q)[i]);
                            told += usize::from(report);
                            let changed = if k == 0 { was.0 != now.0 } else { was.1 != now.1 };
                            if changed && !report { silent.push(format!("{name}, on {on}: {} {}: {was:?} -> {now:?}", q.all[i].0, ["layout", "parentlayout"][k])); }
                            needless += usize::from(report && !changed);
                        }
                        q.doc.set_handlers(q.all[i].1, 0);
                    } }
                } }
            }
        } } } }
    }
    println!("PLACES rows {rows}, boxes read {values}, rects that moved {moved_rects}, listeners told {told}, told without another value {needless}");
    for (name, list) in [("rect not as in a new page", &wrong_fresh), ("frame in the parent not as in a new page", &wrong_frame), ("offsetLeft and client not as in a new page", &wrong_offset), ("another value after a layout", &wrong_after), ("listener not told", &silent)] {
        println!("PLACES {name}: {}", list.len());
        for line in list.iter().take(25) { println!("PLACES    {line}"); }
    }
}
