//! Which names and descriptions follow a change of the element they come from. The same cases as pages.mjs.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{a11y::AxNodeSnapshot, node::Node, style_keys::HANDLER_PRESS, tags::Tag};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
fn find<'a>(n: &'a AxNodeSnapshot, key: u64) -> Option<&'a AxNodeSnapshot> { if n.node_key == key { Some(n) } else { n.children.iter().find_map(|c| find(c, key)) } }
/// What iOS and Android got, and what a desktop reads.
unsafe fn read(d: &MockDoc, x: *mut Node) -> String {
    let a = (*x).applied.a11y.as_ref();
    let tree = d.a11y_snapshot().unwrap();
    let Some(s) = find(&tree, (x as usize as u64) & 0x0000_FFFF_FFFF_FFFF) else { return format!("mobile `{}` | desktop: not in the tree", a.map_or("", |a| a.label.as_str())) };
    format!("mobile `{}` error `{}` | desktop `{}` hint `{}`", a.map_or("", |a| a.label.as_str()), a.map_or("", |a| a.error.as_str()), s.label, s.hint)
}
unsafe fn span(d: &mut MockDoc, text: &str) -> *mut Node {
    let (s, t) = (d.create_node(Tag::Text), d.create_node(Tag::Text));
    d.set_attr(t, "data-bake-text", Some("1")); d.set_text(t, text); d.insert_node(s, t, null_mut()); s
}
#[test]
fn rv_refs() { unsafe {
    for source in ["labelledby", "describedby", "errormessage", "for", "wrap"] {
        for change in ["text", "text inserted", "text removed", "text hidden", "uppercase", "aria-label on the target", "target hidden", "target aria-hidden", "target removed", "target added", "id taken away", "id given", "for changed"] {
            if change == "for changed" && source != "for" || (change.starts_with("id ") || change == "target added" || change == "target removed") && source == "wrap" || change.starts_with("id ") && source == "for" { continue; }
            let mut d = mock_doc();
            d.set_stylesheet("a", ".gone { display: none } .up { text-transform: uppercase }");
            let root = d.root;
            let field = matches!(source, "for" | "wrap" | "errormessage");
            let x = d.create_node(if field { Tag::TextInput } else { Tag::View });
            d.set_attr(x, "id", Some("x"));
            if !field { d.set_attr(x, "role", Some("group")); }
            match source {
                "labelledby" => d.set_attr(x, "aria-labelledby", Some("t")),
                "describedby" => { d.set_attr(x, "aria-label", Some("box")); d.set_attr(x, "aria-describedby", Some("t")); }
                "errormessage" => { d.set_attr(x, "aria-label", Some("box")); d.set_attr(x, "aria-invalid", Some("true")); d.set_attr(x, "aria-errormessage", Some("t")); }
                _ => {}
            }
            let (t, c) = (d.create_node(Tag::Text), span(&mut d, "old"));
            if source == "wrap" { d.set_handlers(t, HANDLER_PRESS); } else { d.set_attr(t, "id", Some(if change == "id given" { "other" } else { "t" })); }
            if source == "for" { d.set_attr(t, "for", Some("x")); }
            d.insert_node(t, c, null_mut());
            if source == "wrap" { d.insert_node(t, x, null_mut()); } else { d.insert_node(root, x, null_mut()); }
            if change != "target added" { d.insert_node(root, t, null_mut()); }
            d.commit(320., 480.);
            let first = read(&d, x);
            match change {
                "text" => { let r = (&(*c).children)[0]; d.set_text(r, "new"); }
                "text inserted" => { let s = span(&mut d, "more"); d.insert_node(t, s, c); }
                "text removed" => { d.remove_node(t, c); }
                "text hidden" => { d.set_class_list(c, "gone"); }
                "uppercase" => { d.set_class_list(t, "up"); }
                "aria-label on the target" => d.set_attr(t, "aria-label", Some("own")),
                "target hidden" => { d.set_class_list(t, "gone"); }
                "target aria-hidden" => d.set_attr(t, "aria-hidden", Some("true")),
                "target removed" => { d.remove_node(root, t); }
                "target added" => { d.insert_node(root, t, null_mut()); }
                "id taken away" => d.set_attr(t, "id", Some("other")),
                "id given" => d.set_attr(t, "id", Some("t")),
                "for changed" => d.set_attr(t, "for", Some("other")),
                _ => unreachable!(),
            }
            d.host.calls.clear();
            d.commit(320., 480.);
            let after = read(&d, x);
            // Asked for again, as if each element were new.
            unsafe fn all(n: *mut Node) { (*n).dirty |= bake_core::node::DIRTY_A11Y; for &c in &(*n).children { all(c); } }
            (*x).applied.a11y = None; all(d.root); d.commit(320., 480.);
            println!("REF {source}: {change} | {first} -> {after} | asked again: {}", read(&d, x));
        }
    }
    let mut d = mock_doc();
    let root = d.root;
    let (x, y, z) = (d.create_node(Tag::View), d.create_node(Tag::View), d.create_node(Tag::Text));
    for (n, id, by) in [(x, "x", Some("y")), (y, "y", Some("z")), (z, "z", None)] { d.set_attr(n, "id", Some(id)); d.set_attr(n, "aria-labelledby", by); d.insert_node(root, n, null_mut()); }
    d.set_attr(x, "role", Some("group")); d.set_attr(y, "role", Some("group"));
    let own = d.create_node(Tag::Text); d.set_text(own, "text of y"); d.insert_node(y, own, null_mut()); d.set_text(z, "old");
    d.commit(320., 480.);
    println!("REF chain first | x {} | y {}", read(&d, x), read(&d, y));
    d.set_text(z, "new"); d.commit(320., 480.); println!("REF chain text of z | x {} | y {}", read(&d, x), read(&d, y));
    d.set_text(own, "new y"); d.commit(320., 480.); println!("REF chain text of y | x {} | y {}", read(&d, x), read(&d, y));
} }
