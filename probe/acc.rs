// Acceptance probe. It prints what a host type answers and asserts only that it ran.
#![allow(unsafe_op_in_unsafe_fn, dead_code)]
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::bake_host::NativeHostConfig;
use bake_core::doc::{Doc, TouchFacts};
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::ptr::null_mut;

fn table() -> Vec<(bool, bool, String)> {
    let text = std::fs::read_to_string(std::env::var("ACC_TABLE").expect("ACC_TABLE")).unwrap();
    text.lines().map(|l| (&l[0..1] == "1", &l[1..2] == "1", l[3..].to_owned())).collect()
}

unsafe fn add<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag, class: &str) -> *mut Node {
    let node = doc.create_node(tag);
    if !class.is_empty() {
        doc.set_class_list(node, class);
    }
    doc.insert_node(parent, node, null_mut());
    node
}

fn report(host: &str, place: &str, table: &[(bool, bool, String)], got: &[bool]) {
    assert_eq!(table.len(), got.len());
    let touch = table.iter().zip(got).filter(|(t, g)| t.0 == **g).count();
    let mouse = table.iter().zip(got).filter(|(t, g)| t.1 == **g).count();
    println!("\nACC values {host} {place} rows={} as_touch={touch} as_mouse={mouse}", got.len());
}

unsafe fn rows<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, n: usize) -> Vec<*mut Node> {
    (0..n).map(|i| add(doc, parent, Tag::View, &format!("q{i}"))).collect()
}

unsafe fn wide(nodes: &[*mut Node]) -> Vec<bool> {
    nodes.iter().map(|&n| match (*n).applied.frame.expect("a frame").w {
        20. => true,
        10. => false,
        w => panic!("width {w}"),
    }).collect()
}

pub fn values<H: NativeHostConfig>(host: &str, new: impl Fn() -> Box<Doc<H>>) {
    let table = table();
    let n = table.len();
    let mut css = String::from("body{margin:0} #bar{opacity:0} @media (pointer:coarse){#bar{opacity:1}}\n");
    for (i, (_, _, q)) in table.iter().enumerate() {
        css += &format!(".q{i}{{width:10px;height:1px}}@media {q}{{.q{i}{{width:20px}}}}\n");
    }
    let ask = |doc: &Doc<H>| table.iter().map(|(_, _, q)| doc.media_matches(q)).collect::<Vec<_>>();
    unsafe {
        let mut doc = new();
        doc.load_stylesheet(&css);
        let root = doc.root;
        let page = rows(&mut doc, root, n);
        let bar = add(&mut doc, root, Tag::View, "");
        doc.set_attr(bar, "id", Some("bar"));
        let modal = add(&mut doc, root, Tag::Modal, "");
        let inside = rows(&mut doc, modal, n);
        doc.commit(400., 800.);
        report(host, "page", &table, &wide(&page));
        report(host, "matchMedia", &table, &ask(&doc));
        println!("\nACC bar {host} page opacity={}", (*bar).computed.opacity);
        doc.set_environment(true, 3., false, "en");
        doc.set_modal_viewport(390., 844., 59., 0., 34., 0.);
        doc.show_modal(modal);
        doc.commit(500., 900.);
        report(host, "modal", &table, &wide(&inside));
        report(host, "page-after-change", &table, &wide(&page));
        report(host, "matchMedia-after-change", &table, &ask(&doc));

        // The build makes the file with a host of another type (one with a mouse), the phone opens it.
        let mut source = Doc::new(Default::default(), std::ptr::dangling_mut());
        source.load_stylesheet(&css);
        let root = source.root;
        rows(&mut source, root, n);
        let bar = add(&mut source, root, Tag::View, "");
        source.set_attr(bar, "id", Some("bar"));
        source.commit(390., 844.);
        let file = encode_baked_from_doc(&source, &css, 0, 42, 390., 844.);
        let mut first = new();
        assert!(load_baked(&mut first, &file, Some(42)).is_ok());
        first.commit(400., 800.);
        let children = (&(*first.root).children)[..].to_vec();
        report(host, "baked", &table, &wide(&children[..n]));
        println!("\nACC bar {host} baked opacity={}", (*children[n]).computed.opacity);
        report(host, "matchMedia-baked", &table, &ask(&first));
    }
}

/// A finger taps, holds, and is canceled, on the page and in a Modal.
pub fn taps<H: NativeHostConfig>(host: &str, new: impl Fn() -> Box<Doc<H>>) {
    unsafe {
        let (mut looks, mut hovered, mut pressed, mut control) = (0, 0, 0, 0);
        for surface in [1u8, 2] {
            for (end, lifts) in [(1010, true), (1200, true), (2500, true), (1010, false), (2500, false)] {
                let mut doc = new();
                doc.load_stylesheet("body{margin:0} .b{width:200px;height:100px} .b:hover{opacity:0.25} .b:active{opacity:0.5}");
                let root = doc.root;
                let parent = if surface == 1 { root } else { add(&mut doc, root, Tag::Modal, "") };
                let node = add(&mut doc, parent, Tag::View, "b");
                doc.commit(400., 800.);
                if surface == 2 {
                    doc.show_modal(parent);
                    doc.commit(400., 800.);
                }
                let f = (*node).applied.frame.expect("a frame");
                let (x, y) = (f.x + 10., f.y + 10.);
                let mut look = |doc: &mut Doc<H>, pressed: &mut i32| {
                    doc.commit(400., 800.);
                    looks += 1;
                    hovered += i32::from(!doc.input.hovered.is_null() || (*node).computed.opacity == 0.25);
                    *pressed += i32::from((*node).computed.opacity == 0.5);
                };
                let facts = TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false };
                doc.touch_down(x, y, surface, 1000, facts);
                look(&mut doc, &mut pressed);
                doc.touch_tick(end);
                look(&mut doc, &mut pressed);
                if lifts { doc.touch_lift(x, y, end); } else { doc.touch_cancel(); }
                look(&mut doc, &mut pressed);
                doc.touch_tick(end + 1000);
                let mut after = 0;
                look(&mut doc, &mut after);
                assert_eq!(after, 0, "the press ended");
                doc.input.set_hover(node);
                doc.commit(400., 800.);
                control += i32::from((*node).computed.opacity == 0.25);
            }
        }
        println!("\nACC taps {host} looks={looks} hovered={hovered} pressed={pressed} control_sees_hover={control}/10");
    }
}

/// `seen` gives the crossings so far, and what the recorder keeps apart.
pub fn calls<H: NativeHostConfig>(host: &str, new: impl Fn() -> Box<Doc<H>>, seen: impl Fn(&Doc<H>) -> (Vec<String>, String)) {
    unsafe {
        let mut doc = new();
        let mut before = 0;
        let mut step = |doc: &Doc<H>, name: &str| {
            let (all, apart) = seen(doc);
            let mut kinds = std::collections::BTreeMap::new();
            for call in &all[before..] {
                *kinds.entry(call.split([' ', '(', '{']).next().unwrap().to_owned()).or_insert(0) += 1;
            }
            println!("\nACC calls {host} {name} {} {kinds:?} apart: {apart}", all.len() - before);
            before = all.len();
        };
        step(&doc, "new-document");
        doc.load_stylesheet("body{margin:0} .b{width:10px;height:4px;background:red} .c{background:blue} .b:active{background:green}");
        let root = doc.root;
        let boxes: Vec<_> = (0..50).map(|_| add(&mut doc, root, Tag::View, "b")).collect();
        doc.commit(400., 800.);
        step(&doc, "first-commit-50");
        doc.commit(400., 800.);
        step(&doc, "nothing-changed");
        doc.set_class_list(boxes[7], "b c");
        doc.commit(400., 800.);
        step(&doc, "one-change");
        let facts = TouchFacts { mouse: false, stopped_scroll: false, host_can_scroll: false };
        let down = doc.touch_down(5., 2., 1, 1000, facts);
        doc.commit(400., 800.);
        let up = doc.touch_lift(5., 2., 1200);
        doc.commit(400., 800.);
        assert!(down.commit && up.commit);
        step(&doc, "press-and-release");
    }
}
