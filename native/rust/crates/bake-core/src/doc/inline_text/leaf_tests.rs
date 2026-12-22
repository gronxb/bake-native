use super::tests::{decoded_paint, fixed_measure};
use super::*;
use bake_host::MockHostConfig;

#[test]
fn plain_leaf_sends_the_final_lines_and_updates_them_without_changing_text() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(
            ".wide, .narrow { white-space: pre-wrap; font-size: 16px; line-height: 24px; }
             .wide { width: 160px; } .narrow { width: 96px; }",
        );
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "wide");
        doc.set_text(p, "wraps\nafter a forced break");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        doc.commit(300., 200.);
        let ranges = |doc: &Doc<MockHostConfig>| {
            decoded_paint(doc, p).inline_texts.iter()
                .map(|f| (f.line, f.utf16_start, f.utf16_end))
                .collect::<Vec<_>>()
        };
        let wide = ranges(&doc);
        assert_eq!(wide, [(0, 0, 5), (1, 6, 26)]);
        doc.commit(300., 200.);
        assert_eq!(ranges(&doc), wide);
        doc.set_class_list(p, "narrow");
        doc.commit(300., 200.);
        let narrow = ranges(&doc);
        assert!(narrow.last().is_some_and(|&(line, _, end)| line > 1 && end == 26));
        doc.set_class_list(p, "wide");
        doc.commit(300., 200.);
        assert_eq!(ranges(&doc), wide);
    }
}
