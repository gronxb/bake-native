//! By hand, only with the variant `asked`: a part of a line goes and is freed, a new one gets the same address, and the app asks where it is.
#![allow(unsafe_op_in_unsafe_fn)]
mod support;
use bake_core::{doc::Doc, node::{Node, probe}, tags::Tag};
use std::{ptr::null_mut, sync::atomic::Ordering::Relaxed};
use support::{MockDoc, mock_doc};

const CSS: &str = ".p { position: relative; width: 120px; font-size: 20px; line-height: 20px } .none { display: none }";
unsafe fn add(doc: &mut MockDoc, parent: *mut Node, class: &str, text: &str) -> *mut Node {
    let n = doc.create_node(Tag::Text); doc.set_class_list(n, class); if !text.is_empty() { doc.set_text(n, text); } doc.insert_node(parent, n, null_mut()); n
}
/// Two lines of text; the second part of each starts in the middle of a line and goes on in the next one.
unsafe fn page() -> (Box<MockDoc>, [*mut Node; 2], [*mut Node; 2]) {
    let mut doc = mock_doc(); doc.set_stylesheet("app.css", CSS); let root = doc.root;
    let (mut lines, mut parts) = ([null_mut(); 2], [null_mut(); 2]);
    for i in 0..2 { lines[i] = add(&mut doc, root, "p", ""); add(&mut doc, lines[i], "", "abcdef"); parts[i] = add(&mut doc, lines[i], "", "abc abcdefgh"); }
    doc.commit(300., 400.); (doc, lines, parts)
}
#[test]
fn rv_reuse() { unsafe {
    let (mut tried, mut same) = (0, 0);
    for round in 0..40 { for (what, to, inner, hide) in [("the same line", 0, false, false), ("the other line", 1, false, false), ("in a part of the line", 0, true, false), ("the line is hidden", 0, false, true)] {
        let (mut doc, lines, parts) = page();
        let x = doc.offset_box(parts[0]).offset.x; assert!(x > 0., "SETUP: the part starts in the middle: {x}");
        let (old, serial) = (parts[0] as usize, (*parts[0]).serial);
        assert!(probe::KEYED.lock().unwrap().get(&old) == Some(&serial), "SETUP: the table has the part");
        if hide { doc.set_class_list(lines[0], "p none"); doc.commit(300., 400.); doc.set_class_list(lines[0], "p"); }
        doc.remove_node(lines[0], parts[0]); Doc::release_node_async(parts[0]); doc.drain_release_queue();
        tried += 1;
        let mut others = vec![]; let mut new = null_mut();
        for _ in 0..64 { let n = doc.create_node(Tag::Text); if n as usize == old { new = n; break; } others.push(n); }
        for n in others { Doc::release_node_async(n); }
        if new.is_null() { continue; }
        same += 1;
        let words = if round % 2 == 0 { "abcdefgh" } else { "x" };
        doc.set_text(new, words);
        let first = (&(*lines[0]).children)[0];
        let parent = if inner { let mid = doc.create_node(Tag::Text); doc.insert_node(lines[0], mid, null_mut()); mid } else { lines[to] };
        doc.insert_node(parent, new, if to == 1 { (&(*lines[1]).children)[0] } else if inner || round % 4 < 2 { null_mut() } else { first });
        std::hint::black_box((doc.offset_box(new), doc.offset_box(parts[1]), doc.offset_box(first)));
        doc.commit(300., 400.);
        let now = [new, parts[1], first].map(|n| doc.offset_box(n).offset);
        // A page that restyled everything and read nothing before says the same.
        doc.set_stylesheet("app.css", &format!("{CSS} .q {{ color: red }}")); doc.commit(300., 400.);
        assert_eq!(now, [new, parts[1], first].map(|n| doc.offset_box(n).offset), "{what}");
    } }
    println!("BY HAND parts freed {tried}, a new part at the same address {same}"); probe::print("by hand");
    assert!(same > 0 && probe::STALE.load(Relaxed) == 0 && probe::REUSED[0].load(Relaxed) > 0);
} }
