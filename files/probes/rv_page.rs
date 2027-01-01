#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::node::Node;
use bake_core::tags::Tag;
use std::{io::Write, ptr::null_mut};
use support::{MockDoc, mock_doc};

// Every pair of `overflow` on html and body, in the order of chrome-page.mjs. Each page is made new, and made from the page before it
// by another stylesheet while it is scrolled. Then the same pairs on #root and body.
const W: [&str; 5] = ["visible", "clip", "hidden", "auto", "scroll"];
const PAGES: [(&str, &str); 7] = [("growing", ""), ("full", "html,body,#root{height:100%}"), ("flex column", "html{display:flex;flex-direction:column;height:100%}"), ("flex row", "html{display:flex;height:100%}"),
    ("grid", "html{display:grid;height:100%;grid-template-rows:minmax(auto,1fr)}"), ("short body", "body{height:100px}"), ("margins", "html{height:100%}#root{margin:20px 0}")];
const KIDS: [(&str, &str); 3] = [("tall", "height:500px;flex-shrink:0"), ("wide", "width:600px;height:500px;flex-shrink:0"), ("placed", "position:absolute;top:0;left:0;width:9px;height:450px")];
unsafe fn read(doc: &MockDoc, kid: *mut Node) -> String {
    let (r, m) = (doc.node_rect(kid), doc.node_scroll_metrics(doc.root));
    let y = doc.scroll_offset(doc.root).1;
    format!("{} | locked {} sideways - | {} {} {} {} | {:?}", doc.content_height().max(160.), doc.root_scroll_locked(), r.x, r.y + y, r.w, r.h, m).replace("-0 ", "0 ").replace("-0.0", "0.0")
}
#[test]
fn rv_page() {
    let mut out = std::io::BufWriter::new(std::fs::File::create(std::env::var("RV_OUT").unwrap()).unwrap());
    let make = |css: &str, kid: &str| unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(css);
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(kid));
        let root = doc.root;
        doc.insert_node(root, node, null_mut());
        doc.commit(280., 160.);
        (doc, node)
    };
    unsafe { for on in ["html", "#root"] { for dir in ["ltr", "rtl"] { for (pn, p) in PAGES { for (kn, kid) in KIDS {
        let mut live: Option<(Box<MockDoc>, *mut Node)> = None;
        for h in 0..25 { for o in 0..25 {
            let css = format!("body{{margin:0}}#root{{display:flex;flex-direction:column}}{p} html{{direction:{dir}}} {on}{{overflow:{} {}}} body{{overflow:{} {}}}", W[h / 5], W[h % 5], W[o / 5], W[o % 5]);
            let (doc, node) = make(&css, kid);
            let new = read(&doc, node);
            let changed = if let Some((old, at)) = live.as_mut() {
                let root = old.root;
                old.scroll_to(root, 0., 60., false);
                old.commit(280., 160.);
                (old.host.calls.clear(), old.host.scroll_events.clear(), old.host.scroll_ranges.clear(), old.host.page_heights.clear());
                old.replace_stylesheet(&css);
                old.commit(280., 160.);
                let now = read(old, *at);
                format!("{} at {:?} heights {} calls {} events {} ranges {}", if now == new { "as new".into() } else { format!("OTHER {now}") }, old.scroll_offset(root), old.host.page_heights.len(), old.host.calls.len(), old.host.scroll_events.len(), old.host.scroll_ranges.len())
            } else { live = Some((doc, node)); "first".into() };
            writeln!(out, "{dir} | {pn} {on} | {kn} | {} {} | {} {} | {new} | {changed}", W[h / 5], W[h % 5], W[o / 5], W[o % 5]).unwrap();
        } }
    } } } } }
}
