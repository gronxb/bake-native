//! An image in a line of text. An Android text view holds no children, so a text with an image gets a view of another
//! type (`CUSTOM_TYPE_TEXT_WITH_IMAGES`), and a text without one keeps the view and the host calls it had.
use super::*;
use crate::batch::decode_packed_batch;
use bake_core::{doc::Doc, node::Node, tags::Tag};
use std::ptr::null_mut;

#[allow(dead_code)]
struct Line {
    line: *mut Node,
    lead: *mut Node,
    link: *mut Node,
    label: *mut Node,
}

unsafe fn put<H: NativeHostConfig>(doc: &mut Doc<H>, parent: *mut Node, tag: Tag, style: &str) -> *mut Node {
    unsafe {
        let node = doc.create_node(tag);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(parent, node, null_mut());
        node
    }
}

/// "Paid " and a link "Visa card" in a row, which can be a row of a `List`.
unsafe fn line<H: NativeHostConfig>(doc: &mut Doc<H>, in_list: bool) -> Line {
    unsafe {
        let mut parent = doc.root;
        if in_list {
            parent = put(doc, parent, Tag::List, "height:200px");
            let cfg = ListConfig { item_count: 1, item_height: 40., ..Default::default() };
            doc.set_list_config(parent, &cfg);
        }
        let row = put(doc, parent, Tag::View, "");
        let line = put(doc, row, Tag::Text, "font-size:16px;line-height:24px");
        let lead = put(doc, line, Tag::Text, "");
        let link = put(doc, line, Tag::Text, "color:#0000ff");
        let label = put(doc, link, Tag::Text, "");
        doc.set_text(lead, "Paid ");
        doc.set_text(label, "Visa card");
        doc.commit(320., 480.);
        Line { line, lead, link, label }
    }
}

fn android() -> Box<Doc<Bridge>> {
    Doc::new_with_host(Bridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT)
}

fn sent(doc: &mut Doc<Bridge>) -> Vec<HostCall> {
    std::mem::take(&mut doc.host.sink.batches).iter().flat_map(decode_packed_batch).collect()
}

/// The reference host has no view of its own for a text with images. A text without one gets the same calls there.
#[test]
fn a_text_without_an_image_costs_the_host_calls_it_did() {
    unsafe {
        let mut android = android();
        let mut model = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        let compare = |android: &mut Doc<Bridge>, model: &mut Doc<MockHostConfig>, change: &str| {
            let mut expected = std::mem::take(&mut model.host.calls);
            expected.retain(|op| !matches!(op, HostCall::MeasureText { .. } | HostCall::OnCommitEnd));
            assert!(!expected.is_empty(), "{change}: nothing to compare");
            let mut calls = sent(android);
            // The reference host keeps the heights of the page in a list of their own.
            let mut heights = Vec::new();
            calls.retain(|op| match op {
                HostCall::SetPageHeight { height, .. } => {
                    heights.push(*height);
                    false
                }
                _ => true,
            });
            let names = |ops: &[HostCall]| -> Vec<String> {
                ops.iter().map(|op| format!("{op:?}").split([' ', '{', '(']).next().unwrap().to_owned()).collect()
            };
            println!("{change}: Android sends {:?}, the reference host records {:?}", names(&calls), names(&expected));
            if change == "opacity" {
                // The calls of `main` before a text could hold images (a89eb4aba, measured with this test).
                assert_eq!(names(&calls), ["RemoveChild", "SetVisual", "SetText", "InsertChild"], "{change}");
            }
            // It records less in two more places. It moves a child without taking it out first, as the sink of a device
            // does (`JniSink`). And it takes a new opacity alone into the view, for which Android sends the visual.
            let all = calls.clone();
            let moved = |parent: MockViewId, child: MockViewId| {
                all.iter().any(|op| matches!(op, HostCall::InsertChild { parent: p, child: c, .. } if (*p, *c) == (parent, child)))
            };
            let mut faded = Vec::new();
            calls.retain(|op| match op {
                HostCall::RemoveChild { parent, child } => !moved(*parent, *child),
                HostCall::SetVisual { view, visual } if !expected.contains(op) => {
                    assert_eq!(Some(*visual), model.host.views[view].visual, "{change}: {view:?}");
                    assert!(!faded.contains(view), "{change}: {view:?} gets two visuals");
                    faded.push(*view);
                    false
                }
                _ => true,
            });
            assert_eq!(faded.len(), usize::from(change == "opacity"), "{change}: the views with a new opacity");
            assert_eq!(calls, expected, "{change}");
            assert_eq!(heights, std::mem::take(&mut model.host.page_heights), "{change}: the height of the page");
        };
        let a = line(&mut android, false);
        let m = line(&mut model, false);
        compare(&mut android, &mut model, "mount");
        for (change, style, text) in [
            ("color", "font-size:16px;line-height:24px;color:#ff0000", "Paid "),
            ("text", "font-size:16px;line-height:24px;color:#ff0000", "Paid by "),
            ("opacity", "font-size:16px;line-height:24px;color:#ff0000;opacity:0.5", "Paid by "),
        ] {
            android.set_attr(a.line, "style", Some(style));
            model.set_attr(m.line, "style", Some(style));
            android.set_text(a.lead, text);
            model.set_text(m.lead, text);
            android.commit(320., 480.);
            model.commit(320., 480.);
            compare(&mut android, &mut model, change);
        }
    }
}
