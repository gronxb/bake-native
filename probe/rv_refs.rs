//! Review probe of elements that point at others: nodes that are freed, and direct texts. Not for merging.
#![allow(unsafe_op_in_unsafe_fn, dangerous_implicit_autorefs)]
mod support;
use bake_core::{a11y::compute_applied_a11y, node::Node, tags::Tag};
use bake_host::{HostCall, MockViewId};
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};
const CSS: &str = ".fb{width:200px;height:20px}.gn{display:none}.hi{visibility:hidden}.up{text-transform:uppercase}.on .s::after{content:'!'}";
struct Dice(u64);
impl Dice { fn roll(&mut self, n: usize) -> usize { self.0 = self.0.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407); (self.0 >> 33) as usize % n } }
unsafe fn name(d: &MockDoc, n: *mut Node) -> String { d.host.views.get(&MockViewId((*n).view as usize)).and_then(|v| v.a11y.as_ref()).map(|a| a.label.clone()).unwrap_or_default() }
unsafe fn inside(n: *mut Node, what: *mut Node) -> bool { let mut c = n; while !c.is_null() { if c == what { return true; } c = (*c).parent; } false }
/// Nodes come, go, are kept by a handle after that, are written to, and are freed. Each name at the end is as asked again.
#[test]
fn nodes_that_are_freed() {
    let rounds: u64 = std::env::var("RV_ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(400);
    let (mut freed, mut looked) = (0, 0);
    for seed in 0..rounds { unsafe {
        let (mut r, mut d) = (Dice(seed), mock_doc());
        d.load_stylesheet(CSS);
        let root = d.root;
        let mut mine: Vec<*mut Node> = vec![];
        for step in 0..40 {
            for _ in 0..1 + r.roll(4) {
                let ids = ["a", "b", "c", "a b", "c a", "a a"];
                match r.roll(12) {
                    0..=3 => { let n = d.create_node([Tag::View, Tag::Text, Tag::TextInput][r.roll(3)]); if r.roll(2) == 0 { d.set_attr(n, "id", Some(ids[r.roll(3)])); } if r.roll(2) == 0 { d.set_attr(n, "aria-labelledby", Some(ids[r.roll(6)])); d.set_attr(n, "role", Some("group")); } if (*n).kind == Tag::Text { d.set_class_list(n, "fb"); d.set_text(n, "w"); } if r.roll(3) == 0 { d.set_attr(n, "aria-invalid", Some("true")); d.set_attr(n, "aria-errormessage", Some(ids[r.roll(6)])); } mine.push(n); }
                    4 | 5 if !mine.is_empty() => { let (c, p) = (mine[r.roll(mine.len())], mine[r.roll(mine.len())]); let p = if r.roll(2) == 0 { root } else { p }; if !(*c).removed && !(*p).removed && (p == root || (*p).kind == Tag::View) && !inside(p, c) { d.insert_node(p, c, null_mut()); } }
                    6 if !mine.is_empty() => { let c = mine[r.roll(mine.len())]; let p = (*c).parent; if !p.is_null() { d.remove_node(p, c); } }
                    // The handle goes, in the page or not. The node may live on in the tree.
                    7 if !mine.is_empty() => { let c = mine.swap_remove(r.roll(mine.len())); bake_core::doc::Doc::release_node_async(c); }
                    8 if !mine.is_empty() => { let c = mine[r.roll(mine.len())]; d.set_attr(c, "id", [None, Some("a"), Some("b")][r.roll(3)]); }
                    9 if !mine.is_empty() => { let c = mine[r.roll(mine.len())]; d.set_attr(c, ["aria-labelledby", "aria-errormessage"][r.roll(2)], [None, Some("a b"), Some("b"), Some("c")][r.roll(4)]); }
                    10 if !mine.is_empty() => { let c = mine[r.roll(mine.len())]; if (*c).kind == Tag::Text && !(*c).removed { d.set_text(c, ["x", "y y", "z"][r.roll(3)]); } }
                    11 if r.roll(6) == 0 => d.clear_children(root),
                    _ => {}
                }
            }
            if r.roll(3) > 0 { freed += d.drain_release_queue() as usize; }
            if r.roll(2) == 0 {
                d.commit(320., 480.);
                assert_eq!((*root).dirty, 0, "seed {seed} step {step}: nothing is left to do");
                for &n in &mine { if d.is_connected(n) && !(*n).view.is_null() && ((*n).a11y.labelled_by.is_some() || (*n).a11y.error_message.is_some()) {
                    // In a text the element has no view of its own. Here no text has children.
                    looked += 1; let had = (*n).applied.a11y.as_ref().unwrap(); let now = compute_applied_a11y(n); assert_eq!((&had.label, &had.error), (&now.label, &now.error), "seed {seed} step {step}"); } }
            }
        }
    } }
    println!("REFS freed {freed}, looked at {looked} names");
}
/// A direct text and what it changes, next to what a commit computes of the same page.
#[test]
fn direct_texts() { unsafe {
    let add = |d: &mut MockDoc, p: *mut Node, tag: Tag, a: &[(&str, &str)], x: &str| { let n = d.create_node(tag); for (k, v) in a { if *k == "class" { d.set_class_list(n, v) } else { d.set_attr(n, k, Some(v)) } } if !x.is_empty() { d.set_text(n, x); } d.insert_node(p, n, null_mut()); n };
    let said = |d: &MockDoc| d.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    for (what, attrs) in [("group", vec![("role", "group"), ("aria-labelledby", "t u")]), ("blank aria-label", vec![("role", "group"), ("aria-label", " "), ("aria-labelledby", "t u")]), ("empty aria-label", vec![("role", "group"), ("aria-label", ""), ("aria-labelledby", "t u")]), ("region with title", vec![("role", "region"), ("title", "Title"), ("aria-labelledby", "t")]), ("hidden", vec![("role", "group"), ("class", "gn"), ("aria-labelledby", "t")]), ("unseen", vec![("role", "group"), ("class", "hi"), ("aria-labelledby", "t")]), ("heading in itself", vec![("role", "heading"), ("aria-labelledby", "t")]), ("only an id that is not there", vec![("role", "group"), ("aria-labelledby", "zz")])] {
        let mut d = mock_doc();
        d.load_stylesheet(CSS);
        let root = d.root;
        let t = add(&mut d, root, Tag::Text, &[("class", "fb"), ("id", "t")], "one");
        let u = add(&mut d, root, Tag::Text, &[("class", "fb"), ("id", "u")], "two");
        let g = add(&mut d, root, Tag::View, &attrs, "");
        d.commit(320., 480.);
        for (k, texts) in [vec![(t, "1")], vec![(t, "2"), (u, "3")], vec![(t, "")], vec![(t, "4")], vec![(t, ""), (u, "")], vec![(u, "5")], vec![(t, " "), (u, " ")], vec![(t, "6"), (t, "7"), (t, "8")]].into_iter().enumerate() {
            d.host.calls.clear();
            for (n, x) in &texts { d.set_text(*n, x); }
            let direct = said(&d);
            let waits = (*root).dirty != 0;
            d.commit(320., 480.);
            let now = compute_applied_a11y(g);
            println!("DIRECT {what} {k}: {:?}, asked again {:?}, {direct} direct, {} with the commit, commit needed {waits}{}", name(&d, g), now.label, said(&d), if (*g).applied.a11y.as_ref() != Some(&now) { " STALE" } else { "" });
        }
    }
    // A target in the text of a moved, hidden or removed box, changed directly after that and before the commit.
    for how in ["hide around", "aria-hidden around", "remove", "move", "other id", "role of who points", "class of the page"] { for after in [false, true] {
        let mut d = mock_doc();
        d.load_stylesheet(CSS);
        let root = d.root;
        let b = add(&mut d, root, Tag::View, &[], "");
        let t = add(&mut d, b, Tag::Text, &[("class", "fb s"), ("id", "t")], "one");
        let u = add(&mut d, root, Tag::Text, &[("class", "fb"), ("id", "t")], "second");
        let g = add(&mut d, root, Tag::View, &[("role", "group"), ("aria-labelledby", "t")], "");
        d.commit(320., 480.);
        if !after { d.set_text(t, "new"); d.set_text(u, "new second"); }
        match how { "hide around" => d.set_class_list(b, "gn"), "aria-hidden around" => d.set_attr(b, "aria-hidden", Some("true")), "remove" => d.remove_node(root, b), "move" => d.insert_node(root, b, null_mut()), "other id" => d.set_attr(t, "id", None), "role of who points" => d.set_attr(g, "role", Some("button")), _ => d.set_attr(root, "class", Some("on")) }
        if after { if how != "remove" { d.set_text(t, "new"); } d.set_text(u, "new second"); }
        d.commit(320., 480.);
        let now = compute_applied_a11y(g);
        println!("AFTER {how}, text after it {after}: {:?}, asked again {:?}{}", name(&d, g), now.label, if (*g).applied.a11y.as_ref() != Some(&now) { " STALE" } else { "" });
        assert_eq!((*g).applied.a11y.as_ref(), Some(&now));
    } }
} }
