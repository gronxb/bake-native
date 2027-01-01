//! A paragraph in an open dialog, whose own `@container` rule changes a part of it. The dialog has a window of its own size.
//! Compares with a page built new. Prints, asserts nothing.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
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
unsafe fn page(css: &str, dialog: bool, outer: bool, win: (f32, f32), size: (f32, f32)) -> Box<MockDoc> {
    let mut d = mock_doc();
    d.styled_measure = Some(|_, _, text, size, _, _, _, width, _, _| { let w = text.chars().count() as f32 * size / 2.; Some((w.min(width), (w / width.max(size)).ceil().max(1.) * size * 1.25)) });
    d.set_stylesheet("a", css);
    let root = d.root;
    let m = add(&mut d, root, Tag::View, "box", "");
    let mut line = add(&mut d, m, Tag::Text, "line", "");
    if outer { add(&mut d, line, Tag::Text, "", "before "); line = add(&mut d, line, Tag::Text, "inner", ""); }
    add(&mut d, line, Tag::Text, "", "un");
    let part = add(&mut d, line, Tag::Text, "part", "");
    add(&mut d, part, Tag::Text, "", "believable words");
    if dialog { d.set_modal_viewport(win.0, win.1, 0., 0., 0., 0.); d.show_modal(m); }
    d.commit(size.0, size.1);
    d
}
fn shown(d: &MockDoc) -> Vec<String> { d.host.views.values().filter(|v| !v.released).filter_map(|v| v.text_runs.as_ref().map(|r| format!("{r:?} {:?}", v.frame))).collect() }
#[test]
fn rv_modal() { unsafe {
    let mut wrong = [0, 0, 0];
    let mut all = 0;
    for look in ["text-transform: uppercase", "display: none", "color: red", "font-size: 20px", "font-family: Mono", "display: inline-block", "letter-spacing: 1px"] {
        for own in ["width: 50vw", "width: 40vw; height: 10vh", "padding: 1vw", "margin-left: 5vw", "font-size: 5vw", "flex: none"] { for dialog in [false, true] { for outer in [false, true] { for both in [false, true] {
            let css = format!(".box {{ width: 90vw }} .line {{ container-type: inline-size; {own} }} .inner {{ container-type: inline-size }} @container (max-width: 130px) {{ .part {{ {look} }} }}");
            let (wide, small) = (((360., 500.), (480., 800.)), ((200., 400.), if both || !dialog { (240., 700.) } else { (480., 800.) }));
            let mut d = page(&css, dialog, outer, wide.0, wide.1);
            let first = shown(&d) == shown(&page(&css, dialog, outer, wide.0, wide.1));
            if dialog { d.set_modal_viewport(small.0.0, small.0.1, 0., 0., 0., 0.); }
            d.commit(small.1.0, small.1.1);
            let new = page(&css, dialog, outer, small.0, small.1);
            let a = shown(&d) == shown(&new);
            if !a && std::env::var("RV_WORDS").is_ok() { println!("  {look} | {own} | dialog {dialog} outer {outer} both {both}\n   live {:?}\n   new  {:?}", shown(&d), shown(&new)); }
            d.commit(small.1.0, small.1.1 - 20.);
            let b = shown(&d) == shown(&page(&css, dialog, outer, small.0, (small.1.0, small.1.1 - 20.)));
            if dialog { d.set_modal_viewport(wide.0.0, wide.0.1, 0., 0., 0., 0.); }
            d.commit(wide.1.0, wide.1.1);
            let c = shown(&d) == shown(&page(&css, dialog, outer, wide.0, wide.1));
            all += 1;
            for (k, ok) in [a && first, b, c].into_iter().enumerate() { wrong[k] += usize::from(!ok); }
            if !(a && b && c) { println!("MODAL {look} | {own} | dialog {dialog} outer {outer} both {both} | small {a}, next height {b}, wide again {c}"); }
        } } } }
    }
    println!("MODAL-TOTAL {all} cases, wrong: small {}, next height {}, wide again {}", wrong[0], wrong[1], wrong[2]);
} }
