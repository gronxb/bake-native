//! A scroll behind other changes waits for the commit that JavaScript schedules when `scroll_to` returns true. That
//! commit puts it into its one batch, behind the new rows, limited by the new content.
#![allow(unsafe_op_in_unsafe_fn)]
use super::{AndroidHostBridge, AndroidViewId, RecordingAndroidSink, decode_packed_batch};
use bake_core::{doc::Doc, node::Node, tags::Tag};
use bake_host::{HostCall as Op, MockViewId};
use std::ptr::null_mut;

type Android = AndroidHostBridge<RecordingAndroidSink>;

unsafe fn append(doc: &mut Doc<Android>, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    let node = doc.create_node(tag);
    doc.set_attr(node, "style", Some(style));
    doc.insert_node(parent, node, null_mut());
    node
}

unsafe fn add_rows(doc: &mut Doc<Android>, scroll: *mut Node, count: usize) {
    for _ in 0..count {
        append(doc, scroll, Tag::View, "height:50px;flex-shrink:0");
    }
}

unsafe fn scroll_view(doc: &mut Doc<Android>, rows: usize) -> *mut Node {
    let root = doc.root;
    let style = "overflow:scroll;height:150px;flex-shrink:0";
    let scroll = append(doc, root, Tag::ScrollView, style);
    add_rows(doc, scroll, rows);
    scroll
}

fn android() -> Box<Doc<Android>> {
    Doc::new_with_host(
        Android::new(RecordingAndroidSink::default()),
        AndroidViewId::ROOT,
    )
}

/// Asks for a scroll far past the end, then runs the scheduled commit. The scroll must reach `y` in its one batch.
unsafe fn scroll_waits_for_the_commit(doc: &mut Doc<Android>, scroll: *mut Node, y: f32) {
    doc.host.sink.batches.clear();
    assert!(doc.scroll_to(scroll, 0., 9999., false), "the scroll waits");
    assert!(
        doc.host.sink.batches.is_empty(),
        "nothing before the commit"
    );
    doc.commit(320., 480.);
    let batches = std::mem::take(&mut doc.host.sink.batches);
    assert_eq!(batches.len(), 1);
    let ops = decode_packed_batch(&batches[0]);
    let wanted = Op::SetScrollTo {
        view: MockViewId((*scroll).view.addr()),
        x: 0.,
        y,
        animated: false,
    };
    let scrolls = ops
        .iter()
        .filter(|op| matches!(op, Op::SetScrollTo { .. }))
        .collect::<Vec<_>>();
    assert_eq!(scrolls, [&wanted]);
    let place = ops.iter().position(|op| *op == wanted);
    let last_row = ops
        .iter()
        .rposition(|op| matches!(op, Op::InsertChild { .. } | Op::SetFrame { .. }));
    assert!(last_row.is_some() && place > last_row, "{ops:?}");
}

#[test]
fn a_scroll_after_new_rows_is_in_the_batch_of_the_commit() {
    unsafe {
        let mut doc = android();
        let scroll = scroll_view(&mut doc, 6);
        doc.commit(320., 480.);
        add_rows(&mut doc, scroll, 4);
        scroll_waits_for_the_commit(&mut doc, scroll, 350.);
    }
}

#[test]
fn a_scroll_of_a_new_scroll_view_is_in_the_batch_of_the_commit() {
    unsafe {
        let mut doc = android();
        let scroll = scroll_view(&mut doc, 10);
        scroll_waits_for_the_commit(&mut doc, scroll, 350.);
    }
}

/// The other half: with nothing waiting, JavaScript schedules no commit, so the scroll is sent at the call.
#[test]
fn a_scroll_with_nothing_waiting_is_sent_at_the_call() {
    unsafe {
        let mut doc = android();
        let scroll = scroll_view(&mut doc, 6);
        doc.commit(320., 480.);
        doc.host.sink.batches.clear();
        assert!(!doc.scroll_to(scroll, 0., 9999., false));
        assert_eq!(doc.host.sink.batches.len(), 1);
        assert!(matches!(
            &decode_packed_batch(&doc.host.sink.batches[0])[..],
            [Op::SetScrollTo { y: 150., .. }]
        ));
    }
}
