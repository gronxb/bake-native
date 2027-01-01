//! `RV_N` commits on a page with 1,000 texts in rows. For callgrind: the difference of two values of `RV_N` is the cost without the setup.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::alloc::{GlobalAlloc, Layout, System};
use std::{cell::Cell, ptr::null_mut};
use support::{MockDoc, mock_doc};
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; }
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
unsafe fn row(d: &mut MockDoc, i: usize) -> *mut Node {
    let (row, text) = (d.create_node(Tag::View), d.create_node(Tag::Text));
    d.set_attr(row, "id", Some(&format!("row{i}"))); d.set_class_list(text, "p"); d.set_text(text, &format!("text number {i:04}"));
    d.insert_node(row, text, null_mut()); row
}
#[test]
fn rv_ir() { unsafe {
    let n: usize = std::env::var("RV_N").unwrap().parse().unwrap();
    // What changes, and what has a reference: `text`, `fixed`, `rows`, `hide` and `none`, `other`, `target`.
    let case = std::env::var("RV_STYLE").unwrap();
    let mut parts = case.split('-');
    let (change, reference) = (parts.next().unwrap(), parts.next().unwrap());
    let rows: usize = parts.next().map_or(1000, |rows| rows.parse().unwrap());
    let mut d = mock_doc();
    d.set_stylesheet("a", &format!(".p {{ color: black; {} }} .gone {{ display: none }}", if change == "fixed" { "width: 200px; height: 20px" } else { "" }));
    let root = d.root;
    let middle = format!("row{}", rows / 2);
    if reference != "none" {
        let named = d.create_node(Tag::View);
        d.set_attr(named, "role", Some("group")); d.set_attr(named, "aria-labelledby", Some(if reference == "target" { &middle } else { "title" }));
        d.insert_node(root, named, null_mut());
        let title = d.create_node(Tag::Text); d.set_attr(title, "id", Some("title")); d.set_text(title, "title"); d.insert_node(root, title, null_mut());
    }
    let list = d.create_node(Tag::View); d.insert_node(root, list, null_mut());
    for i in 0..rows { let r = row(&mut d, i); d.insert_node(list, r, null_mut()); }
    d.commit(320., 480.);
    d.host.calls.clear(); d.host.calls.reserve(100_000);
    let (mut allocations, mut names) = (Vec::with_capacity(n), 0);
    for i in 0..n {
        let text = format!("text number {:04}", 2000 + i);
        let at = (&(*list).children)[if reference == "target" { rows / 2 } else { i * 7 % rows }];
        let (before, a) = (d.host.calls.len(), N.with(Cell::get));
        match change {
            "text" | "fixed" => { d.set_text((&(*at).children)[0], &text); }
            "hide" => d.set_class_list(at, if (*at).classes.is_empty() { "gone" } else { "" }),
            _ => { let first = (&(*list).children)[0]; d.remove_node(list, first); let r = row(&mut d, rows + i); d.insert_node(list, r, null_mut()); }
        }
        d.commit(320., 480.);
        allocations.push(N.with(Cell::get) - a);
        names += d.host.calls[before..].iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
    }
    let calls = d.host.calls.len(); allocations.sort();
    println!("CALLS {calls} names {names} allocations median {} max {}", allocations[n / 2], allocations[n - 1]);
} }
