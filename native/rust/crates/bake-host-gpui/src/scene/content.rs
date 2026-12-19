//! Per-node `PaintContent`, inherited `text-shadow`, and filtered-child extraction for `scene`.

use std::collections::HashMap;

use bake_core::controls::ControlKind;
use bake_core::doc::{apply_text_transform, Doc};
use bake_core::node::Node;
use bake_core::tags::{
    Tag, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_IMAGE, VIEW_KIND_INPUT, VIEW_KIND_SVG,
    VIEW_KIND_TEXT, VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO, VIEW_KIND_VIEW,
};

use crate::text_edit::TextEditState;

use super::{resolve_physical_text_align, PaintContent};

pub(super) unsafe fn build_node_content(
    doc: &Doc,
    node: *mut Node,
    n: &Node,
    vk: u32,
    text_edits: &HashMap<usize, TextEditState>,
    scale_x: f32,
    scale_y: f32,
    font_scale: f32,
    effective_bg_argb: u32,
) -> PaintContent {
    match vk {
        VIEW_KIND_TEXT => build_text_content(doc, n, scale_x, scale_y, font_scale, effective_bg_argb),
        VIEW_KIND_SVG => PaintContent::Svg {
            xml: n
                .custom
                .as_ref()
                .and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref()))
                .unwrap_or("")
                .to_owned(),
            color_argb: n.computed.inherited.color,
        },
        VIEW_KIND_IMAGE => build_image_content(doc, n, scale_x, scale_y),
        VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA => {
            build_control_content(doc, node, n, text_edits, scale_x, scale_y, font_scale)
        }
        VIEW_KIND_CUSTOM | VIEW_KIND_VIDEO => {
            if let Some(frame) = n.custom.as_ref().and_then(|c| c.canvas.as_ref()) {
                PaintContent::Canvas(frame.clone())
            } else if n.kind == Tag::Chart {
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

unsafe fn build_text_content(
    doc: &Doc,
    n: &Node,
    scale_x: f32,
    scale_y: f32,
    font_scale: f32,
    effective_bg_argb: u32,
) -> PaintContent {
    let meta = n.applied.text_meta;
    let transformed = if let Some(bal) = n.balanced_text.as_deref() {
        bal.to_owned()
    } else {
        let raw_text = n.text.as_deref().unwrap_or("");
        let tt_mode = meta.map_or(n.computed.inherited.text_transform, |m| m.text_transform);
        let tt = apply_text_transform(raw_text, tt_mode);
        let trimmed = bake_core::doc::flex_trimmed_text(n, tt.as_ref());
        bake_core::doc::strip_display_trailing_hard_break(trimmed, n.computed.inherited.white_space)
            .to_owned()
    };
    let font_size = meta.map_or(n.computed.inherited.font_size, |m| m.font_size) * font_scale;
    let line_height = meta.map_or(n.computed.inherited.line_height, |m| m.line_height) * scale_y;
    let max_lines = meta.map_or(
        if n.computed.inherited.white_space == 1 {
            1
        } else {
            n.computed.number_of_lines
        },
        |m| m.max_lines,
    );
    let raw_insets = meta.map_or_else(
        || doc.layout.content_insets(n.layout_id),
        |m| [m.inset_top, m.inset_right, m.inset_bottom, m.inset_left],
    );
    let insets = [
        raw_insets[0] * scale_y,
        raw_insets[1] * scale_x,
        raw_insets[2] * scale_y,
        raw_insets[3] * scale_x,
    ];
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
    PaintContent::Text {
        text: transformed,
        color_argb: meta.map_or(n.computed.inherited.color, |m| m.argb),
        font_size,
        font_family,
        smoothing: text_css.map_or(bake_css::CssFontSmoothing::Auto, |s| s.font_smoothing),
        font_weight: meta.map_or(n.computed.inherited.font_weight, |m| m.weight),
        font_synthesis_weight: text_css.map_or(true, |s| s.font_synthesis_weight),
        font_synthesis_style: text_css.map_or(true, |s| s.font_synthesis_style),
        italic: meta.map_or(n.computed.inherited.font_style != 0, |m| m.italic != 0),
        line_height,
        text_align: resolve_physical_text_align(
            meta.map_or(n.computed.inherited.text_align, |m| m.text_align),
            text_css.map(|s| s.text_align),
            n.computed.inherited.direction == 1,
        ),
        max_lines,
        ellipsis: meta.map_or(
            n.computed.text_overflow == 1 || n.computed.number_of_lines > 0,
            |m| m.text_overflow == 1,
        ),
        preserve_spaces: matches!(n.computed.inherited.white_space, 2 | 3),
        nowrap: n.computed.inherited.white_space == 1,
        word_break: n.computed.inherited.word_break,
        rtl: n.computed.inherited.direction == 1,
        bg_argb: effective_bg_argb,
        text_decoration: meta.map_or(n.computed.text_decoration, |m| m.text_decoration),
        font_variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(
            n as *const Node,
        ),
        underline_offset: bake_core::text_extras::inherited_underline_offset(n as *const Node)
            .map(|v| v * scale_y),
        letter_spacing: meta.map_or(n.computed.inherited.letter_spacing, |m| m.letter_spacing)
            * scale_x,
        insets,
    }
}

fn build_image_content(doc: &Doc, n: &Node, scale_x: f32, scale_y: f32) -> PaintContent {
    if let Some((src, spec)) = &n.applied.image_spec {
        PaintContent::Image {
            src: src.clone(),
            object_fit: spec.object_fit,
            pos_x_pct: spec.pos_x_pct,
            pos_x_px: spec.pos_x_px * scale_x,
            pos_y_pct: spec.pos_y_pct,
            pos_y_px: spec.pos_y_px * scale_y,
            insets: [
                spec.inset_top * scale_y,
                spec.inset_right * scale_x,
                spec.inset_bottom * scale_y,
                spec.inset_left * scale_x,
            ],
        }
    } else {
        let raw_insets = doc.layout.content_insets(n.layout_id);
        PaintContent::Image {
            src: n.image_src.as_deref().unwrap_or("").to_owned(),
            object_fit: n.computed.object_fit,
            pos_x_pct: n.computed.object_pos_x_pct,
            pos_x_px: n.computed.object_pos_x_px * scale_x,
            pos_y_pct: n.computed.object_pos_y_pct,
            pos_y_px: n.computed.object_pos_y_px * scale_y,
            insets: [
                raw_insets[0] * scale_y,
                raw_insets[1] * scale_x,
                raw_insets[2] * scale_y,
                raw_insets[3] * scale_x,
            ],
        }
    }
}

unsafe fn build_control_content(
    doc: &Doc,
    node: *mut Node,
    n: &Node,
    text_edits: &HashMap<usize, TextEditState>,
    scale_x: f32,
    scale_y: f32,
    font_scale: f32,
) -> PaintContent {
    let Some(ctrl) = &n.control else {
        return PaintContent::Box;
    };
    let focused = doc.input.focused == node;
    let edit = text_edits.get(&(node as usize));
    let (cursor_utf8, selection_utf8, marked_utf8) = if let Some(ed) = edit {
        let sel = ed.selection_range(&ctrl.value);
        let cur = crate::text_edit::clamp_char_boundary(&ctrl.value, ed.cursor);
        let mk = ed.marked_range.as_ref().map(|r| {
            (
                crate::text_edit::clamp_char_boundary(&ctrl.value, r.start),
                crate::text_edit::clamp_char_boundary(&ctrl.value, r.end),
            )
        });
        (cur, (sel.start, sel.end), mk)
    } else {
        let end = ctrl.value.len();
        (end, (end, end), None)
    };
    let raw_insets = doc.layout.content_insets(n.layout_id);
    PaintContent::Control {
        kind: ctrl.kind,
        fraction: crate::control_paint::fraction(ctrl, n.get_attr("max")),
        select_arrow: ctrl.kind == ControlKind::Select && !bake_core::doc::author_select(n),
        accent: n
            .css_computed
            .as_ref()
            .and_then(|s| s.fx.accent_color)
            .map(crate::control_paint::argb),
        // A select shows its selected option's label, not its value.
        value: match (ctrl.kind, n.custom.as_ref().and_then(|c| c.payload.as_deref())) {
            (ControlKind::Select, Some(p)) => bake_core::controls::SelectOptions::parse(p)
                .map_or_else(|| ctrl.value.clone(), |o| o.selected_label(&ctrl.value).to_owned()),
            _ => ctrl.value.clone(),
        },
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
        font_size: n.computed.inherited.font_size * font_scale,
        font_weight: n.computed.inherited.font_weight,
        text_align: n.computed.inherited.text_align,
        letter_spacing: n.computed.inherited.letter_spacing * scale_x,
        insets: [
            raw_insets[0] * scale_y,
            raw_insets[1] * scale_x,
            raw_insets[2] * scale_y,
            raw_insets[3] * scale_x,
        ],
        dark_mode: doc.dark_mode,
    }
}

pub(super) unsafe fn inherit_text_shadow(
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

pub(super) unsafe fn collect_filtered_children(
    n: &Node,
    vk: u32,
    has_filter: bool,
    scale_x: f32,
    scale_y: f32,
    font_scale: f32,
) -> (Vec<crate::effects::EffectChildBox>, bool) {
    let mut effect_children = Vec::new();
    if !(has_filter && !n.children.is_empty() && vk == VIEW_KIND_VIEW) {
        return (effect_children, false);
    }
    let all_simple = n.children.iter().all(|&c| {
        let cn = &*c;
        !cn.removed
            && !cn.computed.is_hidden()
            && cn.effective_view_kind() == VIEW_KIND_VIEW
            && cn.children.is_empty()
            && cn.text.is_none()
            && !cn.computed.has_transform
            && cn.handlers == 0
    });
    if !all_simple {
        return (effect_children, false);
    }
    for &c in &n.children {
        let cn = &*c;
        let cf = cn.applied.frame.unwrap_or_default();
        effect_children.push(crate::effects::EffectChildBox {
            x: cf.x * scale_x,
            y: cf.y * scale_y,
            w: cf.w * scale_x,
            h: cf.h * scale_y,
            radii: [
                cn.computed.border_radius_tl * font_scale,
                cn.computed.border_radius_tr * font_scale,
                cn.computed.border_radius_br * font_scale,
                cn.computed.border_radius_bl * font_scale,
            ],
            bg_argb: cn.computed.background_color,
            border_widths: [
                cn.computed.border_width_top * scale_y,
                cn.computed.border_width_right * scale_x,
                cn.computed.border_width_bottom * scale_y,
                cn.computed.border_width_left * scale_x,
            ],
            border_color: cn.computed.active_border_color(),
            css_background: cn
                .css_computed
                .as_ref()
                .map(|s| s.bg.clone())
                .unwrap_or_default(),
            svg_rgba: None,
        });
    }
    (effect_children, true)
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
    use bake_core::doc::HostCallbacks;

    #[test]
    fn build_text_content_strips_trailing_preserved_newline_without_mutating_dom() {
        unsafe {
            let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
            doc.set_stylesheet(
                "test",
                ".pw { white-space: pre-wrap; } .pl { white-space: pre-line; }",
            );
            let root = doc.root;

            let pw1 = doc.create_node(Tag::P);
            doc.set_attr(pw1, "class", Some("pw"));
            doc.set_text(pw1, "Hello\n");
            doc.insert_node(root, pw1, std::ptr::null_mut());

            let pw2 = doc.create_node(Tag::P);
            doc.set_attr(pw2, "class", Some("pw"));
            doc.set_text(pw2, "Hello\n\n");
            doc.insert_node(root, pw2, std::ptr::null_mut());

            let pl1 = doc.create_node(Tag::P);
            doc.set_attr(pl1, "class", Some("pl"));
            doc.set_text(pl1, "Hello\n   ");
            doc.insert_node(root, pl1, std::ptr::null_mut());

            doc.commit(320.0, 480.0);

            let PaintContent::Text { text: t_pw1, .. } =
                build_text_content(&doc, &*pw1, 1.0, 1.0, 1.0, 0)
            else {
                panic!("expected Text");
            };
            let PaintContent::Text { text: t_pw2, .. } =
                build_text_content(&doc, &*pw2, 1.0, 1.0, 1.0, 0)
            else {
                panic!("expected Text");
            };
            let PaintContent::Text { text: t_pl1, .. } =
                build_text_content(&doc, &*pl1, 1.0, 1.0, 1.0, 0)
            else {
                panic!("expected Text");
            };

            assert_eq!(t_pw1, "Hello");
            assert_eq!(t_pw2, "Hello\n");
            assert_eq!(t_pl1, "Hello");
            assert_eq!((*pw1).text.as_deref(), Some("Hello\n"));
            assert_eq!((*pw2).text.as_deref(), Some("Hello\n\n"));
            assert_eq!((*pl1).text.as_deref(), Some("Hello\n   "));
        }
    }
}
