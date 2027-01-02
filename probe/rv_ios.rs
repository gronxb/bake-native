//! Review probe: each name that the host of a control gets, step by step. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{custom_view::{CUSTOM_TYPE_PROGRESS, CUSTOM_TYPE_SELECT}, node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use bake_host::HostCall;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".gn{display:none}.hi{visibility:hidden}.off .h{display:none}.on .p::after{content:'X'}.two .p::after{content:'Y'}";
const WAYS: [&str; 9] = ["text", "display", "visibility", "rule", "aria-hidden", "words go", "source goes", "reference goes", "pseudo"];
unsafe fn body(d: &MockDoc) -> *mut Node { (&(*d.root).children)[0] }
/// The class of the root matches no rule, so the page is in a box.
fn page_doc() -> Box<MockDoc> { let mut d = mock_doc(); unsafe { let b = d.create_node(Tag::View); let root = d.root; d.insert_node(root, b, null_mut()); } d }
struct Page { d: Box<MockDoc>, source: *mut Node, holder: *mut Node, words: *mut Node, control: *mut Node, by: bool, before: bool }
/// shape: 0 by a text, 1 by a box with a text, 2 by a box in a box, 3 a label with words, 4 a label with a box with words.
unsafe fn words(p: &mut Page, way: &str, shape: usize) -> *mut Node { let w = p.d.create_node(Tag::Text); if shape == 0 { p.d.set_attr(w, "id", Some("t")); } match way { "rule" => p.d.set_class_list(w, "h"), "pseudo" => p.d.set_class_list(w, "p"), _ => {} } w }
/// state: E nothing, X, Y.
unsafe fn state(p: &mut Page, way: &str, shape: usize, s: char) {
    let root = body(&p.d); let off = s == 'E'; let w = p.words; let say = if s == 'Y' { "Y" } else { "X" };
    match way {
        "text" => p.d.set_text(w, if off { "" } else { say }),
        "pseudo" => p.d.set_class_list(root, if off { "" } else if s == 'Y' { "two" } else { "on" }),
        "words go" => { if off { if !(*w).parent.is_null() { let h = (*w).parent; p.d.remove_node(h, w); } } else { if (*w).removed { p.words = words(p, way, shape); } let w = p.words; p.d.set_text(w, say); if (*w).parent.is_null() { let h = p.holder; let b = if shape == 0 && p.before { p.control } else if shape == 3 { (&(*h).children).first().copied().unwrap_or(null_mut()) } else { null_mut() }; p.d.insert_node(h, w, b); } } }
        "source goes" => { let top = if p.by { p.source } else if shape == 4 { p.holder } else { w }; if off { if !(*top).parent.is_null() { let h = (*top).parent; p.d.remove_node(h, top); } } else { if (*top).removed { let n = words(p, way, shape); p.words = n; p.d.set_text(n, say); let t = if shape == 0 || shape == 3 { n } else { let b = p.d.create_node(Tag::View); if shape == 2 { let c = p.d.create_node(Tag::View); p.d.insert_node(c, n, null_mut()); p.d.insert_node(b, c, null_mut()); } else { p.d.insert_node(b, n, null_mut()); } if p.by { p.d.set_attr(b, "id", Some("t")); } b }; if p.by { p.source = t; } p.holder = if shape == 4 { t } else { p.holder }; let par = if p.by { root } else { p.source }; let at = if !p.by { (&(*par).children).first().copied().unwrap_or(null_mut()) } else if p.before { p.control } else { null_mut() }; p.d.insert_node(par, t, at); } else { p.d.set_text(w, say); } } }
        "reference goes" => { let c = p.control; if !p.by { return; } p.d.set_text(w, say); p.d.set_attr(c, "aria-labelledby", if off { None } else { Some("t") }); }
        _ => { p.d.set_text(w, say); match way { "display" => p.d.set_class_list(w, if off { "gn" } else { "" }), "visibility" => p.d.set_class_list(w, if off { "hi" } else { "" }), "rule" => p.d.set_class_list(root, if off { "off" } else { "" }), _ => p.d.set_attr(w, "aria-hidden", if off { Some("true") } else { None }) } }
    }
}
unsafe fn page(kind: &str, shape: usize, before: bool, way: &str, first: char) -> Page {
    let mut d = page_doc(); d.load_stylesheet(CSS); let root = body(&d); let control = match kind { "toggle" => d.create_node(Tag::Switch), "range" => d.create_node(Tag::Slider), "spinner" => d.create_node(Tag::ActivityIndicator), "select" => d.create_custom_node(CUSTOM_TYPE_SELECT), _ => d.create_custom_node(CUSTOM_TYPE_PROGRESS) };
    d.set_attr(control, "id", Some("c")); let by = shape < 3; if by { d.set_attr(control, "aria-labelledby", Some("t")); }
    let mut p = Page { d, source: root, holder: root, words: null_mut(), control, by, before }; let w = words(&mut p, way, shape); p.words = w; let d = &mut p.d;
    let source = if shape == 0 { w } else { d.create_node(if by { Tag::View } else { Tag::Text }) }; p.source = source;
    if shape == 1 || shape == 3 { p.holder = source; d.insert_node(source, w, null_mut()); } else if shape != 0 { let b = d.create_node(Tag::View); p.holder = b; d.insert_node(b, w, null_mut()); d.insert_node(source, b, null_mut()); }
    if by { if shape > 0 { d.set_attr(source, "id", Some("t")); } if before { d.insert_node(root, source, null_mut()); d.insert_node(root, control, null_mut()); } else { d.insert_node(root, control, null_mut()); d.insert_node(root, source, null_mut()); } } else { d.set_handlers(source, HANDLER_PRESS); d.insert_node(source, control, null_mut()); d.insert_node(root, source, null_mut()); }
    state(&mut p, way, shape, first); p.d.commit(320., 480.); p
}
#[test]
fn rv_ios() { for kind in ["toggle", "range", "select", "spinner", "progress"] { for shape in 0..5 { for before in [true, false] { if shape > 2 && !before { continue; } for way in WAYS { if way == "reference goes" && shape > 2 { continue; } for order in ["EXE", "XE", "XYE", "XEXE"] { unsafe {
    let mut p = page(kind, shape, before, way, order.chars().next().unwrap()); let mut ios = (0, String::new()); let mut out = vec![];
    for (i, s) in order.chars().enumerate() { if i > 0 { state(&mut p, way, shape, s); p.d.commit(320., 480.); }
        let v = (*p.control).view as usize; if ios.0 != v { ios = (v, String::new()); } let mut sent = vec![];
        for c in std::mem::take(&mut p.d.host.calls) { if let HostCall::SetA11y { view, a11y } = c { if view.0 == v { sent.push(format!("{:?}", a11y.label)); if !a11y.label.is_empty() { ios.1 = a11y.label.clone(); } } } }
        let have = (*p.control).applied.a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default();
        out.push(format!("{{\"s\":\"{s}\",\"sent\":[{}],\"told\":{have:?},\"ios\":{:?}}}", sent.join(","), ios.1)); }
    println!("IOS {{\"kind\":{kind:?},\"shape\":{shape},\"before\":{before},\"way\":{way:?},\"order\":{order:?},\"steps\":[{}]}}", out.join(",")); } } } } } } }
