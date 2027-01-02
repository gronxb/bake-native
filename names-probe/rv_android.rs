
/// A probe: the name rides in the batch of the text.
#[test]
fn rv_a_name_is_in_the_batch_of_its_text() {
    unsafe {
        let mut doc = android();
        let root = doc.root;
        let named = append(&mut doc, root, Tag::View, "");
        doc.set_attr(named, "role", Some("group"));
        doc.set_attr(named, "aria-labelledby", Some("t"));
        let text = append(&mut doc, root, Tag::Text, "width:200px;height:20px");
        doc.set_attr(text, "id", Some("t"));
        doc.set_text(text, "old");
        doc.commit(320., 480.);
        for i in 0..3 {
            doc.host.sink.batches.clear();
            doc.set_text(text, &format!("new {i}"));
            let before = doc.host.sink.batches.len();
            doc.commit(320., 480.);
            let batches = std::mem::take(&mut doc.host.sink.batches);
            let ops = decode_packed_batch(&batches[0]);
            println!("ANDROID batches before the commit {before}, after it {}, {ops:?}", batches.len());
            assert_eq!((before, batches.len(), ops.len()), (0, 1, 2));
        }
    }
}
