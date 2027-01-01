//! Paint scene traversal, z-ordering, chrome extraction, and scroll container measurement.

use std::collections::HashMap;

use crate::host::StudioHost;
use bake_core::doc::{apply_text_transform, Doc};
use bake_core::node::{list_slot_offset, Node};
use bake_core::sticky::{POSITION_FIXED, POSITION_STICKY};
use bake_core::style::{Frame, Transform2D};
use bake_core::custom_view::{CUSTOM_TYPE_CHART, CUSTOM_TYPE_SWIFTUI};
use bake_core::tags::{
    Tag, VIEW_KIND_CONTROL, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_INPUT,
    VIEW_KIND_LIST, VIEW_KIND_SCROLL, VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_TEXT,
    VIEW_KIND_TEXTAREA, VIEW_KIND_VIDEO,
};

use crate::dto::{
    BgImageDto, GradientDto, PaintContentDto, PaintRecordDto, ScrollContainerDto, ShadowDto,
};
use crate::format::{
    classify_record_transform, clean_f32, control_kind_name, intersect, tag_name, transform_aabb,
};

#[derive(Clone, Copy)]
pub(crate) struct PaintInherit {
    pub transform: Transform2D,
    pub acc_scroll: (f32, f32),
    pub nearest_scroll: (f32, f32),
    pub nearest_scroll_vp: (f32, f32),
    pub clip: Option<Frame>,
    pub opacity: f32,
    pub inside_clipped_ancestor: bool,
}

pub(crate) struct PaintWalkState<'a> {
    pub ptr_to_id: &'a HashMap<usize, u32>,
    pub world_frames: &'a mut HashMap<usize, Frame>,
    pub max_content_x: &'a mut f32,
    pub max_content_y: &'a mut f32,
    pub scroll_containers: &'a mut Vec<ScrollContainerDto>,
    pub out: &'a mut Vec<PaintRecordDto>,
    pub chrome_out: &'a mut Vec<PaintRecordDto>,
}

pub(crate) unsafe fn sort_by_z(children: &[*mut Node]) -> Vec<*mut Node> {
    let mut indexed: Vec<(i32, u8, usize, *mut Node)> = children
        .iter()
        .enumerate()
        .map(|(i, &c)| {
            let z = (*c).computed.z_index;
            let sticky_rank = u8::from(
                z == 0 && matches!((*c).computed.position, POSITION_STICKY | POSITION_FIXED),
            );
            (z, sticky_rank, i, c)
        })
        .collect();
    indexed.sort_by_key(|&(z, sticky_rank, i, _)| (z, sticky_rank, i));
    indexed.into_iter().map(|(_, _, _, c)| c).collect()
}

pub(crate) unsafe fn measure_scroll_content(node: *const Node) -> (f32, f32) {
    let n = &*node;
    let raw = n.applied.frame.unwrap_or_default();
    let mut cw = raw.w;
    let mut ch = raw.h;
    if n.effective_view_kind() == VIEW_KIND_LIST && n.computed.list_item_height > 0.0 {
        let count = n.computed.list_item_count.max(n.children.len() as u32) as f32;
        let extent = count * n.computed.list_item_height;
        if n.computed.list_horizontal {
            cw = cw.max(extent);
        } else {
            ch = ch.max(extent);
        }
    }
    for &c in &n.children {
        if c.is_null() || (*c).removed || (*c).computed.is_hidden() {
            continue;
        }
        let cf = (*c).applied.frame.unwrap_or_default();
        let (sdx, sdy) = list_slot_offset(c);
        cw = cw.max(cf.x + sdx + cf.w);
        ch = ch.max(cf.y + sdy + cf.h);
    }
    (cw, ch)
}

pub(crate) fn header_visible_height(payload: &str, raw_h: f32, root_sy: f32) -> f32 {
    let large = payload.contains("\"largeTitle\":true");
    let transparent = payload.contains("\"transparent\":true");
    if transparent {
        if large && root_sy < 24.0 { 56.0 } else { 44.0 }
    } else if raw_h > 0.0 {
        if large && root_sy >= 24.0 { 44.0 } else { raw_h }
    } else {
        44.0
    }
}

pub(crate) fn tabbar_height(raw_h: f32) -> f32 {
    if raw_h > 0.0 { raw_h } else { 52.0 }
}

pub(crate) fn compute_content_clip(
    overflow_x: u8,
    overflow_y: u8,
    is_axis_aligned: bool,
    record_bounds: Frame,
    world_box: Frame,
    border_widths: [f32; 4],
    effective_clip: Option<Frame>,
) -> Option<Frame> {
    if overflow_x == 0 && overflow_y == 0 {
        return None;
    }
    let padding_box = if !is_axis_aligned {
        world_box
    } else {
        let [bt, br, bb, bl] = border_widths;
        Frame {
            x: record_bounds.x + bl,
            y: record_bounds.y + bt,
            w: (record_bounds.w - bl - br).max(0.0),
            h: (record_bounds.h - bt - bb).max(0.0),
        }
    };
    Some(effective_clip.map_or(padding_box, |c| intersect(c, padding_box)))
}

fn build_chrome_record(
    node_id: u32,
    n: &Node,
    view_kind: u32,
    bar_bounds: Frame,
    vp: Frame,
    opacity: f32,
    content: PaintContentDto,
) -> PaintRecordDto {
    PaintRecordDto {
        node_id,
        tag: tag_name(n.kind),
        view_kind,
        bounds: bar_bounds.into(),
        world_box: bar_bounds.into(),
        transform: Transform2D::IDENTITY.into(),
        clip_rect: Some(vp.into()),
        content_clip: None,
        bg_argb: 0,
        bg_image: None,
        gradient: None,
        radius: [0.0; 4],
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_style: 0,
        background_clip: 0,
        opacity,
        shadow: None,
        filter_blur: 0.0,
        backdrop_blur: 0.0,
        z_index: 1000,
        handlers: n.handlers,
        content,
    }
}

fn build_paint_content(
    doc: &Doc<StudioHost>,
    n: &Node,
    vk: u32,
    scale_x: f32,
    scale_y: f32,
    font_scale: f32,
) -> PaintContentDto {
    let has_leaf_text = vk != VIEW_KIND_TEXT
        && vk != VIEW_KIND_INPUT
        && vk != VIEW_KIND_TEXTAREA
        && vk != VIEW_KIND_CONTROL
        && vk != VIEW_KIND_SVG
        && vk != VIEW_KIND_IMAGE
        && vk != VIEW_KIND_CUSTOM
        && vk != VIEW_KIND_VIDEO
        && n.children.is_empty()
        && n.text.as_deref().is_some_and(|t| !t.is_empty());

    match vk {
        VIEW_KIND_TEXT => {
            let meta = n.applied.text_meta;
            let raw_text = n.text.as_deref().unwrap_or("");
            let tt_mode = meta.map_or(n.computed.inherited.text_transform, |m| m.text_transform);
            let transformed = apply_text_transform(raw_text, tt_mode).into_owned();
            let font_size =
                meta.map_or(n.computed.inherited.font_size, |m| m.font_size) * font_scale;
            let line_height =
                meta.map_or(n.computed.inherited.line_height, |m| m.line_height) * scale_y;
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
            PaintContentDto::Text {
                text: transformed,
                color_argb: meta.map_or(n.computed.inherited.color, |m| m.argb),
                font_size: clean_f32(font_size),
                font_weight: meta.map_or(n.computed.inherited.font_weight, |m| m.weight),
                italic: meta.map_or(n.computed.inherited.font_style != 0, |m| m.italic != 0),
                line_height: clean_f32(line_height),
                // The side. What a host gets follows the direction, which the preview does not have.
                text_align: n.computed.inherited.text_align,
                max_lines,
                ellipsis: meta.map_or(
                    n.computed.text_overflow == 1 || n.computed.number_of_lines > 0,
                    |m| m.text_overflow != 0,
                ),
                text_decoration: meta.map_or(n.computed.text_decoration, |m| m.text_decoration),
                letter_spacing: clean_f32(
                    meta.map_or(n.computed.inherited.letter_spacing, |m| m.letter_spacing) * scale_x,
                ),
                white_space: n.computed.inherited.white_space,
                word_break: n.computed.inherited.word_break,
                overflow_wrap: n.computed.inherited.overflow_wrap,
                insets: [
                    clean_f32(raw_insets[0] * scale_y),
                    clean_f32(raw_insets[1] * scale_x),
                    clean_f32(raw_insets[2] * scale_y),
                    clean_f32(raw_insets[3] * scale_x),
                ],
            }
        }
        VIEW_KIND_SVG => PaintContentDto::Svg {
            xml: n
                .custom
                .as_ref()
                .and_then(|c| c.payload.as_deref())
                .unwrap_or("")
                .to_owned(),
            color_argb: n.computed.inherited.color,
        },
        VIEW_KIND_IMAGE => {
            if let Some((src, spec)) = &n.applied.image_spec {
                PaintContentDto::Image {
                    src: src.clone(),
                    object_fit: spec.object_fit,
                    pos_x_pct: clean_f32(spec.pos_x_pct),
                    pos_x_px: clean_f32(spec.pos_x_px * scale_x),
                    pos_y_pct: clean_f32(spec.pos_y_pct),
                    pos_y_px: clean_f32(spec.pos_y_px * scale_y),
                    insets: [
                        clean_f32(spec.inset_top * scale_y),
                        clean_f32(spec.inset_right * scale_x),
                        clean_f32(spec.inset_bottom * scale_y),
                        clean_f32(spec.inset_left * scale_x),
                    ],
                }
            } else {
                let raw_insets = doc.layout.content_insets(n.layout_id);
                PaintContentDto::Image {
                    src: n.image_src.as_deref().unwrap_or("").to_owned(),
                    object_fit: n.computed.object_fit,
                    pos_x_pct: clean_f32(n.computed.object_pos_x_pct),
                    pos_x_px: clean_f32(n.computed.object_pos_x_px * scale_x),
                    pos_y_pct: clean_f32(n.computed.object_pos_y_pct),
                    pos_y_px: clean_f32(n.computed.object_pos_y_px * scale_y),
                    insets: [
                        clean_f32(raw_insets[0] * scale_y),
                        clean_f32(raw_insets[1] * scale_x),
                        clean_f32(raw_insets[2] * scale_y),
                        clean_f32(raw_insets[3] * scale_x),
                    ],
                }
            }
        }
        VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA => {
            if let Some(ctrl) = &n.control {
                let raw_insets = doc.layout.content_insets(n.layout_id);
                PaintContentDto::Control {
                    control_kind: control_kind_name(ctrl.kind),
                    value: ctrl.value.clone(),
                    placeholder: ctrl.placeholder.clone(),
                    checked: ctrl.checked,
                    disabled: ctrl.disabled,
                    secure: ctrl.secure,
                    numeric_value: ctrl.numeric_value,
                    min: ctrl.min,
                    max: ctrl.max,
                    color_argb: n.computed.inherited.color,
                    font_size: clean_f32(n.computed.inherited.font_size * font_scale),
                    font_weight: n.computed.inherited.font_weight,
                    text_align: n.computed.inherited.text_align,
                    letter_spacing: clean_f32(n.computed.inherited.letter_spacing * scale_x),
                    insets: [
                        clean_f32(raw_insets[0] * scale_y),
                        clean_f32(raw_insets[1] * scale_x),
                        clean_f32(raw_insets[2] * scale_y),
                        clean_f32(raw_insets[3] * scale_x),
                    ],
                    appearance_auto: n.computed.appearance_auto,
                }
            } else {
                PaintContentDto::Box
            }
        }
        VIEW_KIND_CUSTOM | VIEW_KIND_VIDEO => {
            if n.kind == Tag::Custom && n.custom_type_id() == CUSTOM_TYPE_CHART {
                PaintContentDto::Chart {
                    points: n
                        .custom
                        .as_ref()
                        .and_then(|c| c.floats.as_deref())
                        .unwrap_or(&[])
                        .iter()
                        .copied()
                        .map(clean_f32)
                        .collect(),
                    line_color_argb: n.computed.line_color,
                }
            } else if n.kind == Tag::Custom && n.custom_type_id() == CUSTOM_TYPE_SWIFTUI {
                PaintContentDto::SwiftUi {
                    payload: n
                        .custom
                        .as_ref()
                        .and_then(|c| c.payload.as_deref())
                        .unwrap_or("")
                        .to_owned(),
                }
            } else if vk == VIEW_KIND_VIDEO {
                PaintContentDto::Video {
                    payload: n
                        .custom
                        .as_ref()
                        .and_then(|c| c.payload.as_deref())
                        .unwrap_or("")
                        .to_owned(),
                }
            } else if let Some(c) = &n.custom {
                PaintContentDto::Custom {
                    type_id: c.type_id,
                    payload: c.payload.as_deref().unwrap_or("").to_owned(),
                    floats: c
                        .floats
                        .as_deref()
                        .unwrap_or(&[])
                        .iter()
                        .copied()
                        .map(clean_f32)
                        .collect(),
                }
            } else {
                PaintContentDto::Box
            }
        }
        _ if has_leaf_text => {
            let raw_text = n.text.as_deref().unwrap_or("");
            let transformed =
                apply_text_transform(raw_text, n.computed.inherited.text_transform).into_owned();
            let raw_insets = doc.layout.content_insets(n.layout_id);
            PaintContentDto::Text {
                text: transformed,
                color_argb: n.computed.inherited.color,
                font_size: clean_f32(n.computed.inherited.font_size * font_scale),
                font_weight: n.computed.inherited.font_weight,
                italic: n.computed.inherited.font_style != 0,
                line_height: clean_f32(n.computed.inherited.line_height * scale_y),
                text_align: n.computed.inherited.text_align,
                max_lines: if n.computed.inherited.white_space == 1 {
                    1
                } else {
                    n.computed.number_of_lines
                },
                ellipsis: n.computed.text_overflow == 1 || n.computed.number_of_lines > 0,
                text_decoration: n.computed.text_decoration,
                letter_spacing: clean_f32(n.computed.inherited.letter_spacing * scale_x),
                white_space: n.computed.inherited.white_space,
                word_break: n.computed.inherited.word_break,
                overflow_wrap: n.computed.inherited.overflow_wrap,
                insets: [
                    clean_f32(raw_insets[0] * scale_y),
                    clean_f32(raw_insets[1] * scale_x),
                    clean_f32(raw_insets[2] * scale_y),
                    clean_f32(raw_insets[3] * scale_x),
                ],
            }
        }
        _ => PaintContentDto::Box,
    }
}

pub(crate) unsafe fn visit_paint(
    doc: &Doc<StudioHost>,
    node: *mut Node,
    inherit: PaintInherit,
    state: &mut PaintWalkState<'_>,
) {
    let n = &*node;
    if n.removed || n.computed.is_hidden() {
        return;
    }
    let opacity = (inherit.opacity * n.computed.opacity).clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }
    let node_id = *state.ptr_to_id.get(&(node as usize)).unwrap_or(&0);
    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: doc.viewport_w,
        h: doc.viewport_h,
    };
    let root_sy = if doc.root.is_null() { 0.0 } else { (*doc.root).scroll_y };
    let vk = n.effective_view_kind();

    if vk == VIEW_KIND_HEADER {
        let payload = n
            .custom
            .as_ref()
            .and_then(|c| c.payload.as_deref())
            .unwrap_or("")
            .to_owned();
        if payload.contains("\"hidden\":true") {
            return;
        }
        let raw_f = n.applied.frame.unwrap_or_default();
        let vis_h = header_visible_height(&payload, raw_f.h, root_sy);
        let bar_bounds = Frame {
            x: 0.0,
            y: 0.0,
            w: doc.viewport_w,
            h: vis_h,
        };
        state.world_frames.insert(node as usize, bar_bounds);
        state.chrome_out.push(build_chrome_record(
            node_id,
            n,
            vk,
            bar_bounds,
            vp,
            opacity,
            PaintContentDto::Header { payload },
        ));
        return;
    }

    if vk == VIEW_KIND_TABBAR {
        let payload = n
            .custom
            .as_ref()
            .and_then(|c| c.payload.as_deref())
            .unwrap_or("")
            .to_owned();
        if payload.contains("\"hidden\":true") {
            return;
        }
        let raw_f = n.applied.frame.unwrap_or_default();
        let bar_h = tabbar_height(raw_f.h);
        let bar_bounds = Frame {
            x: 0.0,
            y: (doc.viewport_h - bar_h).max(0.0),
            w: doc.viewport_w,
            h: bar_h,
        };
        state.world_frames.insert(node as usize, bar_bounds);
        state.chrome_out.push(build_chrome_record(
            node_id,
            n,
            vk,
            bar_bounds,
            vp,
            opacity,
            PaintContentDto::TabBar { payload },
        ));
        return;
    }

    let raw_f = n.applied.frame.unwrap_or_default();
    let (slot_dx, slot_dy) = list_slot_offset(node);
    let mut sticky_dx = slot_dx;
    let mut sticky_dy = slot_dy;
    let mut is_vp_fixed = false;

    if let Some(sc) = n.applied.sticky {
        if (sc.edge_mask & 16) != 0 {
            is_vp_fixed = true;
            sticky_dx += inherit.acc_scroll.0;
            sticky_dy += inherit.acc_scroll.1;
        } else {
            let (sdx, sdy) = sc.offset_for_scroll(
                inherit.nearest_scroll.0,
                inherit.nearest_scroll.1,
                inherit.nearest_scroll_vp.0,
                inherit.nearest_scroll_vp.1,
            );
            sticky_dx += sdx;
            sticky_dy += sdy;
        }
    }

    let t = n.computed.transform;
    let (opx, opy) = n.computed.transform_origin_pct(raw_f.w, raw_f.h);
    let ox = raw_f.w * (opx * 0.01);
    let oy = raw_f.h * (opy * 0.01);
    let local_mat = Transform2D {
        a: t.a,
        b: t.b,
        c: t.c,
        d: t.d,
        tx: raw_f.x + sticky_dx + t.tx + ox - (t.a * ox + t.c * oy),
        ty: raw_f.y + sticky_dy + t.ty + oy - (t.b * ox + t.d * oy),
    };
    let world_mat = Transform2D::multiply(inherit.transform, local_mat);
    let world_box = transform_aabb(raw_f.w, raw_f.h, world_mat);
    state.world_frames.insert(node as usize, world_box);

    if !is_vp_fixed && !inherit.inside_clipped_ancestor {
        let doc_right = world_box.x + inherit.acc_scroll.0 + world_box.w;
        let doc_bottom = world_box.y + inherit.acc_scroll.1 + world_box.h;
        if doc_right.is_finite() && doc_right > *state.max_content_x {
            *state.max_content_x = doc_right;
        }
        if doc_bottom.is_finite() && doc_bottom > *state.max_content_y {
            *state.max_content_y = doc_bottom;
        }
    }

    let is_scrollable_node = vk == VIEW_KIND_SCROLL
        || vk == VIEW_KIND_LIST
        || n.computed.overflow_x == 2
        || n.computed.overflow_y == 2;
    if is_scrollable_node {
        let (cw, ch) = measure_scroll_content(node);
        let max_sx = (cw - raw_f.w).max(0.0);
        let max_sy = (ch - raw_f.h).max(0.0);
        if max_sx > 1.0 || max_sy > 1.0 {
            state.scroll_containers.push(ScrollContainerDto {
                node_id,
                bounds: world_box.into(),
                scroll_x: clean_f32(n.scroll_x),
                scroll_y: clean_f32(n.scroll_y),
                content_w: clean_f32(cw),
                content_h: clean_f32(ch),
                max_scroll_x: clean_f32(max_sx),
                max_scroll_y: clean_f32(max_sy),
            });
        }
    }

    let rt = classify_record_transform(raw_f, world_mat);
    let effective_clip = if is_vp_fixed { Some(vp) } else { inherit.clip };
    let content = build_paint_content(doc, n, vk, rt.scale_x, rt.scale_y, rt.font_scale);

    let bg_image = n
        .applied
        .background_image
        .as_ref()
        .map(|(url, spec)| BgImageDto {
            url: url.clone(),
            size_mode: spec.size_mode,
            repeat_mode: spec.repeat_mode,
            width_auto: spec.width_auto != 0,
            height_auto: spec.height_auto != 0,
            width_pct: clean_f32(spec.width_pct),
            width_px: clean_f32(spec.width_px),
            height_pct: clean_f32(spec.height_pct),
            height_px: clean_f32(spec.height_px),
            pos_x_pct: clean_f32(spec.pos_x_pct),
            pos_x_px: clean_f32(spec.pos_x_px),
            pos_y_pct: clean_f32(spec.pos_y_pct),
            pos_y_px: clean_f32(spec.pos_y_px),
        });

    let gradient = if n.computed.gradient.is_active() {
        let count = (n.computed.gradient.stop_count as usize).min(4);
        Some(GradientDto {
            angle_deg: clean_f32(n.computed.gradient.angle_deg),
            colors: n.computed.gradient.colors[..count].to_vec(),
            stops: n.computed.gradient.stops[..count]
                .iter()
                .copied()
                .map(clean_f32)
                .collect(),
        })
    } else {
        None
    };

    let shadow = if n.computed.shadow.is_visible() {
        Some(ShadowDto {
            color_argb: n.computed.shadow.color_argb,
            offset_x: clean_f32(n.computed.shadow.offset_x * rt.scale_x),
            offset_y: clean_f32(n.computed.shadow.offset_y * rt.scale_y),
            radius: clean_f32(n.computed.shadow.radius * rt.font_scale),
            opacity: clean_f32(n.computed.shadow.opacity),
            elevation: clean_f32(n.computed.shadow.elevation),
        })
    } else {
        None
    };

    let border_widths = [
        clean_f32(n.computed.border_width_top * rt.scale_y),
        clean_f32(n.computed.border_width_right * rt.scale_x),
        clean_f32(n.computed.border_width_bottom * rt.scale_y),
        clean_f32(n.computed.border_width_left * rt.scale_x),
    ];

    let content_clip = compute_content_clip(
        n.computed.overflow_x,
        n.computed.overflow_y,
        rt.is_axis_aligned,
        rt.bounds,
        world_box,
        border_widths,
        effective_clip,
    )
    .map(Into::into);

    state.out.push(PaintRecordDto {
        node_id,
        tag: tag_name(n.kind),
        view_kind: vk,
        bounds: rt.bounds.into(),
        world_box: world_box.into(),
        transform: rt.transform.into(),
        clip_rect: effective_clip.map(Into::into),
        content_clip,
        bg_argb: n.computed.background_color,
        bg_image,
        gradient,
        radius: [
            clean_f32(n.computed.border_radius_tl * rt.font_scale),
            clean_f32(n.computed.border_radius_tr * rt.font_scale),
            clean_f32(n.computed.border_radius_br * rt.font_scale),
            clean_f32(n.computed.border_radius_bl * rt.font_scale),
        ],
        border_widths,
        border_colors: [
            n.computed.border_color_top,
            n.computed.border_color_right,
            n.computed.border_color_bottom,
            n.computed.border_color_left,
        ],
        border_style: n.computed.border_style,
        background_clip: n.computed.background_clip,
        opacity: clean_f32(opacity),
        shadow,
        filter_blur: clean_f32(n.computed.filter_blur),
        backdrop_blur: clean_f32(n.computed.backdrop_blur),
        z_index: n.computed.z_index,
        handlers: n.applied.handlers.unwrap_or(n.handlers),
        content,
    });

    let next_clip =
        if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 || vk == VIEW_KIND_LIST {
            Some(match effective_clip {
                Some(prev) => intersect(prev, world_box),
                None => world_box,
            })
        } else {
            effective_clip
        };

    let scroll = n.shown_scroll();
    let next_acc = if is_vp_fixed {
        scroll
    } else {
        (inherit.acc_scroll.0 + scroll.0, inherit.acc_scroll.1 + scroll.1)
    };
    let next_nearest = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        scroll
    } else {
        inherit.nearest_scroll
    };
    let next_nearest_vp = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (raw_f.w, raw_f.h)
    } else {
        inherit.nearest_scroll_vp
    };

    let child_transform = Transform2D::multiply(
        world_mat,
        Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: -scroll.0,
            ty: -scroll.1,
        },
    );

    let child_clipped = inherit.inside_clipped_ancestor
        || n.computed.overflow_x != 0
        || n.computed.overflow_y != 0
        || vk == VIEW_KIND_LIST;

    let child_inherit = PaintInherit {
        transform: child_transform,
        acc_scroll: next_acc,
        nearest_scroll: next_nearest,
        nearest_scroll_vp: next_nearest_vp,
        clip: next_clip,
        opacity,
        inside_clipped_ancestor: child_clipped,
    };

    let ordered = sort_by_z(&n.children);
    for child in ordered {
        visit_paint(doc, child, child_inherit, state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_header_and_tabbar_heights() {
        assert_eq!(header_visible_height("{}", 0.0, 0.0), 44.0);
        assert_eq!(header_visible_height("{}", 64.0, 0.0), 64.0);
        assert_eq!(header_visible_height(r#"{"largeTitle":true}"#, 96.0, 10.0), 96.0);
        assert_eq!(header_visible_height(r#"{"largeTitle":true}"#, 96.0, 30.0), 44.0);
        assert_eq!(
            header_visible_height(r#"{"largeTitle":true,"transparent":true}"#, 96.0, 10.0),
            56.0
        );
        assert_eq!(
            header_visible_height(r#"{"largeTitle":true,"transparent":true}"#, 96.0, 24.0),
            44.0
        );

        assert_eq!(tabbar_height(0.0), 52.0);
        assert_eq!(tabbar_height(60.0), 60.0);
    }

    #[test]
    fn computes_content_clip_respecting_borders_and_ancestor_clip() {
        let bounds = Frame { x: 10.0, y: 20.0, w: 100.0, h: 80.0 };
        let clip = Frame { x: 0.0, y: 0.0, w: 60.0, h: 90.0 };

        assert!(compute_content_clip(0, 0, true, bounds, bounds, [2.0; 4], Some(clip)).is_none());

        let c = compute_content_clip(1, 0, true, bounds, bounds, [2.0, 4.0, 6.0, 8.0], Some(clip))
            .expect("clipped");
        // padding box is x=18, y=22, w=88, h=72; intersected with x=0..60, y=0..90 => x=18, y=22, w=42, h=68
        assert_eq!((c.x, c.y, c.w, c.h), (18.0, 22.0, 42.0, 68.0));

        // Non-axis-aligned falls back to world_box
        let wb = Frame { x: 5.0, y: 5.0, w: 20.0, h: 20.0 };
        let rotated = compute_content_clip(1, 1, false, bounds, wb, [2.0; 4], None).unwrap();
        assert_eq!((rotated.x, rotated.y, rotated.w, rotated.h), (5.0, 5.0, 20.0, 20.0));
    }

    #[test]
    fn sorts_children_by_z_index_and_sticky_rank_stably() {
        let mut doc = Doc::new_with_host(StudioHost, ());
        unsafe {
            let a = doc.create_node(Tag::View);
            let b = doc.create_node(Tag::View);
            let c = doc.create_node(Tag::View);
            let d = doc.create_node(Tag::View);
            (*a).computed.z_index = 2;
            (*b).computed.z_index = 0;
            (*b).computed.position = POSITION_STICKY;
            (*c).computed.z_index = 0;
            (*d).computed.z_index = -1;

            let ordered = sort_by_z(&[a, b, c, d]);
            // Expected: z=-1 (d), z=0 normal (c), z=0 sticky (b), z=2 (a)
            assert_eq!(ordered, vec![d, c, b, a]);
        }
    }

    /// The preview has no direction, so it takes the side and not the number that a host gets.
    #[test]
    fn a_text_has_its_side_in_rtl() {
        use bake_core::style_keys::{StyleKey, UNIT_POINT};
        for (number, side) in [(0.5, 0), (0.25, 2), (1., 1)] {
            let mut doc = Doc::new_with_host(StudioHost, ());
            unsafe {
                let text = doc.create_node(Tag::Text);
                doc.set_text(text, "words");
                doc.insert_node(doc.root, text, std::ptr::null_mut());
                doc.set_style(text, StyleKey::Direction, 1., UNIT_POINT);
                doc.set_style(text, StyleKey::TextAlign, number, UNIT_POINT);
                doc.commit(200., 200.);
                let content = build_paint_content(&doc, &*text, VIEW_KIND_TEXT, 1., 1., 1.);
                assert!(matches!(content, PaintContentDto::Text { text_align, .. } if text_align == side), "{number}");
            }
        }
    }
}
