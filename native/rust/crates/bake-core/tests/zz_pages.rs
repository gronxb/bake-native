//! How far each page of PAGES scrolls, as the host reads it. SIDE comes from the workflow.
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
mod support;
use bake_core::{events::bounding_client_rect, node::Node, tags::{DISPLAY_CONTENTS, Tag}};
use std::ptr::null_mut;
use support::MockDoc;

/// The widest view in the view of the page, as iOS asks UIKit.
unsafe fn widest(children: &[*mut Node]) -> f32 {
    children.iter().fold(0., |right, &c| {
        if (*c).computed.display == DISPLAY_CONTENTS { return right.max(widest(&(*c).children)); }
        if (*c).computed.is_hidden() { return right; }
        let f = bounding_client_rect(c);
        right.max(f.x + f.w)
    })
}
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, style: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}
#[test]
fn pages() {
    for (i, line) in include_str!("pages.txt").lines().enumerate() {
        let f: Vec<&str> = line.split('|').collect();
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(f[0]);
            let root = doc.root;
            for kid in f[1].split(" / ") {
                let (outer, inner) = kid.split_once('>').map_or((kid, None), |(a, b)| (a, Some(b)));
                let node = add(&mut doc, root, outer);
                if let Some(inner) = inner { add(&mut doc, node, inner); }
            }
            doc.commit(280., 160.);
            let (w, h, finger) = size(&doc);
            let start = (*root).scroll_x;
            let rtl = f[0].contains("rtl");
            let free = !doc.root_scroll_locked();
            let past = |end: f32, window: f32| if free { (end - window).max(0.) } else { 0. };
            // A right-to-left page is right when it starts at its end.
            let way = (w - 280.).max(0.);
            let way = if rtl && (way - start).abs() > 1. || !rtl && start != 0. { -99. } else { way };
            println!("G|{i}|{}|{}|{}", if free && finger { way } else { 0. }, past(h, 160.), way);
        }
    }
}

/// The calls from Rust to the host, by kind and step, over all pages. The same input at each commit.
#[test]
fn calls() {
    let mut all = std::collections::BTreeMap::<(usize, String), usize>::new();
    let (mut more, mut pages) = ([0usize; 5], 0);
    for line in include_str!("pages.txt").lines() {
        let f: Vec<&str> = line.split('|').collect();
        unsafe {
            let mut doc = support::mock_doc();
            doc.load_stylesheet(f[0]);
            let root = doc.root;
            let mut first: *mut Node = null_mut();
            let mut all_nodes: Vec<*mut Node> = vec![];
            for kid in f[1].split(" / ") {
                let (outer, inner) = kid.split_once('>').map_or((kid, None), |(a, b)| (a, Some(b)));
                let node = add(&mut doc, root, outer);
                if first.is_null() { first = node; }
                all_nodes.push(node);
                if let Some(inner) = inner { let n = add(&mut doc, node, inner); all_nodes.push(n); }
            }
            let mut at = 0;
            let mut last = std::collections::BTreeMap::<String, String>::new();
            let mut sums: Vec<String> = vec![];
            for step in 0..5 {
                match step {
                    0 => { doc.commit(280., 160.); }
                    1 => { doc.commit(280., 160.); }
                    2 => { doc.scroll_to(root, 40., 40., false); }
                    3 => { doc.set_attr(first, "style", Some("width: 500px; height: 900px; flex-shrink: 0")); doc.commit(280., 160.); }
                    _ => { doc.set_attr(first, "style", Some("width: 20px; height: 20px; flex-shrink: 0")); doc.commit(280., 160.); }
                }
                if step != 1 {
                    let r: Vec<String> = all_nodes.iter().map(|&n| { let r = bounding_client_rect(n); format!("{} {} {} {}", r.x, r.y, r.w, r.h) }).collect();
                    println!("R|{pages}|{step}|{}", r.join(","));
                    let o: Vec<String> = all_nodes.iter().map(|&n| { let o = doc.offset_box(n).offset; format!("{} {} {} {}", o.x, o.y, o.w, o.h) }).collect();
                    println!("O|{pages}|{step}|{}", o.join(","));
                    let (w, h, _) = size(&doc);
                    let free = !doc.root_scroll_locked();
                    println!("E|{pages}|{step}|{}|{}", (w - 280.).max(0.), if free { (h - 160.).max(0.) } else { 0. });
                }
                let mut kinds = std::collections::BTreeMap::<String, usize>::new();
                for call in &doc.host.calls[at..] {
                    let name = format!("{call:?}");
                    let name = name.split(|c: char| !c.is_alphanumeric()).next().unwrap().to_owned();
                    *kinds.entry(name.clone()).or_default() += 1;
                    if name == "SetFrame" || name == "SetSticky" {
                        let text = format!("{call:?}");
                        let (view, rest) = text.split_once(',').unwrap();
                        let same = last.insert(view.to_owned(), rest.to_owned()).as_deref() == Some(rest);
                        *all.entry((step, format!("{name}{}", if same { "-same" } else { "-other" }))).or_default() += 1;
                        if same { println!("S|{pages}|{step}|{text}"); }
                    }
                    *all.entry((step, name)).or_default() += 1;
                }
                let metrics = doc.node_scroll_metrics(root);
                sums.push(format!("{kinds:?};{:?};{:?}", ((*root).scroll_x, (*root).scroll_y), metrics));
                more[step] += doc.host.calls.len() - at;
                at = doc.host.calls.len();
            }
            println!("N|{pages}|{}", sums.join("|"));
            pages += 1;
        }
    }
    println!("T|{pages} pages|first commit, same again, scrollTo, grows, shrinks|{more:?}");
    for ((step, name), n) in all { println!("K|{step}|{name}|{n}"); }
}
unsafe fn size(doc: &MockDoc) -> (f32, f32, bool) { let e = doc.page_extent(); (e.width, e.height, e.scrolls_sideways) }
