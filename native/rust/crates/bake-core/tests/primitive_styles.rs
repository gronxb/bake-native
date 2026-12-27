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
fn text_uses_the_registered_sans_stack_and_keeps_a_system_fallback() {
    unsafe {
        let mut doc = mock_doc();
        doc.load_stylesheet(
            ".brand { --font-sans: Geist, sans-serif } bake-text { font-family: var(--font-sans, system-ui) }",
        );
        let parent = doc.create_node(Tag::View);
        let text = doc.create_node(Tag::Text);
        doc.insert_node(doc.root, parent, null_mut());
        doc.insert_node(parent, text, null_mut());
        doc.commit(390., 800.);
        assert_eq!(
            (*text)
                .css_computed
                .as_ref()
                .unwrap()
                .font_family
                .as_slice(),
            ["system-ui"]
        );
        doc.set_class_list(parent, "brand");
        doc.commit(390., 800.);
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

/// The families that a `<Text>`, a text field and the universal `TextInput` ask the host for when the app gives them no
/// font of their own, with the style sheets that ship. React's `<Text>` names `system-ui`, so neither the
/// font around it nor the host's default font reaches it: `--font-sans` does.
#[test]
fn a_text_and_a_field_without_a_font_of_their_own() {
    const CONTROLS: &str = include_str!("../../../../../packages/core/src/controls.css");
    const REACT: &str = include_str!("../../../../../packages/react/src/primitives.css");
    const OCTANE: &str = include_str!("../../../../../packages/octane/src/primitives.css");
    const AROUND: &str = ".around { font-family: Other }";
    const SANS: &str = ":root { --font-sans: \"Brand\" }";
    for (name, sheet, sans, wanted) in [
        ("React", REACT, "", ["system-ui", "system-ui", "Other"]),
        ("React with --font-sans", REACT, SANS, ["Brand", "system-ui", "Other"]),
        ("Octane", OCTANE, "", ["Other", "system-ui", "Other"]),
        ("Octane with --font-sans", OCTANE, SANS, ["Other", "system-ui", "Other"]),
    ] {
        unsafe {
            let mut doc = mock_doc();
            doc.load_stylesheet(&[CONTROLS, sheet, AROUND, sans].concat());
            let around = doc.create_node(Tag::View);
            doc.set_class_list(around, "around");
            doc.insert_node(doc.root, around, null_mut());
            let fields = [(Tag::Text, ""), (Tag::TextInput, "bake-textinput"), (Tag::TextInput, "bake-ui-textinput")];
            let asked = fields.map(|(tag, class)| {
                let node = doc.create_node(tag);
                doc.set_class_list(node, class);
                doc.insert_node(around, node, null_mut());
                node
            });
            doc.commit(390., 800.);
            let asked = asked.map(|node| (*node).css_computed.as_ref().unwrap().font_family.join(", "));
            assert_eq!(asked, wanted, "{name}");
        }
    }
}
