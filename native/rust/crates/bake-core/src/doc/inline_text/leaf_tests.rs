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

#[test]
fn reusing_the_leaf_replaces_ranges_and_marks_only_full_direct_lines() {
    unsafe {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        doc.styled_measure = Some(fixed_measure);
        doc.load_stylesheet(".row { white-space: pre-wrap; font-size: 16px; width: 180px; }");
        let p = doc.create_node(Tag::Text);
        doc.set_class_list(p, "row");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        for (text, lines, direct) in [
            ("first\nsecond\nthird", 3, false),
            ("one\ntwo", 2, false),
            ("AV office", 1, true),
            ("", 0, false),
            ("again", 1, true),
        ] {
            doc.set_text(p, text);
            doc.commit(320., 240.);
            let state = (*p).paragraph.as_ref().unwrap();
            assert_eq!(state.plain_leaf(p), Some(text));
            let visible: Vec<_> = state.paint.iter().map(|f| f.text.as_str()).collect();
            assert_eq!(visible, text.lines().collect::<Vec<_>>());
            assert_eq!(state.text_paint.len(), lines);
            for item in &state.text_paint {
                assert_ne!(item.flags & (1 << 18), 0);
                assert_eq!(item.flags & (1 << 19) != 0, direct);
            }
        }
    }
}
