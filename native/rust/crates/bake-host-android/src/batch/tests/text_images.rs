//! An image in a line of text. An Android text view holds no children, so a text with an image gets a view of another
//! type (`CUSTOM_TYPE_TEXT_WITH_IMAGES`), and a text without one keeps the view and the host calls it had.
use super::*;
use crate::batch::decode_packed_batch;
use bake_core::{doc::Doc, node::Node, tags::Tag};
use std::{collections::HashMap, ptr::null_mut};

/// `CUSTOM_TYPE_TEXT_WITH_IMAGES`. A new number needs a new Kotlin host.
const WITH_IMAGES: u32 = 19;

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

/// Who holds which view, as Kotlin has it after the calls.
#[derive(Default)]
struct Views {
    types: HashMap<MockViewId, (HostNodeKind, u32)>,
    parents: HashMap<MockViewId, MockViewId>,
}

impl Views {
    fn apply(&mut self, calls: &[HostCall]) {
        for call in calls {
            match call {
                HostCall::CreateView { kind, custom_type, returned } => {
                    self.types.insert(*returned, (*kind, *custom_type));
                }
                HostCall::InsertChild { parent, child, .. } => {
                    self.parents.insert(*child, *parent);
                }
                HostCall::RemoveChild { parent, child } => {
                    assert_eq!(self.parents.remove(child), Some(*parent), "{child:?} is a child of its old view");
                }
                HostCall::ReleaseView { view } => {
                    assert!(self.types.remove(view).is_some(), "{view:?} is released once");
                    assert_eq!(self.parents.get(view), None, "{view:?} is still on the screen");
                    assert!(!self.parents.values().any(|p| p == view), "{view:?} still holds a view");
                }
                _ => {}
            }
        }
    }

    fn texts(&self) -> Vec<(MockViewId, u32)> {
        self.types.iter().filter(|(_, t)| t.0 == HostNodeKind::Text).map(|(v, t)| (*v, t.1)).collect()
    }
}

unsafe fn id(node: *mut Node) -> MockViewId {
    MockViewId(unsafe { (*node).view.addr() })
}

#[test]
fn a_text_that_gets_or_loses_its_image_changes_its_view_and_frees_the_old_one() {
    unsafe {
        for (in_link, in_list) in [(false, false), (true, false), (false, true), (true, true)] {
            let case = format!("in a link: {in_link}, in a list: {in_list}");
            let mut doc = android();
            let line = line(&mut doc, in_list);
            let mut views = Views::default();
            views.apply(&sent(&mut doc));
            let plain = id(line.line);
            assert_eq!(views.texts(), [(plain, 0)], "{case}: without an image");

            let icon = doc.create_node(Tag::Image);
            doc.set_attr(icon, "style", Some("width:16px;height:16px"));
            let (parent, before) = if in_link { (line.link, line.label) } else { (line.line, line.link) };
            doc.insert_node(parent, icon, before);
            doc.commit(320., 480.);
            views.apply(&sent(&mut doc));
            let holder = id(line.line);
            assert_ne!(holder, plain, "{case}: the view of a plain text holds no image");
            assert_eq!(views.texts(), [(holder, WITH_IMAGES)], "{case}: with an image");
            assert_eq!(views.parents.get(&id(icon)), Some(&holder), "{case}");
            assert!(views.parents.contains_key(&holder), "{case}: the new view is on the screen");

            // A second image and a hidden first one leave the view as it is.
            let second = doc.create_node(Tag::Image);
            doc.set_attr(second, "style", Some("width:16px;height:16px"));
            doc.insert_node(line.line, second, null_mut());
            doc.set_attr(icon, "style", Some("display:none"));
            doc.commit(320., 480.);
            views.apply(&sent(&mut doc));
            assert_eq!(views.texts(), [(holder, WITH_IMAGES)], "{case}: with another image");

            doc.remove_node(line.line, second);
            doc.commit(320., 480.);
            views.apply(&sent(&mut doc));
            let last = id(line.line);
            assert_eq!(views.texts(), [(last, 0)], "{case}: with no image on the screen");
            assert!(views.parents.contains_key(&last), "{case}: the last view is on the screen");
        }
    }
}

/// Kotlin applies one batch in one call on the main thread, so no frame lies inside it. The batch that takes the old
/// view of a text away brings the new one, complete and on the screen. So no frame lacks the text or its image.
#[test]
fn a_text_changes_its_view_in_one_batch_that_ends_with_all_of_it_on_the_screen() {
    unsafe {
        for in_list in [false, true] {
            let mut doc = android();
            let line = line(&mut doc, in_list);
            let mut views = Views::default();
            views.apply(&sent(&mut doc));
            let icon = doc.create_node(Tag::Image);
            doc.set_attr(icon, "style", Some("width:16px;height:16px"));
            doc.set_image_source(icon, "visa.png");
            for with_image in [true, false] {
                let case = format!("in a list: {in_list}, with an image: {with_image}");
                let old = id(line.line);
                let place = views.parents[&old];
                if with_image {
                    doc.insert_node(line.line, icon, line.link);
                } else {
                    doc.remove_node(line.line, icon);
                }
                doc.commit(320., 480.);
                assert_eq!(doc.host.sink.batches.len(), 1, "{case}: one batch");
                let calls = sent(&mut doc);
                views.apply(&calls);
                let new = id(line.line);
                assert_ne!(new, old, "{case}");
                assert!(!views.types.contains_key(&old), "{case}: the old view is gone");
                assert_eq!(views.parents.get(&new), Some(&place), "{case}: the new view is where the old one was");
                let has = |what: &str, call: &dyn Fn(&HostCall) -> bool| {
                    assert!(calls.iter().any(call), "{case}: {what} is missing in {calls:?}");
                };
                has("the text", &|c| matches!(c, HostCall::SetText { view, runs } if *view == new && !runs.runs.is_empty()));
                has("the frame of the text", &|c| matches!(c, HostCall::SetFrame { view, frame } if *view == new && frame.w > 0.));
                if with_image {
                    let image = id(icon);
                    assert_eq!(views.parents.get(&image), Some(&new), "{case}");
                    has("the picture", &|c| matches!(c, HostCall::SetImage { view, .. } if *view == image));
                    has("the frame of the image", &|c| matches!(c, HostCall::SetFrame { view, frame } if *view == image && frame.w == 16.));
                }
            }
        }
    }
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
            // Only a removal that the same commit answers with an insertion of this child under this parent is a move.
            let all = calls.clone();
            let mut at = 0;
            let is_same = |op: &HostCall, parent: MockViewId, child: MockViewId| {
                matches!(op, HostCall::InsertChild { parent: p, child: c, .. } if (*p, *c) == (parent, child))
            };
            let mut faded = Vec::new();
            calls.retain(|op| {
                at += 1;
                match op {
                    HostCall::RemoveChild { parent, child } => !all[at..].iter().any(|later| is_same(later, *parent, *child)),
                    HostCall::SetVisual { view, visual } if !expected.contains(op) => {
                        assert_eq!(Some(*visual), model.host.views[view].visual, "{change}: {view:?}");
                        assert!(!faded.contains(view), "{change}: {view:?} gets two visuals");
                        faded.push(*view);
                        false
                    }
                    _ => true,
                }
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
