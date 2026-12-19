//! A `<table>`'s roles and names, as in Chromium: the table named by its first `<caption>`
//! child (HTML-AAM), its rows unnamed, its cells and column headers named from their contents.
//! Expected roles and names come from Chromium 159's accessibility tree (CDP
//! `Accessibility.getFullAXTree` through Playwright) of the same markup:
//!
//! ```html
//! <table><caption>A list of invoices.</caption>
//!   <thead><tr><th>Invoice</th><th><span>Status</span></th></tr></thead>
//!   <tbody><tr><td>INV001</td><td><span>Paid</span> <b>now</b></td></tr></tbody>
//!   <tfoot><tr><td>Total</td><td></td></tr></tfoot></table>
//! ```
//!
//! table "A list of invoices.", columnheader "Invoice", columnheader "Status", row "",
//! cell "INV001", cell "Paid now", cell "Total", cell "".
#![allow(unsafe_op_in_unsafe_fn)]

use bake_core::a11y::{AxNodeSnapshot, AxRole};
mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;

fn tag(name: &str) -> Tag {
    Tag::from_name(name).unwrap_or_else(|| panic!("the core has a <{name}> tag"))
}

fn new_doc() -> Box<Doc> {
    let mut doc = mock_doc();
    unsafe { doc.load_stylesheet(".none { display: none; }") };
    doc
}

unsafe fn el(doc: &mut Doc, parent: *mut Node, tag: Tag, attrs: &[(&str, &str)], text: Option<&str>) -> *mut Node {
    let n = doc.create_node(tag);
    for (k, v) in attrs {
        doc.set_attr(n, k, Some(v));
    }
    if let Some(t) = text {
        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, t);
        doc.insert_node(n, txt, std::ptr::null_mut());
    }
    doc.insert_node(parent, n, std::ptr::null_mut());
    n
}

fn find<'a>(n: &'a AxNodeSnapshot, key: u64) -> Option<&'a AxNodeSnapshot> {
    if n.node_key == key {
        return Some(n);
    }
    n.children.iter().find_map(|c| find(c, key))
}

/// (applied role, applied name, snapshot role, snapshot name) of `node`.
unsafe fn ax(doc: &Doc, node: *mut Node) -> (Option<u8>, String, Option<AxRole>, String) {
    let applied = (*node).applied.a11y.as_ref();
    let snap = doc.a11y_snapshot().expect("snapshot");
    let key = (node as usize as u64) & 0x0000_FFFF_FFFF_FFFF;
    let s = find(&snap, key);
    (
        applied.map(|a| a.role),
        applied.map(|a| a.label.clone()).unwrap_or_default(),
        s.map(|s| s.role),
        s.map(|s| s.label.clone()).unwrap_or_else(|| "<not in tree>".into()),
    )
}

#[track_caller]
unsafe fn assert_ax(doc: &Doc, node: *mut Node, role: AxRole, name: &str) {
    assert_eq!(ax(doc, node), (Some(role as u8), name.to_owned(), Some(role), name.to_owned()));
}

#[test]
fn a_table_is_named_by_its_caption_and_its_cells_by_their_contents() {
    let mut doc = new_doc();
    unsafe {
        let root = doc.root;
        let table = el(&mut doc, root, tag("table"), &[], None);
        let caption = el(&mut doc, table, tag("caption"), &[], Some("A list of invoices."));
        let thead = el(&mut doc, table, tag("thead"), &[], None);
        let hr = el(&mut doc, thead, Tag::Tr, &[], None);
        let invoice = el(&mut doc, hr, Tag::Th, &[], Some("Invoice"));
        let status = el(&mut doc, hr, Tag::Th, &[], None);
        el(&mut doc, status, Tag::Span, &[], Some("Status"));
        let tbody = el(&mut doc, table, tag("tbody"), &[], None);
        let row = el(&mut doc, tbody, Tag::Tr, &[], None);
        let inv = el(&mut doc, row, Tag::Td, &[], Some("INV001"));
        let paid = el(&mut doc, row, Tag::Td, &[], None);
        el(&mut doc, paid, Tag::Span, &[], Some("Paid"));
        el(&mut doc, paid, Tag::Strong, &[], Some(" now"));
        let tfoot = el(&mut doc, table, tag("tfoot"), &[], None);
        let fr = el(&mut doc, tfoot, Tag::Tr, &[], None);
        let total = el(&mut doc, fr, Tag::Td, &[], Some("Total"));
        let empty = el(&mut doc, fr, Tag::Td, &[], None);
        doc.commit(400.0, 600.0);

        assert_ax(&doc, table, AxRole::Table, "A list of invoices.");
        assert_ax(&doc, invoice, AxRole::ColumnHeader, "Invoice");
        assert_ax(&doc, status, AxRole::ColumnHeader, "Status");
        assert_ax(&doc, row, AxRole::Row, "");
        assert_ax(&doc, inv, AxRole::Cell, "INV001");
        assert_ax(&doc, paid, AxRole::Cell, "Paid now");
        assert_ax(&doc, total, AxRole::Cell, "Total");
        assert_ax(&doc, empty, AxRole::Cell, "");

        // A caption that changes renames its table; without one the table has no name.
        let text = (&(*caption).children)[0];
        doc.set_text(text, "Invoices");
        doc.commit(400.0, 600.0);
        assert_ax(&doc, table, AxRole::Table, "Invoices");
        doc.remove_node(table, caption);
        doc.commit(400.0, 600.0);
        assert_ax(&doc, table, AxRole::Table, "");
    }
}
