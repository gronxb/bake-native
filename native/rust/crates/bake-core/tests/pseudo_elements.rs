use std::ffi::c_void;

use bake_core::doc::{Doc, HostCallbacks};
use bake_core::ffi::{bake_node_first_child, bake_node_next_sibling};
use bake_core::node::GeneratedKind;
use bake_core::tags::Tag;

unsafe extern "C" fn measure_fixed(
    _ctx: *mut c_void,
    text: *const u8,
    len: usize,
    font_size: f32,
    _font_weight: u16,
    _max_lines: u8,
    max_width: f32,
    out_w: *mut f32,
    out_h: *mut f32,
) {
    unsafe {
        let s = std::str::from_utf8(std::slice::from_raw_parts(text, len)).unwrap_or("");
        let char_w = font_size * 0.5;
        let line_h = font_size * 1.25;
        let raw_w = (s.chars().count() as f32) * char_w;
        let (w, lines) = if max_width.is_finite() && max_width > 0.0 && raw_w > max_width {
            let per_line = (max_width / char_w).floor().max(1.0);
            let lines = ((s.chars().count() as f32) / per_line).ceil().max(1.0);
            (max_width, lines)
        } else {
            (raw_w, 1.0)
        };
        *out_w = w;
        *out_h = lines * line_h;
    }
}

fn make_doc() -> Box<Doc> {
    let mut doc = Doc::new(
        HostCallbacks {
            measure_text: Some(measure_fixed),
            ..HostCallbacks::default()
        },
        std::ptr::null_mut(),
    );
    doc.dpr = 1.0;
    doc
}

#[test]
fn before_and_after_generate_block_and_inline_boxes_without_leaking_into_dom_walk() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "test",
            r#"
            .c1-list { list-style: none; margin: 0; padding: 0; width: 240px; }
            .c1-item { font-size: 14px; line-height: 20px; }
            .c1-item::before { content: attr(data-n) ". "; color: #6366f1; }
            .c1-item.done::after { content: " (done)"; color: #16a34a; }
            .c1-list::after { content: ""; display: block; height: 6px; background-color: #6366f1; }
            .c1-item:first-child { letter-spacing: 1px; }
            "#,
        );

        let ul = doc.create_node(Tag::Ul);
        doc.set_class_list(ul, "c1-list");

        let li1 = doc.create_node(Tag::Li);
        doc.set_class_list(li1, "c1-item");
        doc.set_attr(li1, "data-n", Some("1"));
        doc.set_text(li1, "First");

        let li2 = doc.create_node(Tag::Li);
        doc.set_class_list(li2, "c1-item done");
        doc.set_attr(li2, "data-n", Some("2"));
        doc.set_text(li2, "Second");

        doc.insert_node(ul, li1, std::ptr::null_mut());
        doc.insert_node(ul, li2, std::ptr::null_mut());
        doc.insert_node(doc.root, ul, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // 1. ul.c1-list height = 20 + 20 + 6 (from ::after block) = 46.
        let ul_frame = (*ul).applied.frame.expect("ul frame");
        assert_eq!(ul_frame.h, 46.0, "ul height must include 6px ::after block");

        // 2. li1 has ::before ("1. ") + AnonymousText ("First"), laid out on one 20px line.
        let li1_frame = (*li1).applied.frame.expect("li1 frame");
        assert_eq!(li1_frame.h, 20.0);
        let li1_kids = &(*li1).children;
        assert_eq!(li1_kids.len(), 2);
        assert_eq!((*li1_kids[0]).generated, Some(GeneratedKind::Before));
        assert_eq!((*li1_kids[0]).text.as_deref(), Some("1. "));
        assert_eq!((*li1_kids[0]).computed.inherited.color, 0xFF63_66F1);
        assert_eq!((*li1_kids[1]).generated, Some(GeneratedKind::AnonymousText));
        assert_eq!((*li1_kids[1]).text.as_deref(), Some("First"));
        // :first-child still matches li1 even though ul has ::after.
        assert_eq!((*li1).computed.inherited.letter_spacing, 1.0);
        assert_eq!((*li2).computed.inherited.letter_spacing, 0.0);

        // 3. li2 has ::before ("2. ") + AnonymousText ("Second") + ::after (" (done)").
        let li2_frame = (*li2).applied.frame.expect("li2 frame");
        assert_eq!(li2_frame.h, 20.0);
        let li2_kids = &(*li2).children;
        assert_eq!(li2_kids.len(), 3);
        assert_eq!((*li2_kids[0]).text.as_deref(), Some("2. "));
        assert_eq!((*li2_kids[1]).text.as_deref(), Some("Second"));
        assert_eq!((*li2_kids[2]).generated, Some(GeneratedKind::After));
        assert_eq!((*li2_kids[2]).text.as_deref(), Some(" (done)"));
        assert_eq!((*li2_kids[2]).computed.inherited.color, 0xFF16_A34A);

        // 4. Generated children stay invisible to FFI DOM traversal (hydration adoption).
        assert_eq!(bake_node_first_child(ul), li1);
        assert_eq!(bake_node_next_sibling(li1), li2);
        assert!(bake_node_next_sibling(li2).is_null());
        assert!(bake_node_first_child(li1).is_null());
        assert!(bake_node_first_child(li2).is_null());

        // 5. Layout dump reports only real DOM nodes (ul -> li1, li2) with ul h=46 and li texts intact.
        let dump = doc.layout_dump_json();
        assert!(dump.contains("\"tag\":\"ul\""), "dump: {dump}");
        assert!(dump.contains("\"text\":\"First\""), "dump: {dump}");
        assert!(dump.contains("\"text\":\"Second\""), "dump: {dump}");
        assert!(!dump.contains("\"1. \""), "pseudo text must not emit extra DOM nodes: {dump}");
        assert!(!dump.contains("\" (done)\""), "pseudo text must not emit extra DOM nodes: {dump}");

        // 6. Dynamic updates: changing attr(data-n) updates ::before, removing .done removes ::after.
        doc.set_attr(li2, "data-n", Some("9"));
        doc.set_class_list(li2, "c1-item");
        doc.commit(390.0, 844.0);
        let li2_kids = &(*li2).children;
        assert_eq!(li2_kids.len(), 2);
        assert_eq!((*li2_kids[0]).text.as_deref(), Some("9. "));
        assert_eq!((*li2_kids[1]).text.as_deref(), Some("Second"));
    }
}

#[test]
fn newly_generated_pseudo_element_with_transition_does_not_start_frame0_transition() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "test",
            r#"
            .tab { position: relative; width: 80px; height: 28px; }
            .tab::after {
                content: "";
                position: absolute;
                left: 0;
                right: 0;
                bottom: -5px;
                height: 2px;
                background-color: #0a0a0a;
                opacity: 0;
                transition: opacity 150ms ease;
            }
            .tab.line::after { opacity: 1; }
            "#,
        );

        let btn = doc.create_node(Tag::Button);
        doc.set_class_list(btn, "tab");
        doc.set_text(btn, "Account");
        doc.insert_node(doc.root, btn, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        let after = (*btn)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::After))
            .expect("generated ::after node");
        // CSS Transitions Level 1: newly generated pseudo-element has no before-change style,
        // so `opacity: 0` commits immediately on frame 0 instead of transitioning from 1 -> 0.
        assert_eq!(
            (*after).computed.opacity,
            0.0,
            "new ::after with opacity:0 + transition must commit opacity 0 on frame 0"
        );
        assert!(
            doc.motion.is_empty(),
            "new ::after must not start a spurious frame-0 opacity transition"
        );

        // Subsequent style update (`0 -> 1`) DOES have a real before-change style and starts a transition.
        doc.set_class_list(btn, "tab line");
        doc.commit(390.0, 844.0);
        assert!(
            !doc.motion.is_empty(),
            "subsequent ::after opacity change (0 -> 1) should start its transition"
        );
    }
}
