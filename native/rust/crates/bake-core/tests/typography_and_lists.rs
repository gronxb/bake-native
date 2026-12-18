use std::ffi::c_void;
use std::sync::atomic::{AtomicU8, Ordering};

use bake_core::a11y::{collect_descendant_text, compute_applied_a11y, BAKE_A11Y_HIDDEN};
use bake_core::doc::{Doc, HostCallbacks};
use bake_core::ffi::{bake_node_first_child, bake_node_next_sibling};
use bake_core::node::GeneratedKind;
use bake_core::tags::Tag;
use bake_core::text_extras::{
    inherited_font_variant_numeric, inherited_underline_offset, placeholder_color_argb,
};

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
fn list_markers_render_outside_without_disturbing_dom_a11y_or_flow() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "lists",
            r#"
            .ul-disc { margin: 0 0 0 24px; padding: 0; display: flex; flex-direction: column; gap: 4px; list-style-type: disc; }
            .ol-num { margin: 0 0 0 32px; padding: 0; list-style-type: decimal; }
            .ul-none { margin: 0; padding: 0; list-style-type: none; }
            li { font-size: 16px; line-height: 20px; color: #112233; }
            "#,
        );

        let ul = doc.create_node(Tag::Ul);
        doc.set_class_list(ul, "ul-disc");
        let li1 = doc.create_node(Tag::Li);
        let t1 = doc.create_node(Tag::Text);
        doc.set_text(t1, "Alpha");
        doc.insert_node(li1, t1, std::ptr::null_mut());
        let li2 = doc.create_node(Tag::Li);
        let t2 = doc.create_node(Tag::Text);
        doc.set_text(t2, "Beta");
        doc.insert_node(li2, t2, std::ptr::null_mut());
        doc.insert_node(ul, li1, std::ptr::null_mut());
        doc.insert_node(ul, li2, std::ptr::null_mut());

        let ol = doc.create_node(Tag::Ol);
        doc.set_class_list(ol, "ol-num");
        doc.set_attr(ol, "start", Some("3"));
        let oli1 = doc.create_node(Tag::Li);
        doc.set_text(oli1, "Third");
        let oli2 = doc.create_node(Tag::Li);
        doc.set_attr(oli2, "value", Some("10"));
        doc.set_text(oli2, "Tenth");
        doc.insert_node(ol, oli1, std::ptr::null_mut());
        doc.insert_node(ol, oli2, std::ptr::null_mut());

        let ul_none = doc.create_node(Tag::Ul);
        doc.set_class_list(ul_none, "ul-none");
        let nli = doc.create_node(Tag::Li);
        doc.set_text(nli, "Hidden marker");
        doc.insert_node(ul_none, nli, std::ptr::null_mut());

        doc.insert_node(doc.root, ul, std::ptr::null_mut());
        doc.insert_node(doc.root, ol, std::ptr::null_mut());
        doc.insert_node(doc.root, ul_none, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Disc markers are placed outside li's left edge (negative x) and don't leak into FFI DOM walk or a11y.
        let m1 = (*li1)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Marker))
            .expect("li1 marker");
        assert_eq!((*m1).text.as_deref(), Some("\u{2022}"));
        let m1_frame = (*m1).applied.frame.expect("marker frame");
        assert!(m1_frame.x < 0.0, "outside LTR marker must sit left of li: {m1_frame:?}");
        assert_eq!(m1_frame.y, 0.0);
        assert_eq!(bake_node_first_child(li1), t1);
        assert!(bake_node_next_sibling(t1).is_null());

        let mut a11y_text = String::new();
        collect_descendant_text(li1, &mut a11y_text);
        assert_eq!(a11y_text, "Alpha");

        // Ordered list honors `start="3"` and `<li value="10">`.
        let om1 = (*oli1)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Marker))
            .expect("oli1 marker");
        let om2 = (*oli2)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Marker))
            .expect("oli2 marker");
        assert_eq!((*om1).text.as_deref(), Some("3."));
        assert_eq!((*om2).text.as_deref(), Some("10."));

        // `list-style-type: none` creates no marker.
        assert!(!(*nli).children.iter().any(|&c| (*c).generated == Some(GeneratedKind::Marker)));

        // Removing the first ordered item renumbers remaining items without explicit value.
        let oli3 = doc.create_node(Tag::Li);
        doc.set_text(oli3, "Next");
        doc.insert_node(ol, oli3, std::ptr::null_mut());
        doc.commit(390.0, 844.0);
        let om3 = (*oli3)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Marker))
            .expect("oli3 marker");
        assert_eq!((*om3).text.as_deref(), Some("11."));
    }
}

#[test]
fn placeholder_pseudo_element_resolves_color_opacity_and_currentcolor_mix() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "placeholder",
            r#"
            ::placeholder { opacity: 1; color: color-mix(in oklab, currentcolor 50%, transparent); }
            input { color: #204060; }
            .muted::placeholder { color: #8090a0; opacity: 0.5; }
            "#,
        );

        let inp1 = doc.create_node(Tag::Input);
        doc.set_attr(inp1, "placeholder", Some("Default mix"));
        let inp2 = doc.create_node(Tag::Input);
        doc.set_class_list(inp2, "muted");
        doc.set_attr(inp2, "placeholder", Some("Muted"));
        let ta = doc.create_node(Tag::Textarea);
        doc.set_class_list(ta, "muted");
        doc.set_attr(ta, "placeholder", Some("Area"));

        doc.insert_node(doc.root, inp1, std::ptr::null_mut());
        doc.insert_node(doc.root, inp2, std::ptr::null_mut());
        doc.insert_node(doc.root, ta, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Preflight `color-mix(in oklab, currentcolor 50%, transparent)` -> #204060 at 50% alpha (0x80).
        assert_eq!(placeholder_color_argb(inp1), Some(0x8020_4060));
        // Author `.muted::placeholder` -> #8090a0 * opacity 0.5 -> alpha 0x80.
        assert_eq!(placeholder_color_argb(inp2), Some(0x8080_90A0));
        assert_eq!(placeholder_color_argb(ta), Some(0x8080_90A0));
    }
}

#[test]
fn underline_offset_and_font_variant_numeric_inherit_and_forward_to_styled_measure() {
    static SEEN_FVN: AtomicU8 = AtomicU8::new(0);
    unsafe fn record_measure(
        _ctx: *mut c_void,
        _families: &[String],
        text: &str,
        font_size: f32,
        _weight: u16,
        _italic: bool,
        _max_lines: u8,
        _max_w: f32,
        _word_break: u8,
        font_variant_numeric: u8,
    ) -> Option<(f32, f32)> {
        if font_variant_numeric != 0 {
            SEEN_FVN.store(font_variant_numeric, Ordering::Relaxed);
        }
        Some(((text.chars().count() as f32) * font_size * 0.5, font_size * 1.25))
    }

    unsafe {
        SEEN_FVN.store(0, Ordering::Relaxed);
        let mut doc = make_doc();
        doc.styled_measure = Some(record_measure);
        doc.set_stylesheet(
            "typo",
            r#"
            .parent {
              font-size: 20px;
              text-decoration: underline;
              text-underline-offset: 25%;
              font-variant-numeric: tabular-nums slashed-zero;
            }
            .child { font-size: 16px; }
            .explicit { text-underline-offset: 3px; font-variant-numeric: oldstyle-nums; }
            "#,
        );

        let parent = doc.create_node(Tag::Div);
        doc.set_class_list(parent, "parent");
        let child = doc.create_node(Tag::Span);
        doc.set_class_list(child, "child");
        doc.set_text(child, "12345");
        let explicit = doc.create_node(Tag::Span);
        doc.set_class_list(explicit, "explicit");
        doc.set_text(explicit, "67890");

        doc.insert_node(parent, child, std::ptr::null_mut());
        doc.insert_node(parent, explicit, std::ptr::null_mut());
        doc.insert_node(doc.root, parent, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Percentage underline-offset inherits as percentage and resolves against child's 16px font-size -> 4px.
        assert_eq!(inherited_underline_offset(child), Some(4.0));
        assert_eq!(inherited_underline_offset(explicit), Some(3.0));

        let expected_fvn = bake_css::FontVariantNumeric::TABULAR_NUMS.bits()
            | bake_css::FontVariantNumeric::SLASHED_ZERO.bits();
        assert_eq!(inherited_font_variant_numeric(child), expected_fvn);
        assert_eq!(
            inherited_font_variant_numeric(explicit),
            bake_css::FontVariantNumeric::OLDSTYLE_NUMS.bits()
        );
        assert!(SEEN_FVN.load(Ordering::Relaxed) != 0);
    }
}

#[test]
fn placeholder_custom_property_reset_alone_preserves_native_default_and_opacity_only_uses_ua_gray() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "prop-reset",
            r#"
            *, ::before, ::after, ::backdrop, ::placeholder { --tw-ordinal: initial; }
            input { color: #112233; }
            .op-only::placeholder { opacity: 0.5; }
            "#,
        );
        let plain = doc.create_node(Tag::Input);
        doc.set_attr(plain, "placeholder", Some("Plain"));
        let op_only = doc.create_node(Tag::Input);
        doc.set_class_list(op_only, "op-only");
        doc.set_attr(op_only, "placeholder", Some("Half"));
        doc.insert_node(doc.root, plain, std::ptr::null_mut());
        doc.insert_node(doc.root, op_only, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // No color/opacity declared on `::placeholder` -> stays None (never clobbers native default).
        assert_eq!(placeholder_color_argb(plain), None);
        // Opacity-only `::placeholder` scales Chromium UA gray (#757575), not input text color.
        assert_eq!(placeholder_color_argb(op_only), Some(0x8075_7575));
    }
}

#[test]
fn dynamic_updates_propagate_list_style_numeric_and_underline_offset_and_hide_marker_from_a11y() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "dyn",
            r#"
            .ul-disc { list-style-type: disc; margin-left: 24px; padding: 0; }
            .ul-dec { list-style-type: decimal; margin-left: 24px; padding: 0; }
            .ul-none { list-style-type: none; margin-left: 24px; padding: 0; }
            .padded-li { padding-left: 20px; border-left: 2px solid #000; font-size: 16px; line-height: 20px; }
            .tnum { font-variant-numeric: tabular-nums; text-underline-offset: 6px; }
            .hidden { display: none; }
            "#,
        );

        let ul = doc.create_node(Tag::Ul);
        doc.set_class_list(ul, "ul-disc");
        let li = doc.create_node(Tag::Li);
        doc.set_class_list(li, "padded-li");
        let txt = doc.create_node(Tag::Text);
        doc.set_text(txt, "Item");
        doc.insert_node(li, txt, std::ptr::null_mut());
        doc.insert_node(ul, li, std::ptr::null_mut());

        // `<ol reversed>` with a `display: none` sibling must count only visible list-items on initial pass.
        let ol = doc.create_node(Tag::Ol);
        doc.set_attr(ol, "reversed", Some(""));
        let r1 = doc.create_node(Tag::Li);
        doc.set_text(r1, "First");
        let r_hidden = doc.create_node(Tag::Li);
        doc.set_class_list(r_hidden, "hidden");
        doc.set_text(r_hidden, "Hidden");
        let r2 = doc.create_node(Tag::Li);
        doc.set_text(r2, "Second");
        doc.insert_node(ol, r1, std::ptr::null_mut());
        doc.insert_node(ol, r_hidden, std::ptr::null_mut());
        doc.insert_node(ol, r2, std::ptr::null_mut());

        let wrap = doc.create_node(Tag::Div);
        let child_span = doc.create_node(Tag::Span);
        doc.set_text(child_span, "12345");
        doc.insert_node(wrap, child_span, std::ptr::null_mut());

        doc.insert_node(doc.root, ul, std::ptr::null_mut());
        doc.insert_node(doc.root, ol, std::ptr::null_mut());
        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Outside marker sits outside `li`'s border box even when `padding-left: 20px; border-left: 2px`.
        let marker = (*li)
            .children
            .iter()
            .copied()
            .find(|&c| (*c).generated == Some(GeneratedKind::Marker))
            .expect("disc marker");
        assert_eq!((*marker).text.as_deref(), Some("\u{2022}"));
        let mf = (*marker).applied.frame.expect("marker frame");
        assert!(mf.x < 0.0, "outside marker must stay left of border box: {mf:?}");
        // Native a11y hides `GeneratedKind::Marker` from VoiceOver/TalkBack.
        let snap = compute_applied_a11y(marker);
        assert_ne!(snap.flags & BAKE_A11Y_HIDDEN, 0, "marker must be BAKE_A11Y_HIDDEN");

        // `<ol reversed>` skipped `.hidden` sibling on first commit -> counts 2, 1.
        let rm1 = (*r1).children.iter().copied().find(|&c| (*c).generated == Some(GeneratedKind::Marker)).unwrap();
        let rm2 = (*r2).children.iter().copied().find(|&c| (*c).generated == Some(GeneratedKind::Marker)).unwrap();
        assert_eq!((*rm1).text.as_deref(), Some("2."));
        assert_eq!((*rm2).text.as_deref(), Some("1."));

        // Dynamic `start="5"` on `<ol>` updates ordinals cleanly.
        doc.set_attr(ol, "start", Some("5"));
        doc.commit(390.0, 844.0);
        assert_eq!((*rm1).text.as_deref(), Some("5."));
        assert_eq!((*rm2).text.as_deref(), Some("4."));

        // Dynamic `list-style-type` toggle on `<ul>` propagates to `<li>` markers.
        doc.set_class_list(ul, "ul-dec");
        doc.commit(390.0, 844.0);
        let marker_dec = (*li).children.iter().copied().find(|&c| (*c).generated == Some(GeneratedKind::Marker)).unwrap();
        assert_eq!((*marker_dec).text.as_deref(), Some("1."));

        doc.set_class_list(ul, "ul-none");
        doc.commit(390.0, 844.0);
        assert!(!(*li).children.iter().any(|&c| (*c).generated == Some(GeneratedKind::Marker)));

        // Dynamic `.tnum` toggle on ancestor propagates `font-variant-numeric` & `text-underline-offset` to descendant.
        assert_eq!(inherited_font_variant_numeric(child_span), 0);
        assert_eq!(inherited_underline_offset(child_span), None);
        doc.set_class_list(wrap, "tnum");
        doc.commit(390.0, 844.0);
        assert_eq!(
            inherited_font_variant_numeric(child_span),
            bake_css::FontVariantNumeric::TABULAR_NUMS.bits()
        );
        assert_eq!(inherited_underline_offset(child_span), Some(6.0));
    }
}

#[test]
fn text_run_leaf_remeasures_when_fixed_box_ancestor_toggles_tabular_nums_and_input_value_does_not_dirty_parent() {
    unsafe fn fvn_sensitive_measure(
        _ctx: *mut c_void,
        _families: &[String],
        text: &str,
        _font_size: f32,
        _weight: u16,
        _italic: bool,
        _max_lines: u8,
        _max_w: f32,
        _word_break: u8,
        font_variant_numeric: u8,
    ) -> Option<(f32, f32)> {
        let per_char = if (font_variant_numeric & bake_css::FontVariantNumeric::TABULAR_NUMS.bits()) != 0 {
            12.0
        } else {
            8.0
        };
        Some(((text.chars().count() as f32) * per_char, 20.0))
    }

    unsafe {
        let mut doc = make_doc();
        doc.styled_measure = Some(fvn_sensitive_measure);
        doc.set_stylesheet(
            "text-run-fvn",
            r#"
            .box { width: 200px; height: 40px; display: flex; flex-direction: row; }
            .box.tnum { font-variant-numeric: tabular-nums; text-underline-offset: 4px; }
            "#,
        );

        let container = doc.create_node(Tag::Div);
        doc.set_class_list(container, "box");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "11111");
        doc.insert_node(container, run, std::ptr::null_mut());

        let form = doc.create_node(Tag::Div);
        let inp = doc.create_node(Tag::Input);
        doc.insert_node(form, inp, std::ptr::null_mut());

        doc.insert_node(doc.root, container, std::ptr::null_mut());
        doc.insert_node(doc.root, form, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Initial width of "11111" without tabular-nums = 5 * 8 = 40.
        assert_eq!((*run).applied.frame.unwrap().w, 40.0);

        // Toggling `.tnum` on a fixed-box ancestor must re-measure the `data-bake-text` leaf to 5 * 12 = 60.
        doc.set_class_list(container, "box tnum");
        doc.commit(390.0, 844.0);
        assert_eq!((*run).applied.frame.unwrap().w, 60.0);
        assert_eq!(inherited_underline_offset(run), Some(4.0));

        // Typing into `<input value="...">` must NOT dirty its parent with DIRTY_CHILDREN.
        doc.set_attr(inp, "value", Some("hello"));
        assert_eq!((*form).dirty & bake_core::node::DIRTY_CHILDREN, 0);
    }
}

#[test]
fn word_break_keep_all_preserves_cjk_words_in_min_content_flex_and_grid() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "keep-all-min-content",
            r#"
            .base { font-size: 16px; line-height: 20px; }
            .min-normal { width: min-content; }
            .min-keep { width: min-content; word-break: keep-all; }
            .min-keep-break-word { width: min-content; word-break: keep-all; overflow-wrap: break-word; }
            .min-keep-anywhere { width: min-content; word-break: keep-all; overflow-wrap: anywhere; }
            .narrow-flex { display: flex; flex-direction: row; width: 20px; }
            .flex-keep { word-break: keep-all; }
            .grid-min { display: grid; grid-template-columns: min-content 1fr; width: 200px; }
            .grid-keep { word-break: keep-all; }
            "#,
        );

        let make_text_div = |doc: &mut Doc, cls: &str, text: &str| {
            let el = doc.create_node(Tag::Div);
            doc.set_class_list(el, cls);
            let t = doc.create_node(Tag::Text);
            doc.set_text(t, text);
            doc.insert_node(el, t, std::ptr::null_mut());
            el
        };

        let normal = make_text_div(&mut doc, "base min-normal", "안녕하세요 세계");
        let keep = make_text_div(&mut doc, "base min-keep", "안녕하세요 세계");
        let keep_bw = make_text_div(&mut doc, "base min-keep-break-word", "안녕하세요 세계");
        let keep_any = make_text_div(&mut doc, "base min-keep-anywhere", "안녕하세요 세계");

        let flex_row = doc.create_node(Tag::Div);
        doc.set_class_list(flex_row, "base narrow-flex");
        let flex_item = make_text_div(&mut doc, "flex-keep", "안녕하세요 세계");
        doc.insert_node(flex_row, flex_item, std::ptr::null_mut());

        let grid = doc.create_node(Tag::Div);
        doc.set_class_list(grid, "base grid-min");
        let grid_cell = make_text_div(&mut doc, "grid-keep", "안녕하세요 세계");
        let grid_rest = make_text_div(&mut doc, "", "rest");
        doc.insert_node(grid, grid_cell, std::ptr::null_mut());
        doc.insert_node(grid, grid_rest, std::ptr::null_mut());

        doc.insert_node(doc.root, normal, std::ptr::null_mut());
        doc.insert_node(doc.root, keep, std::ptr::null_mut());
        doc.insert_node(doc.root, keep_bw, std::ptr::null_mut());
        doc.insert_node(doc.root, keep_any, std::ptr::null_mut());
        doc.insert_node(doc.root, flex_row, std::ptr::null_mut());
        doc.insert_node(doc.root, grid, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // `measure_fixed` uses 0.5 * font_size = 8px per char.
        // "안녕하세요" = 5 chars = 40px; single char = 8px.
        assert_eq!((*normal).applied.frame.unwrap().w, 8.0);
        assert_eq!((*keep).applied.frame.unwrap().w, 40.0);
        assert_eq!((*keep_bw).applied.frame.unwrap().w, 40.0);
        assert_eq!((*keep_any).applied.frame.unwrap().w, 8.0);
        assert_eq!((*flex_item).applied.frame.unwrap().w, 40.0);
        assert_eq!((*grid_cell).applied.frame.unwrap().w, 40.0);
    }
}
