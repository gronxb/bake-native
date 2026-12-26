use std::ffi::c_void;
use std::sync::atomic::{AtomicU8, Ordering};

mod support;
use support::mock_doc;
use support::MockDoc as Doc;
use bake_host::HostCall;
use bake_core::baked::{encode_baked_from_doc, load_baked};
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
    let mut doc = mock_doc();
    unsafe { doc.hooks_mut().measure_text = Some(measure_fixed); }
    doc.dpr = 1.0;
    doc
}

/// Chromium's own style sheet gives every placeholder `#757575`, in light and in dark, whatever the
/// text color of the field is. The core names that color, so no host falls back to one of its own.
#[test]
fn a_placeholder_without_a_color_has_the_browser_default() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet("text-color", "input { color: #f2f2f2; }");
        let input = doc.create_node(Tag::TextInput);
        doc.set_attr(input, "placeholder", Some("One line"));
        let area = doc.create_node(Tag::TextInput);
        doc.set_attr(area, "multiline", Some("true"));
        doc.set_attr(area, "placeholder", Some("Many lines"));
        doc.insert_node(doc.root, input, std::ptr::null_mut());
        doc.insert_node(doc.root, area, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!(placeholder_color_argb(input), Some(0xFF75_7575));
        assert_eq!(placeholder_color_argb(area), Some(0xFF75_7575));
    }
}

/// `placeholderTextColor` of a `TextInput`. Its alpha counts once.
#[test]
fn the_placeholder_text_color_of_a_field_reaches_its_control() {
    unsafe {
        let mut doc = make_doc();
        let input = doc.create_node(Tag::TextInput);
        doc.set_attr(input, "placeholder", Some("One line"));
        doc.set_attr(input, "placeholderTextColor", Some("#9A9A9A"));
        let area = doc.create_node(Tag::TextInput);
        doc.set_attr(area, "multiline", Some("true"));
        doc.set_attr(area, "placeholder", Some("Many lines"));
        doc.set_attr(area, "placeholderTextColor", Some("#9A9A9A80"));
        doc.insert_node(doc.root, input, std::ptr::null_mut());
        doc.insert_node(doc.root, area, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        assert_eq!(placeholder_color_argb(input), Some(0xFF9A_9A9A));
        assert_eq!(placeholder_color_argb(area), Some(0x809A_9A9A));

        doc.set_attr(input, "placeholderTextColor", Some("#112233"));
        doc.commit(390.0, 844.0);
        assert_eq!(placeholder_color_argb(input), Some(0xFF11_2233));

        // Without the prop, and with a value that is no color, the default is back.
        for none in [None, Some("no color")] {
            doc.set_attr(input, "placeholderTextColor", none);
            doc.commit(390.0, 844.0);
            assert_eq!(placeholder_color_argb(input), Some(0xFF75_7575), "{none:?}");
        }
    }
}

/// The first screen of a `.baked` file is drawn before JavaScript runs. 0 is transparent for a host, so the first
/// patch of a field must already have the color.
#[test]
fn a_field_of_a_baked_first_screen_has_its_placeholder_color_in_the_first_patch() {
    let css = ".rule::placeholder { color: #336699; }";
    let cases = [
        ("", None, false, 0xFF75_7575),
        ("", None, true, 0xFF75_7575),
        ("", Some("#9A9A9A80"), false, 0x809A_9A9A),
        ("rule", None, true, 0xFF33_6699),
    ];
    let bytes = unsafe {
        let mut src = make_doc();
        for (class, prop, multiline, _) in cases {
            let field = src.create_node(Tag::TextInput);
            src.set_class_list(field, class);
            src.set_attr(field, "multiline", multiline.then_some("true"));
            src.set_attr(field, "placeholder", Some("Name"));
            src.set_attr(field, "placeholderTextColor", prop);
            src.insert_node(src.root, field, std::ptr::null_mut());
        }
        encode_baked_from_doc(&src, css, 0, 0, 390.0, 844.0)
    };
    let mut doc = make_doc();
    load_baked(&mut doc, &bytes, None).expect("load .baked");
    unsafe { doc.commit(390.0, 844.0) };

    let patches: Vec<_> = doc
        .host
        .calls
        .iter()
        .filter_map(|call| match call {
            HostCall::SetControl { patch, .. } => Some((patch.placeholder.as_str(), patch.placeholder_argb)),
            _ => None,
        })
        .collect();
    assert_eq!(patches, cases.map(|(.., color)| ("Name", color)), "one patch for each field, with its color");
}

/// The prop wins over the rule as an inline style does, but only for the color: the opacity of the rule stays.
#[test]
fn the_placeholder_text_color_wins_over_the_color_of_a_rule() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "rules",
            "input { color: #204060; } input::placeholder { color: red; } .half::placeholder { opacity: 0.5; }
             .none::placeholder { color: transparent; }",
        );
        let add = |doc: &mut Doc, class: &str, prop: Option<&str>| {
            let input = doc.create_node(Tag::TextInput);
            doc.set_class_list(input, class);
            doc.set_attr(input, "placeholder", Some("Name"));
            doc.set_attr(input, "placeholderTextColor", prop);
            doc.insert_node(doc.root, input, std::ptr::null_mut());
            input
        };
        let cases = [
            ("", None, 0xFFFF_0000),
            ("", Some("#9A9A9A"), 0xFF9A_9A9A),
            ("", Some("currentcolor"), 0xFF20_4060),
            ("half", Some("#9A9A9A"), 0x809A_9A9A),
            // A transparent placeholder is a color too, not a missing one.
            ("none", None, 0),
        ];
        let inputs = cases.map(|(class, prop, _)| add(&mut doc, class, prop));
        doc.commit(390.0, 844.0);
        for (input, (class, prop, color)) in inputs.into_iter().zip(cases) {
            assert_eq!(placeholder_color_argb(input), Some(color), "{class} {prop:?}");
        }
        // Only a text field has a placeholder.
        let switch = doc.create_node(Tag::Switch);
        assert_eq!(placeholder_color_argb(switch), None);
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

        let inp1 = doc.create_node(Tag::TextInput);
        doc.set_attr(inp1, "placeholder", Some("Default mix"));
        let native = doc.create_node(Tag::TextInput);
        doc.set_class_list(native, "muted");
        doc.insert_node(doc.root, native, std::ptr::null_mut());
        let inp2 = doc.create_node(Tag::TextInput);
        doc.set_class_list(inp2, "muted");
        doc.set_attr(inp2, "placeholder", Some("Muted"));
        let ta = doc.create_node(Tag::TextInput);
        doc.set_attr(ta, "multiline", Some("true"));
        doc.set_class_list(ta, "muted");
        doc.set_attr(ta, "placeholder", Some("Area"));

        doc.insert_node(doc.root, inp1, std::ptr::null_mut());
        doc.insert_node(doc.root, inp2, std::ptr::null_mut());
        doc.insert_node(doc.root, ta, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // Preflight `color-mix(in oklab, currentcolor 50%, transparent)` -> #204060 at 50% alpha (0x80).
        assert_eq!(placeholder_color_argb(inp1), Some(0x8020_4060));
        // Author `.muted::placeholder` -> #8090a0 * opacity 0.5 -> alpha 0x80.
        assert_eq!(placeholder_color_argb(native), Some(0x8080_90A0));
        assert!((*native).children.is_empty());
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

        let parent = doc.create_node(Tag::View);
        doc.set_class_list(parent, "parent");
        let child = doc.create_node(Tag::Text);
        doc.set_class_list(child, "child");
        doc.set_text(child, "12345");
        let explicit = doc.create_node(Tag::Text);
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
        let plain = doc.create_node(Tag::TextInput);
        doc.set_attr(plain, "placeholder", Some("Plain"));
        let op_only = doc.create_node(Tag::TextInput);
        doc.set_class_list(op_only, "op-only");
        doc.set_attr(op_only, "placeholder", Some("Half"));
        doc.insert_node(doc.root, plain, std::ptr::null_mut());
        doc.insert_node(doc.root, op_only, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

        // No color/opacity declared on `::placeholder` -> the browser's default.
        assert_eq!(placeholder_color_argb(plain), Some(0xFF75_7575));
        // Opacity-only `::placeholder` scales Chromium UA gray (#757575), not input text color.
        assert_eq!(placeholder_color_argb(op_only), Some(0x8075_7575));
    }
}

#[test]
fn dynamic_updates_propagate_numeric_and_underline_offset() {
    unsafe {
        let mut doc = make_doc();
        doc.set_stylesheet(
            "dyn",
            r#"
            .tnum { font-variant-numeric: tabular-nums; text-underline-offset: 6px; }
            "#,
        );

        let wrap = doc.create_node(Tag::View);
        let child_span = doc.create_node(Tag::Text);
        doc.set_text(child_span, "12345");
        doc.insert_node(wrap, child_span, std::ptr::null_mut());

        doc.insert_node(doc.root, wrap, std::ptr::null_mut());
        doc.commit(390.0, 844.0);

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

        let container = doc.create_node(Tag::View);
        doc.set_class_list(container, "box");
        let run = doc.create_node(Tag::Text);
        doc.set_attr(run, "data-bake-text", Some("1"));
        doc.set_text(run, "11111");
        doc.insert_node(container, run, std::ptr::null_mut());

        let form = doc.create_node(Tag::View);
        let inp = doc.create_node(Tag::TextInput);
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
            let el = doc.create_node(Tag::View);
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

        let flex_row = doc.create_node(Tag::View);
        doc.set_class_list(flex_row, "base narrow-flex");
        let flex_item = make_text_div(&mut doc, "flex-keep", "안녕하세요 세계");
        doc.insert_node(flex_row, flex_item, std::ptr::null_mut());

        let grid = doc.create_node(Tag::View);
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
