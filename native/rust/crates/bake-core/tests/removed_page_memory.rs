//! Probe, not for main: the bytes of two pages as apps have them, shown and removed while JavaScript holds each node.
//! The chat message follows examples/codex-relay (`markdown.portable.tsx`). `--nocapture` prints the numbers.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;

use bake_core::{doc::Doc, node::Node, style::StyleComputed, tags::Tag};
use bake_host::MockHostConfig;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::ptr::null_mut;
use support::{MockDoc, mock_doc};

/// Counts the bytes that each thread has: what another test frees or takes does not matter.
struct CountBytes;
thread_local! {
    static BYTES: Cell<isize> = const { Cell::new(0) };
}
#[global_allocator]
static ALLOCATOR: CountBytes = CountBytes;

fn count(bytes: isize) {
    // A thread that ends frees memory after its counter is gone.
    let _ = BYTES.try_with(|b| b.set(b.get() + bytes));
}

// SAFETY: both operations forward the original pointer and layout to System.
unsafe impl GlobalAlloc for CountBytes {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        count(layout.size() as isize);
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        count(-(layout.size() as isize));
        System.dealloc(ptr, layout);
    }
}

const CSS: &str = "
.page { padding: 16px; gap: 12px; }
.mine { align-self: flex-end; max-width: 280px; padding: 10px 14px; border-radius: 18px; background-color: #2563eb; }
.mine-text { font-size: 15px; line-height: 22px; color: #ffffff; }
.answer { gap: 8px; }
.p { font-size: 15px; line-height: 22px; color: #18181b; }
.strong { font-weight: 700; }
.em { font-style: italic; }
.code { font-family: monospace; font-size: 13px; background-color: #f4f4f5; border-radius: 4px; padding: 1px 5px; }
.link { color: #2563eb; text-decoration: underline; }
.list { padding-left: 20px; }
.block { border-radius: 8px; border: 1px solid #e4e4e7; background-color: #fafafa; }
.block-head { flex-direction: row; justify-content: space-between; padding: 6px 12px; }
.lang { font-size: 12px; color: #71717a; }
.across { flex-direction: row; overflow-x: auto; }
.block-text { padding: 12px; font-family: monospace; font-size: 13px; line-height: 19px; color: #18181b; }
.row { flex-direction: row; align-items: center; gap: 12px; padding: 12px; border-radius: 12px; border: 1px solid #e4e4e7;
  background-color: #ffffff; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12); }
.thumb { width: 56px; height: 56px; border-radius: 8px; }
.names { flex: 1; min-width: 0; }
.title { font-size: 16px; font-weight: 600; color: #18181b; }
.note { font-size: 13px; line-height: 18px; color: #71717a; }
.price { font-size: 15px; font-weight: 600; color: #18181b; }
";

const CODE: &str = "export function total(items: Item[]) {\n  let sum = 0;\n  for (const item of items) {\n    \
    if (item.hidden) continue;\n    sum += item.price * item.count;\n  }\n  return sum;\n}\n\n\
    console.log(total(cart));";

struct Page<'a> {
    doc: &'a mut MockDoc,
    held: &'a mut Vec<*mut Node>,
}

impl Page<'_> {
    unsafe fn add(&mut self, parent: *mut Node, kind: Tag, class: &str) -> *mut Node {
        let node = self.doc.create_node(kind);
        self.held.push(node);
        if !class.is_empty() {
            self.doc.set_class_list(node, class);
        }
        if !parent.is_null() {
            self.doc.insert_node(parent, node, null_mut());
        }
        node
    }
    unsafe fn text(&mut self, parent: *mut Node, class: &str, text: &str) -> *mut Node {
        let node = self.add(parent, Tag::Text, class);
        self.doc.set_text(node, text);
        node
    }
    /// A text of several styled runs. Its plain runs are nodes without a class.
    unsafe fn runs(&mut self, parent: *mut Node, role: &str, runs: &[(&str, &str)]) {
        let p = self.add(parent, Tag::Text, "p");
        self.doc.set_attr(p, "role", Some(role));
        for (class, text) in runs {
            let run = self.text(p, class, text);
            if *class == "link" {
                self.doc.set_attr(run, "role", Some("link"));
            }
        }
    }
}

/// One question and one answer.
unsafe fn message(page: &mut Page, top: *mut Node, i: usize) {
    let mine = page.add(top, Tag::View, "mine");
    page.text(mine, "mine-text", &format!("Question {i}: why does the total of my cart include the hidden items?"));
    let answer = page.add(top, Tag::View, "answer");
    page.runs(
        answer,
        "paragraph",
        &[
            ("", "The loop adds "),
            ("strong", "every item"),
            ("", ", also those with "),
            ("code", "hidden"),
            ("", " set. Skip them before the sum, as the "),
            ("link", "guide for lists"),
            ("", " shows. The change is small and touches "),
            ("em", "only one"),
            ("", " function."),
        ],
    );
    let list = page.add(answer, Tag::View, "list");
    page.doc.set_attr(list, "role", Some("list"));
    for (name, rest) in [("cart.ts", " skips the hidden items"), ("cart.test.ts", " has a case for them")] {
        page.runs(list, "listitem", &[("", "\u{2022} "), ("code", name), ("", rest)]);
    }
    let block = page.add(answer, Tag::View, "block");
    let head = page.add(block, Tag::View, "block-head");
    page.text(head, "lang", "typescript");
    let copy = page.text(head, "lang", "Copy");
    page.doc.set_attr(copy, "role", Some("button"));
    let scroll = page.add(block, Tag::ScrollView, "across");
    page.text(scroll, "block-text", CODE);
    page.text(answer, "p", "Run the tests again after the change.");
}

/// A row with an image, a border and a shadow.
unsafe fn row(page: &mut Page, top: *mut Node, i: usize) {
    let row = page.add(top, Tag::View, "row");
    page.doc.set_attr(row, "role", Some("button"));
    page.doc.set_attr(row, "aria-label", Some(&format!("Product {i}")));
    let image = page.add(row, Tag::Image, "thumb");
    page.doc.set_image_source(image, &format!("https://images.example.com/products/{i}/thumb.webp"));
    page.doc.set_attr(image, "alt", Some("Photo of the product"));
    page.doc.set_intrinsic_size(image, 112., 112.);
    let names = page.add(row, Tag::View, "names");
    page.text(names, "title", &format!("Product {i}"));
    page.text(names, "note", "In stock, arrives tomorrow");
    page.text(row, "price", "$24.00");
}

type Part = unsafe fn(&mut Page, *mut Node, usize);

unsafe fn open(doc: &mut MockDoc, held: &mut Vec<*mut Node>, parts: usize, part: Part) -> *mut Node {
    let mut page = Page { doc, held };
    let top = page.add(null_mut(), Tag::View, "page");
    for i in 0..parts {
        part(&mut page, top, i);
    }
    let root = doc.root;
    doc.insert_node(root, top, null_mut());
    doc.commit(390., 844.);
    top
}

unsafe fn measure(name: &str, parts: usize, part: Part) {
    let mut doc = mock_doc();
    doc.styled_measure =
        Some(|_, _, text, size, _, _, _, _, _, _| Some((text.chars().count() as f32 * size * 0.5, size * 1.25)));
    doc.load_stylesheet(CSS);
    let mut held = Vec::with_capacity(200 * parts);
    // Tables and caches that stay with the document grow for the first pages.
    for _ in 0..2 {
        let top = open(&mut doc, &mut held, parts, part);
        doc.remove_node(doc.root, top);
        held.drain(..).for_each(|n| Doc::release_node_async(n));
        doc.commit(390., 844.);
        doc.host = MockHostConfig::new();
    }
    assert_eq!(doc.live_nodes, 1);

    let empty = BYTES.get();
    let bytes = |doc: &mut MockDoc| {
        // What the recording host wrote down is not measured.
        doc.host = MockHostConfig::new();
        BYTES.get() - empty
    };
    let top = open(&mut doc, &mut held, parts, part);
    let nodes = held.len();
    let shown = bytes(&mut doc);
    doc.remove_node(doc.root, top);
    doc.commit(390., 844.);
    let removed = bytes(&mut doc);
    held.drain(..).for_each(|n| Doc::release_node_async(n));
    doc.commit(390., 844.);
    let released = bytes(&mut doc);

    let own = (nodes * size_of::<Node>()) as isize;
    println!(
        "{name}: {parts} parts, {nodes} nodes of {} bytes ({} computed style) = {own} bytes. Shown {shown}, removed and held {removed}, released {released}. The nodes themselves are {:.1} % of the shown page, {:.1} % of the removed one",
        size_of::<Node>(),
        size_of::<StyleComputed>(),
        100. * own as f64 / shown as f64,
        100. * own as f64 / removed as f64,
    );
    assert!(shown > own, "SETUP: {shown} bytes for {own} of nodes");
    let tables = (nodes * 2 * size_of::<usize>()) as isize;
    assert!(released <= tables, "SETUP: {released} bytes stay after the release");
}

#[test]
fn a_chat_page() {
    unsafe { measure("chat page", 25, message) }
}

#[test]
fn a_list_of_rows() {
    unsafe { measure("list rows", 50, row) }
}
