//! An `@container` rule restyles a part of a paragraph after the first layout of the commit. Does the host get the
//! paragraph again? Compares with a page built new.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

unsafe fn add(d: &mut MockDoc, parent: *mut Node, tag: Tag, class: &str, text: &str) -> *mut Node {
    let n = d.create_node(tag);
    d.set_class_list(n, class);
    if class.is_empty() { d.set_attr(n, "data-bake-text", Some("")); }
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}
unsafe fn build(tail: &str, css: &str, width: f32) -> Box<MockDoc> {
    let mut d = mock_doc();
    d.set_stylesheet("app.css", css);
    let root = d.root;
    let page = add(&mut d, root, Tag::View, "page", "");
    let line = add(&mut d, page, Tag::Text, "line", "");
    let part = add(&mut d, line, Tag::Text, "part", "");
    add(&mut d, part, Tag::Text, "", "words ");
    add(&mut d, line, Tag::Text, "", tail);
    d.commit(width, 480.);
    d
}
unsafe fn has(d: &MockDoc) -> String {
    let line = (&(*(&(*d.root).children)[0]).children)[0];
    let t = d.host.views[&MockViewId((*line).view as usize)].text_runs.clone().unwrap();
    t.runs.iter().filter(|r| !r.text.is_empty()).map(|r| format!("{:?}/{}/{}px/spacing {}/w{}/i{}/u{}/syn{}/#{:06x}", r.text, r.font_family, r.font_size, r.letter_spacing, r.weight, r.italic, r.text_decoration, r.synthesis, r.argb & 0xffffff)).collect::<Vec<_>>().join("+")
}

#[test]
fn rv_container() {
    let (mut bad, mut all, mut blind, mut fresh_bad) = (0, 0, 0, 0);
    unsafe {
        // `.page` is the box around the paragraph, `.line` is the paragraph itself.
        for (script, tail, holder) in [("latin", "tail", ".page"), ("arabic", "\u{645}\u{62d}", ".page"), ("latin", "tail", ".line"), ("arabic", "\u{645}\u{62d}", ".line")] {
            let base = format!("{holder} {{ container-type: inline-size }}");
            for decl in ["letter-spacing: 1px", "font-family: Mono", "font-size: 20px", "font-weight: 700", "font-style: italic", "text-decoration: underline", "text-transform: uppercase", "font-synthesis: none", "color: red", "display: none"] {
                for way in ["stylesheet", "width"] {
                    let rule = format!("{base} @container (min-width: 250px) {{ .part {{ {decl} }} }}");
                    let (mut d, want, old);
                    if way == "stylesheet" {
                        d = build(tail, &base, 320.); old = has(&d);
                        d.host.calls.clear(); d.set_stylesheet("app.css", &rule); d.commit(320., 480.);
                    } else {
                        d = build(tail, &rule, 200.); old = has(&d);
                        d.host.calls.clear(); d.commit(320., 480.);
                    }
                    want = has(&build(tail, &rule, 320.));
                    // The same style without a query: what a new page should have.
                    let plain = has(&build(tail, &format!("{base} .part {{ {decl} }}"), 320.));
                    fresh_bad += usize::from(want != plain);
                    if want != plain { println!("CONTAINER-NEW {script} in {holder} | {decl} | by {way} | new page {want} | the same style without a query {plain}"); }
                    let sent = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetText { .. })).count();
                    let now = has(&d);
                    d.commit(320., 300.);
                    let later = has(&d);
                    all += 1; bad += usize::from(now != want); blind += usize::from(old == want);
                    println!("CONTAINER {script} in {holder} | {decl} | by {way} | sent {sent} | {}", if now == want { "right".into() } else { format!("WRONG{} host {now} | new page {want}", if later == want { ", right after another height" } else { ", also after another height" }) });
                }
            }
        }
    }
    println!("CONTAINER-TOTAL {all} cases, {bad} wrong, {blind} without a difference to see, {fresh_bad} where the new page itself is wrong");
}
