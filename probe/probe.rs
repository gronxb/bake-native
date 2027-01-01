// Values of one host type, for the same questions that Chromium answered. Written for the review only.
use bake_core::baked::{encode_baked_from_doc, load_baked};
use bake_core::doc::bake_host::NativeHostConfig;
use bake_core::doc::{Doc, TouchFacts};
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::fmt::Write;
use std::ptr::null_mut;

fn read(name: &str) -> String {
    std::fs::read_to_string(format!("{}/{name}", std::env::var("PROBE").unwrap())).unwrap()
}
unsafe fn add<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, class: &str) -> *mut Node {
    let node = doc.create_node(Tag::View);
    doc.set_class_list(node, class);
    doc.insert_node(parent, node, null_mut());
    node
}
unsafe fn rows<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, list: &str) -> Vec<*mut Node> {
    let mut all = vec![];
    for row in list.lines() {
        let (group, class) = row.split_once('\t').unwrap();
        let g = add(doc, parent, group);
        add(doc, g, "peer");
        all.push(add(doc, g, class));
    }
    all
}
unsafe fn widths(nodes: &[*mut Node]) -> String {
    nodes.iter().map(|n| (**n).applied.frame.map_or("-".into(), |f| f.w.to_string())).collect::<Vec<_>>().join(",")
}
fn asks<H: NativeHostConfig>(doc: &Doc<H>, queries: &str) -> String {
    queries.lines().map(|q| if doc.media_matches(q) { '1' } else { '0' }).collect()
}
unsafe fn from_file<H: NativeHostConfig>(new: &impl Fn() -> Box<Doc<H>>, file: &[u8]) -> String {
    let mut doc = new();
    assert!(load_baked(&mut doc, file, Some(42)).is_ok());
    doc.commit(400., 800.);
    let groups = (&(*doc.root).children).to_vec();
    widths(&groups.iter().map(|g| *(&(**g).children).last().unwrap()).collect::<Vec<_>>())
}

pub fn run<H: NativeHostConfig>(name: &str, new: impl Fn() -> Box<Doc<H>>, count: impl Fn(&Doc<H>) -> Vec<usize>) {
    if std::env::var_os("PROBE").is_none() { return; }
    let (queries, list, sheet) = (read("queries.txt"), read("rows.txt"), read("sheet.css"));
    let out = std::env::var("PROBE_OUT").unwrap();
    let mut text = String::new();
    unsafe {
        let mut doc = new();
        doc.load_stylesheet(&sheet);
        let root = doc.root;
        let page = rows(&mut doc, root, &list);
        let dialog = doc.create_node(Tag::Modal);
        doc.insert_node(root, dialog, null_mut());
        let inside = rows(&mut doc, dialog, &list);
        doc.set_environment(false, 1., false, "en");
        doc.set_modal_viewport(400., 800., 0., 0., 0., 0.);
        doc.show_modal(dialog);
        doc.watch_media(true);
        for (dark, scheme) in [(false, "light"), (true, "dark")] {
            doc.set_environment(dark, 1., false, "en");
            doc.commit(400., 800.);
            writeln!(text, "m-{scheme} {}", asks(&doc, &queries)).unwrap();
            writeln!(text, "page-{scheme} {}", widths(&page)).unwrap();
            writeln!(text, "modal-{scheme} {}", widths(&inside)).unwrap();
        }
        // A second document, and the first screen from a file.
        let mut source = new();
        let root = source.root;
        rows(&mut source, root, &list);
        let file = encode_baked_from_doc(&source, &sheet, 0, 42, 400., 800.);
        std::fs::write(format!("{out}/{name}.baked"), &file).unwrap();
        source.load_stylesheet(&sheet);
        source.set_environment(false, 1., false, "en");
        source.commit(400., 800.);
        writeln!(text, "m2-light {}", asks(&source, &queries)).unwrap();
        writeln!(text, "file-light {}", from_file(&new, &file)).unwrap();
        if let Ok(other) = std::env::var("PROBE_OTHER") {
            writeln!(text, "otherfile-light {}", from_file(&new, &std::fs::read(format!("{other}/{name}.baked")).unwrap())).unwrap();
        }
        // One row at a time: under a mouse, and after a tap.
        let one = read("one.css");
        let (mut hover, mut tap, mut stays) = (vec![], vec![], 0);
        for class in read("tap.txt").lines() {
            let mut doc = new();
            doc.load_stylesheet(&one);
            let root = doc.root;
            let t = rows(&mut doc, root, &format!("group group/a g\tt w {class}"));
            doc.commit(400., 800.);
            doc.input.set_hover(t[0]);
            doc.commit(400., 800.);
            hover.push(widths(&t));
            doc.input.set_hover(null_mut());
            doc.commit(400., 800.);
            doc.touch_down(0.5, 10., 1, 1000, TouchFacts::default());
            doc.commit(400., 800.);
            doc.touch_lift(0.5, 10., 1200);
            doc.commit(400., 800.);
            stays += usize::from(!doc.input.hovered.is_null());
            tap.push(widths(&t));
        }
        writeln!(text, "hover {}\ntap {}\nstays {stays}", hover.join(","), tap.join(",")).unwrap();

        // Press styles, and the calls to the host. The first sheet asks nothing about the pointer.
        for (page, extra) in [("plain", ""), ("pointer", "@media (pointer:coarse){.b{opacity:.9}} @media (hover:hover){.b:hover{opacity:.2}}")] {
            let css = format!("body{{margin:0}} .b{{width:20px;height:9px;opacity:1}} @media (prefers-color-scheme:dark){{.b{{background:#123}}}} {extra} .b:active{{opacity:.5}} .u:hover{{opacity:.1}}");
            let mut doc = new();
            let mut last = count(&doc);
            write!(text, "calls-{page} new {last:?}").unwrap();
            let mut step = |doc: &Doc<H>, what: &str, text: &mut String| {
                let now = count(doc);
                let by: Vec<usize> = now.iter().zip(&last).map(|(a, b)| a - b).collect();
                last = now;
                write!(text, "; {what} {by:?}").unwrap();
            };
            doc.load_stylesheet(&css);
            let root = doc.root;
            let boxes: Vec<_> = (0..50).map(|_| add(&mut doc, root, "b u")).collect();
            doc.commit(400., 800.);
            step(&doc, "first", &mut text);
            doc.commit(400., 800.);
            step(&doc, "none", &mut text);
            doc.set_attr(boxes[9], "style", Some("width: 30px"));
            doc.commit(400., 800.);
            step(&doc, "one", &mut text);
            let rest = (*boxes[0]).computed.opacity;
            doc.touch_down(5., 5., 1, 1000, TouchFacts::default());
            doc.touch_tick(1100);
            doc.commit(400., 800.);
            let held = (*boxes[0]).computed.opacity;
            doc.touch_lift(5., 5., 1200);
            doc.touch_tick(2000);
            doc.commit(400., 800.);
            step(&doc, "press", &mut text);
            let after = (*boxes[0]).computed.opacity;
            doc.set_environment(true, 1., false, "en");
            doc.commit(400., 800.);
            step(&doc, "dark", &mut text);
            doc.commit(380., 700.);
            step(&doc, "size", &mut text);
            for q in ["(pointer: coarse)", "(hover)"] { doc.media_matches(q); }
            doc.watch_media(true);
            doc.commit(380., 700.);
            step(&doc, "matchMedia", &mut text);
            let dialog = doc.create_node(Tag::Modal);
            doc.insert_node(root, dialog, null_mut());
            add(&mut doc, dialog, "b");
            doc.show_modal(dialog);
            doc.commit(380., 700.);
            step(&doc, "modal", &mut text);
            let mut source = new();
            let root = source.root;
            for _ in 0..50 { add(&mut source, root, "b u"); }
            let file = encode_baked_from_doc(&source, &css, 0, 42, 400., 800.);
            let mut first = new();
            assert!(load_baked(&mut first, &file, Some(42)).is_ok());
            first.commit(400., 800.);
            writeln!(text, "; file {:?}\npress-{page} rest {rest} held {held} after {after}", count(&first)).unwrap();
        }
    }
    std::fs::write(format!("{out}/{name}.txt"), text).unwrap();
}
