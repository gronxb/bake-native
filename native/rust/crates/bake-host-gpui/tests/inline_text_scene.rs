//! The pieces, boxes and ellipsis of inline text that the scene paints, at the widths of the
//! document's own `styled_measure`.
//! A file of its own, without a `BakeDesktopHost`: on Windows that installs DirectWrite for the
//! whole process, and the core then measures with it instead.

use std::collections::HashMap;

use bake_core::doc::HostFontMetrics;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host_gpui::host::DesktopDoc as Doc;
use bake_host_gpui::native_host::GpuiNativeHost;
use bake_host_gpui::scene::{PaintContent, build_scene_frame};

fn document() -> Box<Doc> {
    assert!(bake_text::TextSystem::installed().is_none(), "an installed text engine replaces `styled_measure`");
    Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID)
}

unsafe fn content(doc: &Doc, node: *mut Node) -> PaintContent {
    let scene = unsafe { build_scene_frame(doc, &HashMap::new()) };
    scene.records.into_iter().find(|r| r.node_ptr == node as usize).expect("painted").content
}

#[test]
fn wrapped_fragments_keep_their_own_face_and_color() {
    unsafe {
        let mut doc = document();
        doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| {
            Some((text.chars().count() as f32 * 10., 20.))
        });
        doc.set_stylesheet("test", ".p { width: 100px; line-height: 20px; white-space: normal }
            .red { color: red; font: italic 700 16px/20px TestFace; text-decoration: underline }");
        let p = doc.create_node(Tag::Text);
        doc.set_attr(p, "class", Some("p"));
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        for (class, text) in [("", "Hi "), ("red", "my long text"), ("", " end")] {
            let part = doc.create_node(Tag::Text);
            doc.set_attr(part, "class", Some(class));
            doc.set_text(part, text);
            doc.insert_node(p, part, std::ptr::null_mut());
        }
        doc.commit(320., 480.);
        let PaintContent::Text { text, fragments, .. } = content(&doc, p) else { panic!("expected Text") };
        assert_eq!(text, "Hi my long text end");
        let red: Vec<_> = fragments.iter().filter(|f| f.run.argb == 0xffff0000).collect();
        assert_eq!(red.len(), 2);
        assert!(red[0].frame.x > red[1].frame.x && red[0].frame.y < red[1].frame.y);
        for part in red {
            assert_eq!(part.run.font_family, "TestFace");
            assert_eq!((part.run.weight, part.run.italic, part.run.text_decoration), (700, 1, 1));
        }
    }
}

#[test]
fn inline_boxes_and_multi_family_fallback_flow_through_shared_paint_commands() {
    unsafe {
        let mut doc = document();
        doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
            Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
        });
        doc.set_stylesheet(
            "test",
            r#"
            .p { width: 260px; font-family: "Bake Parity Sans", "Bake Parity Hebrew"; font-size: 16px; line-height: 22px; direction: rtl; }
            .pill { display: inline-block; padding: 0 5px; border: 1px solid #8a8a8e; border-radius: 6px; background-color: #eef0f4; font-size: 12px; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_attr(p, "class", Some("p"));
        doc.insert_node(doc.root, p, std::ptr::null_mut());

        let t0 = doc.create_node(Tag::Text);
        doc.set_attr(t0, "data-bake-text", Some("1"));
        doc.set_text(t0, "עם ");
        doc.insert_node(p, t0, std::ptr::null_mut());

        let pill = doc.create_node(Tag::Text);
        doc.set_attr(pill, "class", Some("pill"));
        doc.set_text(pill, "RTL");
        doc.insert_node(p, pill, std::ptr::null_mut());

        doc.commit(320., 480.);
        let PaintContent::Text { fragments, inline_boxes, .. } = content(&doc, p) else { panic!("expected Text") };
        assert_eq!(inline_boxes.len(), 1);
        assert_eq!(inline_boxes[0].bg_argb, 0xffee_f0f4);
        assert_eq!(inline_boxes[0].border_colors, [0xff8a_8a8e; 4]);
        assert_eq!(inline_boxes[0].border_widths, [1.0; 4]);
        assert_eq!(inline_boxes[0].radii, [6.0; 4]);
        // The space that ends the Hebrew word is a piece of its own, on the left of the word.
        let pieces: Vec<_> = fragments.iter().map(|f| (f.run.text.as_str(), f.frame.x, f.frame.w, f.rtl)).collect();
        assert_eq!(pieces, [("עם", 244.0, 16.0, true), (" ", 236.0, 8.0, true), ("RTL", 212.0, 18.0, false)]);
        for frag in &fragments {
            assert_eq!(frag.families.as_slice(), &["Bake Parity Sans", "Bake Parity Hebrew"]);
        }
    }
}

#[test]
fn inline_ellipsis_uses_block_style_rather_than_cut_span_style() {
    unsafe {
        let mut doc = document();
        doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
            Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
        });
        doc.set_stylesheet(
            "test",
            r#"
            .p { width: 100px; font-size: 16px; line-height: 24px; color: #112233; -webkit-line-clamp: 1; overflow: hidden; }
            .big-red { font-size: 24px; font-weight: 700; color: #ff0000; }
            "#,
        );
        let p = doc.create_node(Tag::Text);
        doc.set_attr(p, "class", Some("p"));
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        let span = doc.create_node(Tag::Text);
        doc.set_attr(span, "class", Some("big-red"));
        doc.set_text(span, "BIG RED OVERFLOWING SPAN");
        doc.insert_node(p, span, std::ptr::null_mut());

        doc.commit(200., 200.);
        let PaintContent::Text { text, fragments, .. } = content(&doc, p) else { panic!("expected Text") };
        assert_eq!(text, "BIG RED OVERFLOWING SPAN", "synthetic block ellipsis run must not alter plain text");
        let ell = fragments.iter().find(|f| f.is_ellipsis).expect("ellipsis fragment");
        assert_eq!(ell.run.text, "…");
        assert_eq!(ell.run.font_size, 16.0);
        assert_eq!(ell.run.weight, 400);
        assert_eq!(ell.run.argb, 0xff11_2233);
    }
}

/// The painter draws a line as wide as its piece, also where the core cuts a word. The "…" has none (#442).
#[test]
fn each_placed_piece_has_its_line_and_the_ellipsis_has_none() {
    unsafe {
        for (css, child, text, want) in [
            ("width: 10px", false, "Mina Kim", vec![("Mina", 40., 1), ("Kim", 30., 1)]),
            ("width: 55px; overflow-wrap: anywhere", true, "extraordinary", vec![("extra", 50., 1), ("ordin", 50., 1), ("ary", 30., 1)]),
            (
                "width: 85px; overflow: hidden; -webkit-line-clamp: 1; text-overflow: ellipsis",
                false, "extraordinary", vec![("extraor", 70., 1), ("…", 10., 0)],
            ),
        ] {
            let mut doc = document();
            // The core places a plain text only when its host says that it needs more than one line.
            doc.styled_measure = Some(|_, _, text, _, _, _, _, max_width, _, _| {
                let width = text.chars().count() as f32 * 10.;
                Some((width.min(max_width), 20. * (width / max_width).ceil().max(1.)))
            });
            doc.styled_font_metrics = Some(|_, _, _, _, _| {
                Some(HostFontMetrics { ascent: 15., descent: 5., normal_line_height: 20., ..Default::default() })
            });
            doc.set_stylesheet("test", &format!(
                ".p {{ font-size: 16px; line-height: 20px; text-decoration: underline; {css} }} .box {{ background-color: red }}"
            ));
            let p = doc.create_node(Tag::Text);
            doc.set_attr(p, "class", Some("p"));
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            if child {
                let part = doc.create_node(Tag::Text);
                doc.set_attr(part, "class", Some("box"));
                doc.set_text(part, text);
                doc.insert_node(p, part, std::ptr::null_mut());
            } else {
                doc.set_text(p, text);
            }
            doc.commit(320., 480.);
            let PaintContent::Text { fragments, .. } = content(&doc, p) else { panic!("expected Text") };
            let pieces: Vec<_> = fragments
                .iter()
                .filter(|f| !f.run.text.trim().is_empty())
                .map(|f| (f.run.text.trim_end(), f.frame.w, f.run.text_decoration & 3))
                .collect();
            assert_eq!(pieces, want, "{css}");
        }
    }
}

/// The core sends 2 for a cut text whose font has no "…". The host cuts the text for that value too.
#[test]
fn a_text_whose_font_has_no_ellipsis_still_ends_in_a_sign() {
    unsafe {
        let mut doc = document();
        doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| Some((text.chars().count() as f32 * 10., 20.)));
        doc.ellipsis_width = Some(|_, _, sign, _, _, _, _| (sign == "...").then_some(12.));
        doc.set_stylesheet("test", ".p { width: 100px; font-family: No Sign; -webkit-line-clamp: 1; overflow: hidden }");
        let p = doc.create_node(Tag::Text);
        doc.set_attr(p, "class", Some("p"));
        doc.set_text(p, "a text that is too long");
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        doc.commit(320., 480.);
        let sent = doc.host.render_state().iter().flatten().filter_map(|v| v.text_runs.as_ref()).any(|r| r.text_overflow == 2);
        assert!(sent, "SETUP: the core asks for three full stops");
        let PaintContent::Text { ellipsis, .. } = content(&doc, p) else { panic!("expected Text") };
        assert!(ellipsis);
    }
}

/// A clamp that cuts nothing must not be seen: same places, same runs, no sign.
#[test]
fn a_clamp_that_cuts_nothing_paints_the_same_scene() {
    unsafe {
        for look in ["", "letter-spacing: 2px", "text-shadow: 2px 2px 0 red", "direction: rtl"] {
            let scene = |clamp: &str| {
                let mut doc = document();
                doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
                    Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
                });
                doc.set_stylesheet("test", &format!(
                    ".p {{ width: 100px; font-size: 16px; line-height: 24px; overflow: hidden; {look}; {clamp} }}
                    .link {{ color: red; text-decoration: underline; font-weight: 700 }}"
                ));
                let p = doc.create_node(Tag::Text);
                doc.set_attr(p, "class", Some("p"));
                doc.insert_node(doc.root, p, std::ptr::null_mut());
                for (class, text) in [("", "one two "), ("link", "three four"), ("", " five")] {
                    let part = doc.create_node(Tag::Text);
                    doc.set_attr(part, "class", Some(class));
                    doc.set_text(part, text);
                    doc.insert_node(p, part, std::ptr::null_mut());
                }
                doc.commit(320., 480.);
                let PaintContent::Text { fragments, ellipsis, .. } = content(&doc, p) else { panic!("expected Text") };
                (fragments, ellipsis)
            };
            let (free, free_sign) = scene("");
            let (clamped, clamped_sign) = scene("-webkit-line-clamp: 6");
            assert!(free.iter().any(|f| f.frame.y > 20.), "SETUP: more than one line, {look}");
            assert_eq!(format!("{clamped:?}"), format!("{free:?}"), "{look}");
            assert_eq!((clamped_sign, free_sign), (false, false), "{look}");
        }
    }
}

/// Where the image lies in its line is checked against Chromium in `bake-core/tests/inline_image.rs`. Here: the scene
/// paints it there, once, above the text and the box of its span, and no word of the paragraph is under it.
#[test]
fn an_image_in_a_line_is_painted_on_its_place_above_the_text() {
    for holder in ["", "link", "chip"] {
        unsafe {
            let mut doc = document();
            doc.styled_measure = Some(|_, _, text, _, _, _, _, _, _, _| Some((text.chars().count() as f32 * 10., 20.)));
            doc.set_stylesheet("test", ".card { position: absolute; left: 33px; top: 57px; width: 200px }
                .p { display: block; font-size: 16px; line-height: 20px }
                .link { color: red }
                .chip { display: inline-block; padding: 2px 6px; background-color: #eef0f4 }
                .icon { width: 16px; height: 16px }");
            let mut add = |parent: *mut Node, tag: Tag, class: &str, text: Option<&str>| {
                let node = doc.create_node(tag);
                doc.set_attr(node, "class", Some(class));
                if let Some(text) = text { doc.set_text(node, text) }
                doc.insert_node(parent, node, std::ptr::null_mut());
                node
            };
            let detached = std::ptr::null_mut();
            let card = add(detached, Tag::View, "card", None);
            let p = add(card, Tag::Text, "p", None);
            add(p, Tag::Text, "", Some("Paid "));
            let around = if holder.is_empty() { p } else { add(p, Tag::Text, holder, None) };
            let icon = add(around, Tag::Image, "icon", None);
            add(around, Tag::Text, "", Some(" today"));
            let root = doc.root;
            doc.insert_node(root, card, std::ptr::null_mut());
            doc.commit(320., 480.);

            let (mut x, mut y, mut at) = (0., 0., icon);
            while at != root {
                let frame = (*at).applied.frame.unwrap();
                x += frame.x;
                y += frame.y;
                at = (*at).parent;
            }
            let scene = build_scene_frame(&doc, &HashMap::new());
            let records: Vec<_> = scene.records.iter().filter(|r| r.node_ptr == icon as usize).collect();
            let [record] = records[..] else { panic!("{holder}: painted {} times", records.len()) };
            let b = record.bounds;
            let off = [b.x - x, b.y - y, b.w - 16., b.h - 16.];
            assert!(off.iter().all(|v| v.abs() < 0.01), "{holder}: {b:?} is not at {x}, {y}");
            assert!(matches!(record.content, PaintContent::Image { .. }), "{holder}");
            let order: Vec<_> = scene.records.iter().map(|r| r.node_ptr).collect();
            assert_eq!(order, [card as usize, p as usize, icon as usize], "{holder}: the paragraph is one record");

            let PaintContent::Text { text, fragments, inline_boxes, .. } = content(&doc, p) else { panic!("{holder}") };
            assert_eq!(text, "Paid  today", "{holder}");
            assert_eq!(inline_boxes.len(), usize::from(holder == "chip"), "{holder}");
            let words = fragments.iter().filter(|f| !f.run.text.trim().is_empty());
            for word in words {
                let (left, right) = (33. + word.frame.x, 33. + word.frame.x + word.frame.w);
                assert!(right <= x || left >= x + 16., "{holder}: {:?} is under the image", word.run.text);
            }
        }
    }
}

/// A chip with nothing but an image has no word, and still its background.
#[test]
fn a_box_with_only_an_image_keeps_its_background() {
    unsafe {
        let mut doc = document();
        doc.set_stylesheet("test", ".chip { padding: 2px 6px; background-color: #eef0f4 } .icon { width: 16px; height: 16px }");
        let p = doc.create_node(Tag::Text);
        let chip = doc.create_node(Tag::Text);
        let icon = doc.create_node(Tag::Image);
        doc.set_attr(chip, "class", Some("chip"));
        doc.set_attr(icon, "class", Some("icon"));
        doc.insert_node(chip, icon, std::ptr::null_mut());
        doc.insert_node(p, chip, std::ptr::null_mut());
        doc.insert_node(doc.root, p, std::ptr::null_mut());
        doc.commit(320., 480.);
        let PaintContent::Text { text, inline_boxes, .. } = content(&doc, p) else { panic!("expected Text") };
        assert_eq!((text.as_str(), inline_boxes.len()), ("", 1));
        assert_eq!(inline_boxes[0].bg_argb, 0xffee_f0f4);
    }
}
