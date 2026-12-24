mod support;
use bake_core::tags::Tag;
use std::ptr::null_mut;
use support::mock_doc;

#[test]
fn author_content_box_keeps_scroll_padding_outside_the_specified_height() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".list { box-sizing: content-box; height: 220px; padding: 4px 0; border: 1px solid #ddd; overflow-y: auto }",
        );
        let list = doc.create_node(Tag::View);
        doc.set_class_list(list, "list");
        doc.insert_node(doc.root, list, null_mut());
        doc.commit(390., 800.);
        assert_eq!(doc.node_rect(list).h, 230.);
    }
}

#[test]
fn text_uses_the_sans_stack_an_app_puts_on_the_root_and_keeps_a_system_fallback() {
    unsafe {
        let page = |css: &str| {
            let mut doc = mock_doc();
            doc.load_stylesheet(css);
            let parent = doc.create_node(Tag::View);
            let text = doc.create_node(Tag::Text);
            doc.insert_node(doc.root, parent, null_mut());
            doc.insert_node(parent, text, null_mut());
            doc.commit(390., 800.);
            (doc, text)
        };
        let (_doc, text) = page(":root { font-family: var(--font-sans, system-ui) }");
        assert_eq!(
            (*text)
                .css_computed
                .as_ref()
                .unwrap()
                .font_family
                .as_slice(),
            ["system-ui"]
        );
        let (_doc, text) = page(":root { --font-sans: Geist, sans-serif; font-family: var(--font-sans) }");
        assert_eq!(
            (*text)
                .css_computed
                .as_ref()
                .unwrap()
                .font_family
                .as_slice(),
            ["Geist", "sans-serif"]
        );
    }
}
