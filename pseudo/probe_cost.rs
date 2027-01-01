//! What one change of a pseudo-element costs on a page of 1,000 buttons with a text in each. Prints, asserts nothing.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{node::Node, tags::Tag};
use bake_host::HostCall;
use std::alloc::{GlobalAlloc, Layout, System};
use std::{cell::Cell, ptr::null_mut, time::Instant};
use support::{MockDoc, mock_doc};
struct Count;
thread_local! { static N: Cell<u64> = const { Cell::new(0) }; }
#[global_allocator]
static A: Count = Count;
unsafe impl GlobalAlloc for Count {
    unsafe fn alloc(&self, l: Layout) -> *mut u8 { let _ = N.try_with(|n| n.set(n.get() + 1)); System.alloc(l) }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) { System.dealloc(p, l) }
}
unsafe fn page(d: &mut MockDoc, css: &str) -> Vec<*mut Node> {
    d.set_stylesheet("a", css);
    let root = d.root;
    (0..1000).map(|i| {
        let (b, t) = (d.create_node(Tag::View), d.create_node(Tag::Text));
        d.set_attr(b, "role", Some("button")); d.set_class_list(t, "t"); d.set_text(t, &format!("word {i}"));
        d.insert_node(b, t, null_mut()); d.insert_node(root, b, null_mut()); b
    }).collect()
}
#[test]
fn rv_pseudo_cost() { unsafe {
    let cases = [
        ("no pseudo-element, a color", "", ".on .t { color: red }"),
        ("a color", ".t::after { content: '*' }", ".on .t::after { color: red }"),
        ("a margin", ".t::after { content: '*' }", ".on .t::after { margin-left: 3px }"),
        ("other words", ".t::after { content: '*' }", ".on .t::after { content: '+' }"),
        ("words go", ".t::after { content: '*' }", ".on .t::after { content: '' }"),
        ("words go in a row", ".t { display: flex; flex-direction: row } .t::after { content: '*' }", ".on .t::after { content: '' }"),
        ("it comes", "", ".on .t::after { content: '*' }"),
        ("it comes without words", "", ".on .t::after { content: '' }"),
        ("the box without words gets a color", ".t::after { content: ''; width: 4px }", ".on .t::after { background-color: red }"),
    ];
    for (name, base, on) in cases {
        let mut d = mock_doc();
        let (a, t) = (N.with(Cell::get), Instant::now());
        let b = page(&mut d, &format!("{base} {on}"));
        d.commit(320., 480.);
        let first = (d.host.calls.len(), N.with(Cell::get) - a, t.elapsed().as_micros());
        let mut out = String::new();
        for class in ["on", "", "on", ""] {
            d.host.calls.clear();
            let a = N.with(Cell::get);
            d.set_class_list(b[500], class);
            let st = d.commit(320., 480.);
            let names = d.host.calls.iter().filter(|c| matches!(c, HostCall::SetA11y { .. })).count();
            out += &format!(" | `{class}` {} calls, {names} names, {} allocations, {} nodes", d.host.calls.len(), N.with(Cell::get) - a, st.nodes_visited);
        }
        println!("PCOST {name}: first screen {} calls, {} allocations{out}", first.0, first.1);
    }
} }
