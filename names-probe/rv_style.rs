//! A page without any name from another element. One text in a hidden list of 10 rows changes its class or its style four times:
//! what `getComputedStyle` says after each commit, and what it says on a new page.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
unsafe fn page(class: &str, style: &str, born: bool) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut d = mock_doc();
    d.set_stylesheet("a", ".gone { display: none } .p { opacity: 0.1; --size: p } .q { opacity: 0.2; --size: q } .r { opacity: 0.3; --size: r }");
    let root = d.root; let list = d.create_node(Tag::View); d.insert_node(root, list, null_mut()); let mut third = null_mut();
    for i in 0..10 {
        let (row, text) = (d.create_node(Tag::View), d.create_node(Tag::Text));
        d.set_class_list(text, if i == 3 { class } else { "p" }); _ = d.set_text(text, "text"); if i == 3 && !style.is_empty() { d.set_attr(text, "style", Some(style)); }
        d.insert_node(row, text, null_mut()); d.insert_node(list, row, null_mut()); if i == 3 { third = text; }
    }
    if !born { d.commit(320., 480.); }
    d.set_class_list(list, "gone"); d.commit(320., 480.);
    (d, list, third)
}
#[test]
fn rv_style() { unsafe {
    let (mut looked, mut wrong) = (0, 0);
    let read = |d: &MockDoc, n: *mut Node| format!("{} {}", d.computed_style_prop(n, "opacity"), d.computed_style_prop(n, "--size"));
    for born in [false, true] { for what in ["class", "style"] {
        let (mut d, list, text) = page("p", "", born);
        let mut say = |when: String, has: String, want: String| { looked += 1; wrong += usize::from(has != want); println!("STYLE never shown {born}, {what}, {when}: here `{has}`, a new page `{want}`{}", if has == want { "" } else { "  WRONG" }); };
        let (mut class, mut style) = ("p", "");
        for i in 0..4 {
            if what == "class" { class = ["q", "r", "p", "q"][i]; d.set_class_list(text, class); } else { style = ["opacity: 0.4", "opacity: 0.5", "opacity: 0.6", "opacity: 0.7"][i]; d.set_attr(text, "style", Some(style)); }
            d.commit(320., 480.);
            let (new, _, other) = page(class, style, born);
            say(format!("change {}", i + 1), read(&d, text), read(&new, other));
        }
        d.set_class_list(list, ""); d.commit(320., 480.);
        let (mut new, shown, other) = page(class, style, born); new.set_class_list(shown, ""); new.commit(320., 480.);
        say("it shows".into(), read(&d, text), read(&new, other));
    } }
    println!("STYLE wrong {wrong} of {looked}");
} }
