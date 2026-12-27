//! The min- and max-content widths of a text. Each character is 6px wide, as with 10px Courier New in Chromium.
//! The core measures narrow text its own way (#532), and these widths must not change with that.
use bake_core::doc::Doc;
use bake_core::tags::Tag;
use bake_host::MockHostConfig;

/// A word fits its box with a U+3000 after it, which hangs at the end of a line, but not with another wide space. Where it does
/// not fit the core places the pieces (Chromium 159.0.8154.6: both have two lines in the width of "ab").
#[test]
fn only_a_space_that_hangs_leaves_its_word_in_the_box() {
    for (space, sticks_out) in [('\u{3000}', false), ('\u{2003}', true)] {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        // SAFETY: the nodes belong to this document and are used only here.
        unsafe {
            doc.load_stylesheet(".text { flex: none; width: 12px; font-size: 10px; line-height: 12px }");
            let node = doc.create_node(Tag::Text);
            doc.set_class_list(node, "text");
            doc.set_text(node, &format!("ab{space}c"));
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(300., 200.);
            assert_eq!(doc.node_rect(node).h, 24., "{space:?}: two lines");
            assert_eq!(!(*node).text_fragments().is_empty(), sticks_out, "{space:?}: whether the core places it");
        }
    }
}

/// Class, text, min-content width, max-content width.
const CASES: [(&str, &str, f32, f32); 14] = [
    ("", "Mina Kim", 24., 48.),
    ("", "한국 사람", 6., 30.),
    ("keep-all", "한국 사람", 12., 30.),
    ("", "extraordinary", 78., 78.),
    ("anywhere", "extraordinary", 6., 78.),
    ("", "I am extraordinary", 78., 108.),
    ("", "well-known", 30., 60.),
    ("rtl", "שלום עולם", 24., 54.),
    ("spaced", "Mina Kim", 28., 56.),
    ("nowrap", "Mina Kim", 48., 48.),
    // U+3000 counts, between two pieces and at the end: 2, 6, 4, 6, 2, 4, 4 and 4 letters wide in Chromium 159.0.8154.6.
    ("", "日本語\u{3000}漢字", 12., 36.),
    ("keep-all", "日本語\u{3000}漢字", 24., 36.),
    ("", "日本語\u{3000}", 12., 24.),
    ("keep-all", "日本語\u{3000}", 24., 24.),
];

#[test]
fn a_box_is_as_wide_as_its_widest_word_or_its_whole_text() {
    let mut wrong = Vec::new();
    for (class, text, min, max) in CASES {
        for (keyword, expected) in [("min-content", min), ("max-content", max)] {
            let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
            // SAFETY: the nodes belong to this document and are used only here.
            let width = unsafe {
                doc.load_stylesheet(&format!(
                    ".box {{ align-self: flex-start; width: {keyword} }} .text {{ font-size: 10px; line-height: 12px }}
                     .keep-all {{ word-break: keep-all }} .anywhere {{ overflow-wrap: anywhere }} .rtl {{ direction: rtl }}
                     .spaced {{ letter-spacing: 1px }} .nowrap {{ white-space: nowrap }}"
                ));
                let bx = doc.create_node(Tag::View);
                doc.set_class_list(bx, "box");
                doc.insert_node(doc.root, bx, std::ptr::null_mut());
                let node = doc.create_node(Tag::Text);
                doc.set_class_list(node, &format!("text {class}"));
                doc.set_text(node, text);
                doc.insert_node(bx, node, std::ptr::null_mut());
                doc.commit(300., 200.);
                doc.node_rect(bx).w
            };
            if width != expected {
                wrong.push(format!("{class} {text:?}: {keyword} {width}px, not {expected}px"));
            }
        }
    }
    assert!(wrong.is_empty(), "\n{}", wrong.join("\n"));
}
