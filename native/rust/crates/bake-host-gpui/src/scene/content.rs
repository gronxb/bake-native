//! Per-node paint content and inherited text shadows.

use std::collections::HashMap;

use bake_core::controls::ControlKind;
use crate::host::DesktopDoc as Doc;
use bake_core::node::Node;
use bake_core::tags::{
    Tag, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_IMAGE, VIEW_KIND_INPUT, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};

use crate::native_host::GpuiRetainedView;
use crate::text_edit::TextEditState;

use super::{resolve_physical_text_align, PaintContent};

#[derive(Clone, Copy)]
pub(super) struct PaintScale {
    pub x: f32,
    pub y: f32,
    pub font: f32,
}

impl PaintScale {
    pub fn new(x: f32, y: f32) -> Self {
        Self { x, y, font: (x * y).sqrt() }
    }

    pub fn sides(self, [t, r, b, l]: [f32; 4]) -> [f32; 4] {
        [t * self.y, r * self.x, b * self.y, l * self.x]
    }
}

pub(super) unsafe fn build_node_content(
    doc: &Doc,
    node: *mut Node,
    view: &GpuiRetainedView,
    paint: &bake_core::paint_effects::display::BoxPaint,
    vk: u32,
    text_edits: &HashMap<u64, TextEditState>,
    scale: PaintScale,
    effective_bg_argb: u32,
) -> PaintContent {
    let n = &*node;
    match vk {
        VIEW_KIND_TEXT => build_text_content(n, view, paint, scale, effective_bg_argb),
        VIEW_KIND_SVG => PaintContent::Svg {
            xml: n
                .custom
                .as_ref()
                .and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref()))
                .unwrap_or("")
                .to_owned(),
            color_argb: n.computed.inherited.color,
        },
        VIEW_KIND_IMAGE => build_image_content(doc, n, view, scale),
        VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA => {
            build_control_content(doc, node, text_edits, scale)
        }
        VIEW_KIND_CUSTOM | VIEW_KIND_VIDEO => {
            if let Some(frame) = n.custom.as_ref().and_then(|c| c.canvas.as_ref()) {
                PaintContent::Canvas(frame.clone())
            } else if n.kind == Tag::Custom && n.custom_type_id() == bake_core::custom_view::CUSTOM_TYPE_CHART {
                PaintContent::Chart {
                    points: n
                        .custom
                        .as_ref()
                        .and_then(|c| c.floats.as_deref())
                        .unwrap_or(&[])
                        .to_vec(),
                    line_color_argb: n.computed.line_color,
                }
            } else if let Some(c) = &n.custom {
                PaintContent::Custom {
                    layout_id: u64::from(n.layout_id),
                    type_id: c.type_id,
                    payload: c.payload.as_deref().unwrap_or("").to_owned(),
                    floats: c.floats.as_deref().unwrap_or(&[]).to_vec(),
                }
            } else {
                PaintContent::Box
            }
        }
        _ => PaintContent::Box,
    }
}

fn parse_family_csv(csv: &str) -> Vec<String> {
    csv.split(',')
        .map(|part| part.trim().trim_matches(|c| c == '"' || c == '\''))
        .filter(|part| !part.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

unsafe fn build_text_content(
    n: &Node,
    view: &GpuiRetainedView,
    paint: &bake_core::paint_effects::display::BoxPaint,
    scale: PaintScale,
    effective_bg_argb: u32,
) -> PaintContent {
    // Core commits the formatted display string and its resolved metrics together.
    let Some(runs) = &view.text_runs else { return PaintContent::Box };
    let [run, ..] = runs.runs.as_slice() else { return PaintContent::Box };
    let text_css = n.css_computed.as_ref().or_else(|| {
        if !n.parent.is_null() {
            (*n.parent).css_computed.as_ref()
        } else {
            None
        }
    });
    let font_family = text_css
        .map(|s| s.font_family.clone())
        .unwrap_or_else(|| std::sync::Arc::new(Vec::new()));
    let inline_boxes = paint
        .inline_boxes
        .iter()
        .map(|bx| super::InlineBoxRecord {
            frame: bake_core::style::Frame {
                x: bx.xywh[0] * scale.x,
                y: bx.xywh[1] * scale.y,
                w: bx.xywh[2] * scale.x,
                h: bx.xywh[3] * scale.y,
            },
            bg_argb: bx.bg_argb,
            border_colors: bx.border_colors,
            border_widths: scale.sides(bx.border_widths),
            border_styles: bx.border_styles,
            radii: bx.radii.map(|r| r * scale.font),
            opacity: bx.opacity,
            background_clip: bx.background_clip,
            border_is_ring: bx.border_is_ring,
        })
        .collect();
    let resolve_families = |csv: &str| {
        let parsed = parse_family_csv(csv);
        if parsed.is_empty() {
            font_family.clone()
        } else {
            std::sync::Arc::new(parsed)
        }
    };
    let fragments: Vec<super::StyledFragment> = if !paint.inline_texts.is_empty() {
        paint
            .inline_texts
            .iter()
            .filter_map(|cmd| {
                let src = runs.runs.get(cmd.run)?;
                let mut part = src.clone();
                part.text.clear();
                if cmd.is_ellipsis {
                    part.text.push('…');
                } else {
                    let slice = src.text.get(cmd.utf8_start..cmd.utf8_end)?;
                    part.text.push_str(slice);
                }
                part.font_size *= scale.font;
                part.letter_spacing *= scale.x;
                let families = resolve_families(&part.font_family);
                let frame = bake_core::style::Frame {
                    x: cmd.xywh[0] * scale.x,
                    y: cmd.xywh[1] * scale.y,
                    w: cmd.xywh[2] * scale.x,
                    h: cmd.xywh[3] * scale.y,
                };
                Some(super::StyledFragment {
                    frame,
                    baseline: cmd.baseline * scale.y,
                    rtl: cmd.rtl,
                    is_ellipsis: cmd.is_ellipsis,
                    run: part,
                    families,
                })
            })
            .collect()
    } else {
        n.text_fragments()
            .iter()
            .filter_map(|fragment| {
                let mut part = runs.runs.get(fragment.run)?.clone();
                if fragment.is_ellipsis {
                    part.text.clear();
                    part.text.push('…');
                } else {
                    part.text.clone_from(&fragment.text);
                }
                part.font_size *= scale.font;
                part.letter_spacing *= scale.x;
                let families = resolve_families(&part.font_family);
                let frame = bake_core::style::Frame {
                    x: (fragment.frame.x + runs.insets[3]) * scale.x,
                    y: (fragment.frame.y + runs.insets[0]) * scale.y,
                    w: fragment.frame.w * scale.x,
                    h: fragment.frame.h * scale.y,
                };
                Some(super::StyledFragment {
                    frame,
                    baseline: (fragment.baseline + runs.insets[0]) * scale.y,
                    rtl: fragment.rtl,
                    is_ellipsis: fragment.is_ellipsis,
                    run: part,
                    families,
                })
            })
            .collect()
    };
    PaintContent::Text {
        text: runs.runs.iter().map(|r| r.text.as_str()).collect(),
        fragments,
        inline_boxes,
        color_argb: run.argb,
        font_size: run.font_size * scale.font,
        font_family,
        smoothing: text_css.map_or(bake_css::CssFontSmoothing::Auto, |s| s.font_smoothing),
        font_weight: run.weight,
        font_synthesis_weight: text_css.map_or(true, |s| s.font_synthesis_weight),
        font_synthesis_style: text_css.map_or(true, |s| s.font_synthesis_style),
        italic: run.italic != 0,
        line_height: run.line_height * scale.y,
        text_align: resolve_physical_text_align(
            runs.text_align,
            text_css.map(|s| s.text_align),
            n.computed.inherited.direction == 1,
        ),
        max_lines: runs.max_lines,
        ellipsis: runs.text_overflow == 1,
        preserve_spaces: matches!(n.computed.inherited.white_space, 2 | 3),
        nowrap: n.computed.inherited.white_space == 1,
        word_break: n.computed.inherited.word_break,
        rtl: n.computed.inherited.direction == 1,
        bg_argb: effective_bg_argb,
        text_decoration: run.text_decoration,
        font_variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(
            n as *const Node,
        ),
        underline_offset: bake_core::text_extras::inherited_underline_offset(n as *const Node)
            .map(|v| v * scale.y),
        letter_spacing: run.letter_spacing * scale.x,
        insets: scale.sides(runs.insets),
    }
}

fn build_image_content(doc: &Doc, n: &Node, view: &GpuiRetainedView, scale: PaintScale) -> PaintContent {
    // A source-less image has layout and object positioning but no committed image payload.
    let spec = view.image.clone().unwrap_or_else(|| bake_host::OwnedImage {
        src: n.image_src.as_deref().unwrap_or_default().to_owned(),
        object_fit: n.computed.object_fit,
        pos_x_pct: n.computed.object_pos_x_pct,
        pos_x_px: n.computed.object_pos_x_px,
        pos_y_pct: n.computed.object_pos_y_pct,
        pos_y_px: n.computed.object_pos_y_px,
        insets: doc.layout.content_insets(n.layout_id),
    });
    PaintContent::Image {
        src: spec.src,
        object_fit: spec.object_fit,
        pos_x_pct: spec.pos_x_pct,
        pos_x_px: spec.pos_x_px * scale.x,
        pos_y_pct: spec.pos_y_pct,
        pos_y_px: spec.pos_y_px * scale.y,
        insets: scale.sides(spec.insets),
    }
}

unsafe fn build_control_content(
    doc: &Doc,
    node: *mut Node,
    text_edits: &HashMap<u64, TextEditState>,
    scale: PaintScale,
) -> PaintContent {
    let n = &*node;
    let Some(ctrl) = &n.control else {
        return PaintContent::Box;
    };
    // Desktop GPUI renders sliders with the shared CssSlider rather than a fake native slider.
    if matches!(
        ctrl.kind,
        ControlKind::Slider
            | ControlKind::Select
            | ControlKind::Color
            | ControlKind::Date
            | ControlKind::Time
            | ControlKind::DateTime
    ) {
        return PaintContent::Box;
    }
    let focused = doc.input.focused == node;
    let edit = text_edits.get(&u64::from(n.layout_id));
    let (cursor_utf8, selection_utf8, marked_utf8) = if let Some(ed) = edit {
        let sel = ed.selection_range(&ctrl.value);
        let cur = crate::text_edit::clamp_char_boundary(&ctrl.value, ed.cursor);
        let mk = ed.marked_range(&ctrl.value).map(|r| (r.start, r.end));
        (cur, (sel.start, sel.end), mk)
    } else {
        let end = ctrl.value.len();
        (end, (end, end), None)
    };
    let raw_insets = doc.layout.content_insets(n.layout_id);
    let scroll = edit.map(|ed| ed.view.scroll()).unwrap_or_default();
    PaintContent::Control {
        kind: ctrl.kind,
        fraction: crate::control_paint::fraction(ctrl),
        accent: n
            .css_computed
            .as_ref()
            .and_then(|s| s.fx.accent_color)
            .map(crate::control_paint::argb),
        value: ctrl.value.clone(),
        lines: doc.host.field_lines(n).cloned(),
        placeholder: ctrl.placeholder.clone(),
        checked: ctrl.checked,
        disabled: ctrl.disabled,
        secure: ctrl.secure,
        focused,
        focus_visible: focused && doc.input.focus_visible,
        cursor_utf8,
        selection_utf8,
        marked_utf8,
        color_argb: n.computed.inherited.color,
        placeholder_color_argb: bake_core::text_extras::placeholder_color_argb(node),
        font_variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(node),
        font_size: n.computed.inherited.font_size * scale.font,
        font_weight: n.computed.inherited.font_weight,
        text_align: n.computed.inherited.text_align,
        letter_spacing: n.computed.inherited.letter_spacing * scale.x,
        insets: scale.sides(raw_insets),
        scroll: crate::text_field::Scroll {
            x: scroll.x * scale.x,
            y: scroll.y * scale.y,
        },
        dark_mode: doc.dark_mode,
    }
}

pub(super) unsafe fn paint_effects(
    n: &Node,
    content: &PaintContent,
) -> bake_css::Rare<bake_css::EffectsStyle> {
    let mut fx = n.css_computed.as_ref().map(|s| s.fx.clone()).unwrap_or_default();
    if matches!(content, PaintContent::Text { .. }) {
        inherit_text_shadow(n, &mut fx);
    }
    fx
}

unsafe fn inherit_text_shadow(
    n: &Node,
    css_effects: &mut bake_css::Rare<bake_css::EffectsStyle>,
) {
    // CSS `text-shadow` is inherited; anonymous text nodes (`data-bake-text`) have no
    // `css_computed` of their own, so inherit `text_shadow` from the nearest ancestor that sets it.
    if !css_effects.text_shadow.is_empty() {
        return;
    }
    let mut anc = n.parent;
    while !anc.is_null() {
        let an = &*anc;
        if let Some(cs) = &an.css_computed {
            if !cs.fx.text_shadow.is_empty() {
                css_effects.write().text_shadow = cs.fx.text_shadow.clone();
                break;
            }
        }
        anc = an.parent;
    }
}

pub(super) unsafe fn has_subpixel_transform(node: *const Node, dpr: f32) -> bool {
    let dpr = dpr.max(1.0);
    let is_frac = |v: f32| {
        let f = (v * dpr).fract().abs();
        f > 1e-3 && (1.0 - f) > 1e-3
    };
    let mut cur = node;
    while !cur.is_null() {
        let ct = (*cur).computed.transform;
        if is_frac(ct.tx) || is_frac(ct.ty) {
            return true;
        }
        cur = (*cur).parent;
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::native_host::GpuiNativeHost;

    #[test]
    fn scales_vertical_and_horizontal_sides_separately() {
        let scale = PaintScale::new(2., 8.);
        assert_eq!(scale.sides([1., 2., 3., 4.]), [8., 4., 24., 8.]);
        assert_eq!(scale.font, 4.);
    }

    #[test]
    fn keeps_box_shadows_and_filter_chains() {
        unsafe {
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
            doc.set_stylesheet("test", ".box { box-shadow: 0 2px 3px red; filter: blur(5px); backdrop-filter: blur(4px); }");
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "class", Some("box"));
            doc.insert_node(doc.root, node, std::ptr::null_mut());
            doc.commit(320., 480.);
            let fx = paint_effects(&*node, &PaintContent::Box);
            assert_eq!(fx.box_shadow.len(), 1);
            assert_eq!(fx.filter, [bake_css::CssFilterOp::Blur(5.0)]);
            assert_eq!(fx.backdrop_filter, [bake_css::CssFilterOp::Blur(4.0)]);
        }
    }

    #[test]
    fn wrapped_fragments_keep_their_own_face_and_color() {
        unsafe {
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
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
            let view = doc.host.retained(&*p).unwrap();
            let paint = view.paint_list().unwrap().box_paint().unwrap();
            let PaintContent::Text { text, fragments, .. } =
                build_text_content(&*p, view, &paint, PaintScale::new(1., 1.), 0) else { panic!("expected Text") };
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
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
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
            let view = doc.host.retained(&*p).unwrap();
            let paint = view.paint_list().unwrap().box_paint().unwrap();
            let PaintContent::Text {
                fragments,
                inline_boxes,
                font_variant_numeric,
                underline_offset,
                ..
            } = build_text_content(&*p, view, &paint, PaintScale::new(1., 1.), 0)
            else {
                panic!("expected Text")
            };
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
            let _ = (font_variant_numeric, underline_offset);
        }
    }

    #[test]
    fn inline_paragraph_preserves_text_shadow_underline_offset_tabular_nums_and_per_side_borders() {
        unsafe {
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
            doc.styled_measure = Some(|_, _, text, size, _, _, _, _, _, _| {
                Some((text.chars().count() as f32 * (size * 0.5), size * 1.25))
            });
            doc.set_stylesheet(
                "test",
                r#"
                .p {
                    width: 240px;
                    font-size: 16px;
                    line-height: 24px;
                    font-variant-numeric: tabular-nums;
                    text-underline-offset: 3px;
                    text-shadow: 1px 2px 3px #112233;
                }
                .pill {
                    padding: 1px 4px;
                    border: 1px dashed #ff0000;
                    border-right-color: #00ff00;
                    text-decoration: underline;
                    letter-spacing: 0.5px;
                }
                "#,
            );
            let p = doc.create_node(Tag::Text);
            doc.set_attr(p, "class", Some("p"));
            doc.insert_node(doc.root, p, std::ptr::null_mut());
            let pill = doc.create_node(Tag::Text);
            doc.set_attr(pill, "class", Some("pill"));
            doc.set_text(pill, "1234 😀");
            doc.insert_node(p, pill, std::ptr::null_mut());

            doc.commit(320., 480.);
            let view = doc.host.retained(&*p).unwrap();
            let paint = view.paint_list().unwrap().box_paint().unwrap();
            let content = build_text_content(&*p, view, &paint, PaintScale::new(1., 1.), 0);
            let fx = paint_effects(&*p, &content);
            assert_eq!(fx.text_shadow.len(), 1);
            let PaintContent::Text {
                fragments,
                inline_boxes,
                font_variant_numeric,
                underline_offset,
                ..
            } = content
            else {
                panic!("expected Text")
            };
            assert_ne!(font_variant_numeric, 0);
            assert_eq!(underline_offset, Some(3.0));
            assert_eq!(inline_boxes.len(), 1);
            assert_eq!(inline_boxes[0].border_colors[0], 0xffff_0000);
            assert_eq!(inline_boxes[0].border_colors[1], 0xff00_ff00);
            assert_eq!(inline_boxes[0].border_styles, [1; 4]);
            assert_eq!(fragments.len(), 1);
            assert_eq!(fragments[0].run.text, "1234 😀");
            assert_eq!(fragments[0].run.text_decoration & 1, 1);
            assert!((fragments[0].run.letter_spacing - 0.5).abs() < 1e-4);
        }
    }

    #[test]
    fn inline_ellipsis_uses_block_style_rather_than_cut_span_style() {
        unsafe {
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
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
            let view = doc.host.retained(&*p).unwrap();
            let paint = view.paint_list().unwrap().box_paint().unwrap();
            let PaintContent::Text { text, fragments, .. } =
                build_text_content(&*p, view, &paint, PaintScale::new(1., 1.), 0)
            else {
                panic!("expected Text")
            };
            assert_eq!(text, "BIG RED OVERFLOWING SPAN", "synthetic block ellipsis run must not alter plain text");
            let ell = fragments.iter().find(|f| f.is_ellipsis).expect("ellipsis fragment");
            assert_eq!(ell.run.text, "…");
            assert_eq!(ell.run.font_size, 16.0);
            assert_eq!(ell.run.weight, 400);
            assert_eq!(ell.run.argb, 0xff11_2233);
        }
    }

    #[test]
    fn build_text_content_strips_trailing_preserved_newline_without_mutating_dom() {
        unsafe {
            let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
            doc.set_stylesheet(
                "test",
                ".pw { white-space: pre-wrap; } .pl { white-space: pre-line; }",
            );
            let root = doc.root;

            let pw1 = doc.create_node(Tag::Text);
            doc.set_attr(pw1, "class", Some("pw"));
            doc.set_text(pw1, "Hello\n");
            doc.insert_node(root, pw1, std::ptr::null_mut());

            let pw2 = doc.create_node(Tag::Text);
            doc.set_attr(pw2, "class", Some("pw"));
            doc.set_text(pw2, "Hello\n\n");
            doc.insert_node(root, pw2, std::ptr::null_mut());

            let pl1 = doc.create_node(Tag::Text);
            doc.set_attr(pl1, "class", Some("pl"));
            doc.set_text(pl1, "Hello\n   ");
            doc.insert_node(root, pl1, std::ptr::null_mut());

            doc.commit(320.0, 480.0);

            let display_text = |node: *mut Node| {
                let view = doc.host.retained(&*node).unwrap();
                let paint = view.paint_list().unwrap().box_paint().unwrap();
                match build_text_content(&*node, view, &paint, PaintScale::new(1., 1.), 0) {
                    PaintContent::Text { text, .. } => text,
                    _ => panic!("expected Text"),
                }
            };
            assert_eq!(display_text(pw1), "Hello");
            assert_eq!(display_text(pw2), "Hello\n");
            assert_eq!(display_text(pl1), "Hello");
            assert_eq!((*pw1).text.as_deref(), Some("Hello\n"));
            assert_eq!((*pw2).text.as_deref(), Some("Hello\n\n"));
            assert_eq!((*pl1).text.as_deref(), Some("Hello\n   "));
        }
    }
}
