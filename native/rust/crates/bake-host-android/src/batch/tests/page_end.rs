//! What crosses to Java when animations move the end of the page.
#![allow(unsafe_op_in_unsafe_fn)]
use super::super::{AndroidHostBridge, AndroidViewId, RecordingAndroidSink, decode_packed_batch};
use bake_core::{doc::Doc, tags::Tag};
use bake_host::HostCall;

/// The frame in which animations end crosses to Java once, also when they move the end of the page: its new height is in
/// the batch with the last transforms. Where the end stays, the page is not in it.
#[test]
fn the_end_of_the_page_after_animations_is_in_the_batch_of_their_last_frame() {
    for (to, height) in [(10., None), (900., Some(1200.))] {
        unsafe {
            let mut doc = Doc::new_with_host(AndroidHostBridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT);
            doc.load_stylesheet(&format!(
                "body {{ margin: 0 }} .b {{ width: 50px; height: 100px; transition: transform 100ms linear }} .on {{ transform: translateY({to}px) }}"
            ));
            let boxes = [0; 3].map(|_| {
                let node = doc.create_node(Tag::View);
                doc.set_class_list(node, "b");
                doc.insert_node(doc.root, node, std::ptr::null_mut());
                node
            });
            doc.commit(320., 480.);
            boxes.iter().for_each(|&node| doc.set_class_list(node, "b on"));
            doc.commit(320., 480.);
            doc.tick_motion_and_flush(0.);
            doc.tick_motion_and_flush(50.);
            doc.host.sink.batches.clear();
            doc.host.sink.events.clear();
            doc.tick_motion_and_flush(100.);
            assert!(doc.motion.active_nodes().is_empty());
            assert_eq!(doc.host.sink.events.len(), 1, "{:?}", doc.host.sink.events);
            let heights = decode_packed_batch(&doc.host.sink.batches[0]).into_iter().filter_map(|op| match op {
                HostCall::SetPageHeight { height, .. } => Some(height),
                _ => None,
            });
            assert_eq!(heights.collect::<Vec<_>>(), Vec::from_iter(height));
        }
    }
}
