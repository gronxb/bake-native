//! Names without `aria-labelledby` when their source changes in the first restyle of a commit, in the second one (the
//! focus goes), or during layout (a container query). Each is compared with the name that a new page has.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::MockViewId;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// What changes: the selector, its style at the start and at the end.
const CHANGES: [(&str, &str, &str, &str); 6] = [
    ("other words", ".s::before", "content: '*'", "content: '+'"),
    ("words go", ".s::before", "content: '*'", "content: ''"),
    ("it comes", ".s::before", "content: '*'; display: none", "content: '*'; display: inline"),
    ("it goes", ".s::before", "content: '*'; display: inline", "content: '*'; display: none"),
    ("a part hides", ".p", "display: inline", "display: none"),
    ("upper case", ".s", "text-transform: none", "text-transform: uppercase"),
];

unsafe fn kid(d: &mut MockDoc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: &str) -> *mut Node {
    let n = d.create_node(tag);
    attrs.iter().for_each(|(name, value)| d.set_attr(n, name, Some(value)));
    if !text.is_empty() { d.set_text(n, text); }
    d.insert_node(parent, n, null_mut());
    n
}

/// Returns the document, the card, and who has the name.
unsafe fn page(css: &str, who: &str, class: &str, focus: bool) -> (Box<MockDoc>, *mut Node, *mut Node) {
    let mut d = mock_doc();
    d.set_stylesheet("a", css);
    let root = d.root;
    let outer = kid(&mut d, root, Tag::View, if who == "a button around" { &[("role", "button")] } else { &[] }, "");
    let control = kid(&mut d, root, Tag::TextInput, &[("id", "f")], "");
    let card = kid(&mut d, outer, Tag::View, &[("class", class)], "");
    let attrs: &[(&str, &str)] = match who { "the heading itself" => &[("class", "s"), ("role", "heading")], "a field by its label" => &[("class", "s"), ("for", "f")], _ => &[("class", "s")] };
    let s = kid(&mut d, card, Tag::Text, attrs, "");
    kid(&mut d, s, Tag::Text, &[("data-bake-text", "1")], "old");
    kid(&mut d, s, Tag::Text, &[("class", "p")], "part");
    let field = kid(&mut d, card, Tag::View, &[("class", "field")], "");
    if focus { d.focus_node(field, false); }
    d.commit(320., 480.);
    let named = match who { "a button around" => outer, "the heading itself" => s, _ => control };
    (d, card, named)
}
unsafe fn name(d: &MockDoc, n: *mut Node) -> String {
    d.host.views[&MockViewId((*n).view as usize)].a11y.as_ref().map(|a| a.label.clone()).unwrap_or_default()
}

#[test]
fn rv_late() { unsafe {
    let mut stale = 0;
    for who in ["a button around", "the heading itself", "a field by its label"] {
        for when in ["first restyle", "second restyle", "container query"] {
            for (what, of, start, end) in CHANGES {
                let css = format!(".card {{ container-type: inline-size; width: 300px }} .narrow {{ width: 100px }} {of} {{ {start} }} .plain {of} {{ {end} }}
                    @container (max-width: 200px) {{ {of} {{ {end} }} }} .gone .field {{ display: none }} .gone {of} {{ {end} }} .gone:focus-within {of} {{ {start} }}");
                let class = match when { "first restyle" => "card plain", "second restyle" => "card gone", _ => "card narrow" };
                let (mut d, card, named) = page(&css, who, "card", true);
                let before = name(&d, named);
                let (fresh, _, other) = page(&css, who, class, false);
                let want = name(&fresh, other);
                assert_ne!(before, want, "SETUP: {who}, {when}, {what}");
                d.set_class_list(card, class);
                d.commit(320., 480.);
                let now = name(&d, named);
                d.commit(320., 480.);
                let idle = name(&d, named);
                d.set_attr(card, "data-x", Some("1"));
                d.set_attr(card, "id", Some("card"));
                d.commit(320., 480.);
                let later = name(&d, named);
                stale += usize::from(now != want);
                println!("LATE {} | {who} | {when} | {what}: had {before:?}, now {now:?}, a new page {want:?}, after an empty commit {idle:?}, after another change {later:?}", if now == want { "ok   " } else { "STALE" });
            }
        }
    }
    println!("LATE total {stale} stale");
} }
