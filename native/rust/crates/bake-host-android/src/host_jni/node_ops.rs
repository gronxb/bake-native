//! What Kotlin asks about one node, by the ID that its handlers were bound with. No JNI here, so
//! the tests below run the code of the app, also as a 32-bit program without an app.
use super::encode::select_scroll_limit;
use bake_core::{doc::DocCore, node::Node};
use jni::sys::{jint, jlong};

/// The live node with this ID, or null. The ID of a removed node finds nothing, also after its
/// slot is used again.
pub(super) unsafe fn live_node(doc: &DocCore, id: jlong) -> *mut Node {
    doc.node_by_id(id as u64)
}

pub(super) unsafe fn scroll_limit(doc: &DocCore, id: jlong, horizontal: bool) -> f32 {
    let node = live_node(doc, id);
    if node.is_null() {
        return 0.0;
    }
    let (_, (x, y)) = doc.node_scroll_metrics(node);
    select_scroll_limit(x, y, horizontal)
}

pub(super) unsafe fn set_scroll_offset(doc: &mut DocCore, id: jlong, x: f32, y: f32) {
    let node = live_node(doc, id);
    if !node.is_null() {
        doc.set_scroll_offset(node, x, y);
    }
}

/// Binds the list's child at `slot` to `row`. A negative row unbinds it.
pub(super) unsafe fn set_list_slot_row(doc: &mut DocCore, list: jlong, slot: jint, row: jint) {
    let list = live_node(doc, list);
    if list.is_null() {
        return;
    }
    if let Some(&child) = usize::try_from(slot)
        .ok()
        .and_then(|i| (&(*list).children).get(i))
    {
        doc.set_list_slot_row(child, u32::try_from(row).ok());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::batch::{AndroidHostBridge, AndroidViewId, RecordingAndroidSink};
    use bake_core::{
        doc::Doc,
        node::ListSlotBinding,
        style_keys::{HANDLER_POINTER, HANDLER_PRESS, StyleKey, UNIT_POINT},
        tags::Tag,
    };
    use std::ptr::null_mut;

    type Document = Box<Doc<AndroidHostBridge<RecordingAndroidSink>>>;

    unsafe fn mount(doc: &mut Document, kind: Tag) -> *mut Node {
        let node = doc.create_baked_node(kind);
        doc.set_style(node, StyleKey::Height, 50., UNIT_POINT);
        let root = doc.root;
        doc.insert_node(root, node, null_mut());
        let child = doc.create_baked_node(Tag::View);
        doc.set_style(child, StyleKey::Height, 200., UNIT_POINT);
        doc.set_style(child, StyleKey::FlexShrink, 0., UNIT_POINT);
        doc.insert_node(node, child, null_mut());
        doc.commit(320., 480.);
        node
    }

    /// Binds a handler and returns the node ID as Kotlin reads it from the batch: two 32-bit
    /// words, the lower one first. The record is the last one of the batch; a node with a press
    /// handler gets a paint record before it.
    unsafe fn bound_id(doc: &mut Document, node: *mut Node) -> jlong {
        doc.set_handlers(node, (*node).handlers ^ HANDLER_POINTER);
        doc.commit(320., 480.);
        let batch = doc.host.sink.batches.last().expect("a batch");
        assert_eq!(batch.ops.last(), Some(&16), "SET_HANDLERS is the last");
        let &[_, _, low, high, mask] = batch.ints.last_chunk().expect("view, node ID, mask");
        assert_eq!(mask as u32, (*node).handlers);
        i64::from(high) << 32 | i64::from(low as u32)
    }

    /// The lower 32 bits are the slot, the upper 32 bits its generation.
    fn assert_same_slot_new_generation(id: u64, old_id: u64) {
        assert_eq!(id as u32, old_id as u32, "the slot is used again");
        assert_ne!(id >> 32, old_id >> 32, "with a new generation");
    }

    /// A document where a node of this kind was replaced: the new node uses the old one's slot.
    /// Returns the new node, its ID and the old ID.
    ///
    /// The slot is checked on the IDs of the engine, not on those of the batch. A batch that cuts
    /// its IDs then fails in the test of each path and not here.
    unsafe fn replaced(kind: Tag) -> (Document, *mut Node, jlong, jlong) {
        let mut doc = Doc::new_with_host(
            AndroidHostBridge::new(RecordingAndroidSink::default()),
            AndroidViewId::ROOT,
        );
        let old = mount(&mut doc, kind);
        let old_id = bound_id(&mut doc, old);
        let old_layout_id = u64::from((*old).layout_id);
        let root = doc.root;
        doc.remove_node(root, old);
        doc.commit(320., 480.);
        let node = mount(&mut doc, kind);
        let id = bound_id(&mut doc, node);
        assert_same_slot_new_generation(u64::from((*node).layout_id), old_layout_id);
        (doc, node, id, old_id)
    }

    #[test]
    fn a_press_finds_its_node_and_never_the_replacement() {
        unsafe {
            let (mut doc, node, _, old_id) = replaced(Tag::View);
            doc.set_handlers(node, HANDLER_PRESS);
            doc.commit(320., 480.);
            let id = bound_id(&mut doc, node);
            assert_eq!(live_node(&doc, id), node);
            assert_same_slot_new_generation(id as u64, old_id as u64);
            assert!(live_node(&doc, old_id).is_null());
            assert!(live_node(&doc, 0).is_null());
        }
    }

    #[test]
    fn a_scroll_offset_reaches_its_node_only() {
        unsafe {
            let (mut doc, node, id, old_id) = replaced(Tag::ScrollView);
            set_scroll_offset(&mut doc, id, 0., 40.);
            assert_eq!(((*node).scroll_x, (*node).scroll_y), (0., 40.));
            set_scroll_offset(&mut doc, old_id, 0., 90.);
            assert_eq!((*node).scroll_y, 40.);
        }
    }

    #[test]
    fn scroll_options_rebind_with_a_stable_mask_and_clear_on_removal() {
        use crate::batch::{DecodedBatchOp as Op, decode_packed_batch};
        unsafe {
            let (mut doc, node, id, old_id) = replaced(Tag::ScrollView);
            assert!(live_node(&doc, old_id).is_null());
            let mask = (*node).handlers;
            doc.set_attr(node, "data-bake-paging", Some("true"));
            doc.set_attr(node, "data-bake-scroll-drag", Some("true"));
            for value in ["72.5", "84", "NaN", "inf", "-30", "0", ""] {
                doc.set_attr(node, "data-bake-snap-interval", Some(value));
                doc.commit(320., 480.);
                let ops = decode_packed_batch(doc.host.sink.batches.last().unwrap());
                let want = match value { "72.5" => 72.5, "84" => 84., _ => 0. };
                assert!(ops.iter().any(|op| matches!(op, Op::SetScrollHandlers {
                    node_id, mask: m, interval, paging: true, events: true, ..
                } if node_id.bits() == id as u64 && *m == mask && *interval == want)));
            }
            doc.set_attr(node, "data-bake-paging", None);
            doc.set_attr(node, "data-bake-scroll-drag", Some("false"));
            doc.commit(320., 480.);
            let ops = decode_packed_batch(doc.host.sink.batches.last().unwrap());
            assert!(ops.iter().any(|op| matches!(op, Op::SetHandlers { node_id, mask: m, .. }
                if node_id.bits() == id as u64 && *m == mask)));
        }
    }

    #[test]
    fn a_scroll_limit_is_the_hidden_part_of_the_content() {
        unsafe {
            let (doc, _, id, old_id) = replaced(Tag::ScrollView);
            assert_eq!(scroll_limit(&doc, id, false), 150.);
            assert_eq!(scroll_limit(&doc, id, true), 0.);
            assert_eq!(scroll_limit(&doc, old_id, false), 0.);
        }
    }

    #[test]
    fn a_list_slot_gets_its_row() {
        unsafe {
            let (mut doc, list, id, old_id) = replaced(Tag::List);
            let slot = (&(*list).children)[0];
            let bound = ListSlotBinding::Bound {
                row: 7,
                offset: None,
            };
            set_list_slot_row(&mut doc, id, 0, 7);
            assert_eq!((*slot).list_slot_binding, bound);
            set_list_slot_row(&mut doc, old_id, 0, 9);
            set_list_slot_row(&mut doc, id, 1, 9);
            set_list_slot_row(&mut doc, id, -1, 9);
            assert_eq!((*slot).list_slot_binding, bound);
            set_list_slot_row(&mut doc, id, 0, -1);
            assert_eq!((*slot).list_slot_binding, ListSlotBinding::Unbound);
        }
    }
}
