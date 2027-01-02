//! Review probe: a label is freed, then the page goes on. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{doc::Doc, node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.up{text-transform:uppercase}";
unsafe fn name(n: *mut Node) -> String { (*n).applied.a11y.as_ref().unwrap().label.clone() }
/// `with`: for, press (no `for`), none (neither), by (aria-labelledby). `after`: commit with other work, text and then a commit with nothing else, text only.
/// `way`: never in the page; was in the page and left; a commit between.
unsafe fn freed(with: &str, after: &str, way: &str) {
    let mut d = mock_doc(); d.load_stylesheet(CSS); let root = d.root;
    let f = d.create_node(Tag::TextInput); d.set_attr(f, "id", Some("f")); d.insert_node(root, f, null_mut());
    let shown = d.create_node(Tag::Text); d.set_class_list(shown, "fb"); d.set_attr(shown, "for", Some("f")); d.set_attr(shown, "id", Some("t")); d.set_text(shown, "Name"); d.insert_node(root, shown, null_mut());
    let other = d.create_node(Tag::View); d.insert_node(root, other, null_mut()); d.commit(320., 480.);
    let label = d.create_node(Tag::Text); let text = d.create_node(Tag::Text); d.set_text(text, "word"); d.insert_node(label, text, null_mut());
    match with { "for" => d.set_attr(label, "for", Some("f")), "press" => d.set_handlers(label, HANDLER_PRESS), "by" => d.set_attr(label, "aria-labelledby", Some("t")), _ => {} }
    if way == "was in the page" { d.insert_node(root, label, null_mut()); d.commit(320., 480.); d.remove_node(root, label); }
    if way != "no commit before" { d.commit(320., 480.); }
    Doc::release_node_async(label); let n = d.drain_release_queue();
    // The child lives on and its owner still writes to it.
    d.set_text(text, "child");
    match after {
        "commit" => { d.set_class_list(other, "fb"); d.commit(320., 480.); }
        _ => { d.set_text(shown, "Other"); if (*root).dirty == 0 { println!("only names wait"); } if after == "text, commit" { d.commit(320., 480.); assert_eq!(name(f), "Other"); } }
    }
    d.set_text(shown, "Last"); d.commit(320., 480.);
    let got = name(f);
    Doc::release_node_async(text); d.drain_release_queue(); d.commit(320., 480.);
    println!("{with} / {after} / {way}: freed {n}, name {got:?}, no fault");
}
macro_rules! t { ($($n:ident $w:literal $a:literal;)*) => { $(#[test] fn $n() { unsafe { for way in ["never in the page", "no commit before", "was in the page"] { freed($w, $a, way) } } })* } }
t! { for_commit "for" "commit"; for_text_commit "for" "text, commit"; for_text "for" "text"; press_commit "press" "commit"; press_text_commit "press" "text, commit"; press_text "press" "text"; by_commit "by" "commit"; by_text_commit "by" "text, commit"; none_commit "none" "commit"; none_text_commit "none" "text, commit"; }
