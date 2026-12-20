//! A spinner (RN `ActivityIndicator`, `bake-spinner`) draws in its CSS `color`, inherited like
//! text: the host gets it as a text view's meta with no text, as a text field gets its text style.
mod support;
use support::mock_doc;
use bake_core::tags::Tag;

#[test]
fn a_spinner_gets_its_own_and_its_inherited_color() {
    let mut doc = mock_doc();
    unsafe {
        doc.load_stylesheet(".page { color: #2563eb; } .red { color: #dc2626; }");
        let page = doc.create_node(Tag::View);
        doc.set_class_list(page, "page");
        doc.insert_node(doc.root, page, std::ptr::null_mut());
        let inherited = doc.create_node(Tag::ActivityIndicator);
        doc.insert_node(page, inherited, std::ptr::null_mut());
        let own = doc.create_node(Tag::ActivityIndicator);
        doc.set_class_list(own, "red");
        doc.insert_node(page, own, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let color = |doc: &support::MockDoc, n: *mut bake_core::node::Node| {
            let runs = doc.host.views[&bake_host::MockViewId((*n).view as usize)].text_runs.as_ref()?;
            assert!(runs.runs[0].text.is_empty(), "a spinner has no text");
            Some(runs.runs[0].argb)
        };
        let text_calls = |doc: &support::MockDoc| doc.host.calls.iter()
            .filter(|c| matches!(c, bake_host::HostCall::SetText { .. })).count();
        assert_eq!(color(&doc, inherited), Some(0xFF25_63EB));
        assert_eq!(color(&doc, own), Some(0xFFDC_2626));

        // An unchanged color is not sent again; a new one is.
        let calls = text_calls(&doc);
        doc.commit(390.0, 844.0);
        assert_eq!(text_calls(&doc), calls);
        doc.set_class_list(own, "");
        doc.commit(390.0, 844.0);
        assert_eq!(color(&doc, own), Some(0xFF25_63EB));
    }
}
