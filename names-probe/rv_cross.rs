//! Real crossings from Rust to Java for new words in labels of a fixed size: `set_text` for each, then the commit of the JNI host.
use bake_core::{doc::Doc, tags::Tag};
use bakenative::batch::{AndroidHostBridge, AndroidViewId, RecordingAndroidSink, SinkEvent};

#[test]
fn rv_cross() {
    unsafe {
        for (rows, field_first) in [(1usize, false), (10, false), (10, true), (1000, false), (5000, false), (5000, true)] {
            let mut doc = Doc::new_with_host(AndroidHostBridge::new(RecordingAndroidSink::default()), AndroidViewId::ROOT);
            doc.set_stylesheet("app.css", ".fixed { width: 200px; height: 20px }");
            let root = doc.root;
            let mut add = |doc: &mut Doc<AndroidHostBridge<RecordingAndroidSink>>, tag, id: Option<String>, label: Option<String>| {
                let node = doc.create_node(tag);
                if let Some(id) = &id { doc.set_attr(node, "id", Some(id)); }
                if let Some(id) = &label { doc.set_attr(node, "for", Some(id)); }
                if tag == Tag::Text { doc.set_class_list(node, "fixed"); doc.set_text(node, "Name"); }
                doc.insert_node(root, node, std::ptr::null_mut());
                node
            };
            let mut labels = Vec::new();
            for at in 0..rows {
                if field_first { add(&mut doc, Tag::TextInput, Some(format!("f{at}")), None); }
                labels.push(add(&mut doc, Tag::Text, None, Some(format!("f{at}"))));
                if !field_first { add(&mut doc, Tag::TextInput, Some(format!("f{at}")), None); }
            }
            let alone = add(&mut doc, Tag::Text, None, Some("none".into()));
            let plain = add(&mut doc, Tag::Text, None, None);
            doc.host.begin_commit();
            doc.commit(320.0, 480.0);
            for (what, texts, words) in [
                ("one label", &labels[..1], "One"),
                ("ten labels", &labels[..rows.min(10)], "Two"),
                ("all labels", &labels[..], "Three"),
                ("the same words", &labels[..], "Three"),
                ("a label without a field", &[alone][..], "One"),
                ("no label", &[plain][..], "One"),
            ] {
                doc.host.sink.events.clear();
                for &text in texts { _ = doc.set_text(text, words); }
                let before = doc.host.sink.events.len();
                doc.host.begin_commit();
                doc.commit(320.0, 480.0);
                let (mut flushes, mut ops, mut bytes, mut measures, mut others) = (0, 0, 0, 0, 0);
                for event in &doc.host.sink.events {
                    match event {
                        SinkEvent::Flush(batch) => { flushes += 1; ops += batch.ops.len(); bytes += batch.ops.len() + 4 * batch.ints.len(); }
                        SinkEvent::MeasureText => measures += 1,
                        _ => others += 1,
                    }
                }
                println!("CROSS rows {rows}, fields first {field_first}, {what} ({} texts): batches {flushes}, before the commit {before}, operations in them {ops}, bytes of operations and ints {bytes}, measures {measures}, others {others}", texts.len());
            }
        }
    }
}
