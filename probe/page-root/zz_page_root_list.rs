//! Probe, not for main: does a declaration on html, body or #root change anything the core gives the host?
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn view(doc: &mut MockDoc, tag: Tag, parent: *mut Node, class: &str, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_class_list(node, class);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

/// Addresses differ from run to run.
fn plain(text: &str) -> String {
    let mut out = String::new();
    let mut rest = text;
    while let Some(at) = rest.find("0x") {
        out.push_str(&rest[..at]);
        rest = rest[at + 2..].trim_start_matches(|c: char| c.is_ascii_hexdigit());
    }
    out + rest
}

unsafe fn look(base: &str, rule: &str) -> (String, String, String) {
    let mut doc = mock_doc();
    doc.css.set_safe_area(20., 0., 0., 0.);
    doc.load_stylesheet(&format!("@keyframes zz {{ from {{ opacity: 0 }} to {{ opacity: 1 }} }} {base} {rule}"));
    let root = doc.root;
    let text = view(&mut doc, Tag::View, root, "k first", "background-color: #dddddd");
    let span = view(&mut doc, Tag::Text, text, "", "");
    doc.set_text(span, if base.contains(".busy") { "Two words" } else { "Two words and 0123456789 of text that wraps into lines" });
    view(&mut doc, Tag::View, root, "k busy", "flex: 1; min-height: 10px; background-color: #00aa00");
    view(&mut doc, Tag::View, root, "k busy", "height: 25%; background-color: #aa00aa");
    view(&mut doc, Tag::View, root, "k", "position: absolute; right: 0; bottom: 0; width: 10px; height: 10px; background-color: #0000aa");
    view(&mut doc, Tag::View, root, "k tall", "background-color: #aaaa00");
    doc.commit(280., 160.);
    let boxes: Vec<String> = (*root).children.iter().map(|&n| { let r = doc.node_rect(n); format!("{} {} {} {}", r.x, r.y, r.w, r.h) }).collect();
    let page = format!("{} locked {} bg {:x} scroll {:?} canvas {:x}", doc.content_height(), doc.root_scroll_locked(), doc.root_bg_argb(), doc.node_scroll_metrics(root), doc.css.canvas_argb());
    (boxes.join(" / "), page, plain(&format!("{:?} {:?}", doc.host.calls, (*root).computed)))
}

#[test]
fn list() {
    let read = std::fs::read_to_string(std::env::var("LIST_IN").unwrap()).unwrap();
    let input: serde_json::Value = serde_json::from_str(&read).unwrap();
    let mut out = vec![];
    for row in input["all"].as_array().unwrap() {
        let get = |k: &str| row[k].as_str().unwrap().to_owned();
        let (base, el, decl) = (get("base"), get("el"), get("decl"));
        let rule = format!("{el} {{ {decl} }}");
        let (was, again, now) = unsafe { (look(&base, ""), look(&base, ""), look(&base, &rule)) };
        assert!(was == again, "two equal pages differ");
        let refused: Vec<String> = bake_css::lint(&rule).iter().map(|d| d.id.to_owned()).collect();
        out.push(serde_json::json!({ "page": get("page"), "el": el, "decl": decl, "boxes": was.0 != now.0, "range": was.1 != now.1, "calls": was.2 != now.2, "refused": refused, "now": now.0, "to": now.1 }));
    }
    std::fs::write(std::env::var("LIST_OUT").unwrap(), serde_json::to_string(&out).unwrap()).unwrap();
    println!("{} rows", out.len());
}
