//! DOM-to-flat-`SceneFrame` traversal and per-node `PaintRecord` construction.

use std::collections::HashMap;

use bake_core::doc::Doc;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::style::{Frame, GradientSpec, ShadowSpec, Transform2D};
use bake_core::tags::{
    Tag, VIEW_KIND_CUSTOM, VIEW_KIND_HEADER, VIEW_KIND_IMAGE, VIEW_KIND_LIST, VIEW_KIND_SCROLL,
    VIEW_KIND_SVG, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO,
};

use crate::text_edit::TextEditState;
use crate::virtual_list::GpuiVirtualListState;

use super::chrome::{header_bar_bounds, parse_header_paint, parse_tabbar_paint, tabbar_bounds};
use super::content::{
    build_node_content, collect_filtered_children, has_subpixel_transform, inherit_text_shadow,
};
use super::geometry::{
    apply_rounded_clip_to_radius, center_rect_in_viewport, clamp_radii_local,
    classify_world_transform, composite_argb_over, intersect, make_backdrop_record,
    resolve_opacity_group, transform_aabb,
};
use super::{BgImagePaint, OpacityGroup, PaintContent, PaintRecord, SceneFrame};

/// Find the topmost/last connected non-modal `<dialog open>` sheet node in `doc`.
pub unsafe fn find_open_sheet_node(doc: &Doc) -> Option<*mut Node> {
    if doc.root.is_null() {
        return None;
    }
    unsafe fn walk(doc: &Doc, n: *mut Node, out: &mut Option<*mut Node>) {
        if n.is_null() || (*n).removed || (*n).computed.is_hidden() {
            return;
        }
        let node = &*n;
        if node.kind == Tag::Dialog
            && node.get_attr("open").is_some()
            && !node.element_state.contains(bake_css::ElementState::MODAL)
            && !doc.overlays.is_open(n)
        {
            *out = Some(n);
        }
        for &c in &node.children {
            walk(doc, c, out);
        }
    }
    let mut found = None;
    walk(doc, doc.root, &mut found);
    found
}

/// Compute the centered viewport rect for a non-modal `<dialog open>` sheet.
pub unsafe fn compute_sheet_bounds(sheet: *const Node, vp: Frame) -> Frame {
    let f = (*sheet).applied.frame.unwrap_or_default();
    center_rect_in_viewport(f.w, f.h, vp)
}

/// Inverse of `bake-core`'s `taffy_frame_relative_to_parent` for top-layer entries so nested
/// `<dialog>` / `[popover]` nodes always paint at their exact viewport/modal-viewport frame.
unsafe fn top_layer_parent_origin(node: *const Node) -> (f32, f32) {
    let mut ox = 0.0f32;
    let mut oy = 0.0f32;
    let mut cur = (*node).parent;
    while !cur.is_null() && !(*cur).is_root {
        let f = (*cur).applied.frame.unwrap_or_default();
        ox += f.x;
        oy += f.y;
        cur = (*cur).parent;
    }
    (ox, oy)
}

/// Build a flat GPU-ready paint list directly from `bake-core`'s laid-out `Doc`.
pub unsafe fn build_scene_frame(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
) -> SceneFrame {
    build_scene_frame_split(doc, virtual_lists, text_edits, true)
}

/// Build the page paint scene, optionally omitting modal top-layer overlays (and anything stacked
/// above a modal) when the desktop window renders them in a full-window overlay above the titlebar.
pub unsafe fn build_scene_frame_split(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    include_modal_overlays: bool,
) -> SceneFrame {
    let mut scene = SceneFrame {
        width: doc.viewport_w,
        height: doc.viewport_h,
        records: Vec::new(),
    };
    if doc.root.is_null() {
        return scene;
    }

    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: doc.viewport_w,
        h: doc.viewport_h,
    };

    let open_sheet = find_open_sheet_node(doc);
    let skip_sheet = open_sheet.unwrap_or(std::ptr::null_mut());

    let root_sx = (*doc.root).scroll_x;
    let root_sy = (*doc.root).scroll_y;
    let root_transform = Transform2D {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: -root_sx,
        ty: -root_sy,
    };
    let mut chrome_records: Vec<PaintRecord> = Vec::new();

    // Walk normal tree (skipping open top-layer nodes and open non-modal <dialog open> sheet)
    let page_bg = composite_argb_over(
        (*doc.root).computed.background_color,
        if doc.dark_mode { 0xFF00_0000 } else { 0xFFFF_FFFF },
    );
    let mut env = VisitEnv {
        doc,
        virtual_lists,
        text_edits,
        out: &mut scene.records,
        chrome_out: &mut chrome_records,
        viewport: vp,
    };
    for child in paint_children(doc.root, &doc.overlays) {
        if !doc.overlays.is_open(child) && child != skip_sheet {
            let mut parent = root_transform;
            if (*child).parent != doc.root {
                // A lifted fixed box still has a DOM-parent-relative layout frame.
                let (x, y) = top_layer_parent_origin(child);
                parent.tx += x;
                parent.ty += y;
            }
            visit_node(
                &mut env,
                child,
                VisitState {
                    parent_transform: parent,
                    acc_scroll: (root_sx, root_sy),
                    nearest_scroll: (root_sx, root_sy),
                    nearest_scroll_vp: (doc.viewport_w, doc.viewport_h),
                    clip: Some(vp),
                    rounded_clip: None,
                    parent_opacity: 1.0,
                    parent_bg_argb: page_bg,
                    parent_bg_solid: true,
                    parent_opacity_group: None,
                    parent_group_has_bg: false,
                    skip_node: skip_sheet,
                },
            );
        }
    }

    // Paint viewport-pinned native <Header> / <TabBar> chrome above normal scrolled content
    scene.records.extend(chrome_records);

    // Paint non-modal `<dialog open>` as a content-sized sheet with a soft backdrop dim
    if let Some(sheet) = open_sheet {
        let sheet_bg = composite_argb_over(0x3300_0000, page_bg);
        scene.records.push(make_backdrop_record(vp, 0x3300_0000));
        let sb = compute_sheet_bounds(sheet, vp);
        let raw_f = (*sheet).applied.frame.unwrap_or_default();
        let sheet_mat = Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: sb.x - raw_f.x,
            ty: sb.y - raw_f.y,
        };
        let mut sheet_chrome: Vec<PaintRecord> = Vec::new();
        let mut sheet_env = VisitEnv {
            doc,
            virtual_lists,
            text_edits,
            out: &mut scene.records,
            chrome_out: &mut sheet_chrome,
            viewport: vp,
        };
        visit_node(&mut sheet_env, sheet, VisitState::overlay(sheet_mat, vp, sheet_bg));
        scene.records.extend(sheet_chrome);
    }

    // Walk top-layer overlays/modals in stack order (or only non-modal overlays below the first modal)
    let first_modal_idx = doc.overlays.entries.iter().position(|e| e.is_modal);
    let end_idx = if include_modal_overlays {
        doc.overlays.entries.len()
    } else {
        first_modal_idx.unwrap_or(doc.overlays.entries.len())
    };
    let mut overlay_chrome: Vec<PaintRecord> = Vec::new();
    for entry in &doc.overlays.entries[..end_idx] {
        if !entry.node.is_null() && !(*entry.node).removed {
            let entry_vp = if entry.is_modal {
                doc.modal_viewport()
                    .map(|(mw, mh)| Frame { x: 0.0, y: 0.0, w: mw, h: mh })
                    .unwrap_or(vp)
            } else {
                vp
            };
            visit_overlay_entry(
                doc,
                entry.node,
                entry.is_modal,
                entry_vp,
                page_bg,
                virtual_lists,
                text_edits,
                &mut scene.records,
                &mut overlay_chrome,
            );
        }
    }
    scene.records.extend(overlay_chrome);

    scene
}

/// Build the full-window top-layer modal overlay scene (including `::backdrop` quads and any
/// overlays stacked above the first modal) spanning `(0, 0, window_w, window_h)` above GPUI chrome.
pub unsafe fn build_modal_overlay_scene(
    doc: &Doc,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    window_w: f32,
    window_h: f32,
) -> SceneFrame {
    let mut scene = SceneFrame {
        width: window_w,
        height: window_h,
        records: Vec::new(),
    };
    let Some(first_modal_idx) = doc.overlays.entries.iter().position(|e| e.is_modal) else {
        return scene;
    };
    let vp = Frame {
        x: 0.0,
        y: 0.0,
        w: window_w,
        h: window_h,
    };
    let mut overlay_chrome: Vec<PaintRecord> = Vec::new();
    let page_bg = composite_argb_over(
        (*doc.root).computed.background_color,
        if doc.dark_mode { 0xFF00_0000 } else { 0xFFFF_FFFF },
    );
    for entry in &doc.overlays.entries[first_modal_idx..] {
        if !entry.node.is_null() && !(*entry.node).removed {
            visit_overlay_entry(
                doc,
                entry.node,
                entry.is_modal,
                vp,
                page_bg,
                virtual_lists,
                text_edits,
                &mut scene.records,
                &mut overlay_chrome,
            );
        }
    }
    scene.records.extend(overlay_chrome);
    scene
}

#[allow(clippy::too_many_arguments)]
unsafe fn visit_overlay_entry(
    doc: &Doc,
    entry_node: *mut Node,
    is_modal: bool,
    entry_vp: Frame,
    page_bg: u32,
    virtual_lists: &HashMap<usize, GpuiVirtualListState>,
    text_edits: &HashMap<usize, TextEditState>,
    out: &mut Vec<PaintRecord>,
    overlay_chrome: &mut Vec<PaintRecord>,
) {
    let backdrop_argb = doc.backdrop_argb(entry_node, is_modal);
    let entry_bg = if ((backdrop_argb >> 24) & 0xFF) > 0 {
        out.push(make_backdrop_record(entry_vp, backdrop_argb));
        composite_argb_over(backdrop_argb, page_bg)
    } else {
        page_bg
    };
    let (ox, oy) = top_layer_parent_origin(entry_node);
    let top_mat = Transform2D {
        a: 1.0,
        b: 0.0,
        c: 0.0,
        d: 1.0,
        tx: ox,
        ty: oy,
    };
    let mut env = VisitEnv {
        doc,
        virtual_lists,
        text_edits,
        out,
        chrome_out: overlay_chrome,
        viewport: entry_vp,
    };
    visit_node(&mut env, entry_node, VisitState::overlay(top_mat, entry_vp, entry_bg));
}

struct VisitEnv<'a> {
    doc: &'a Doc,
    virtual_lists: &'a HashMap<usize, GpuiVirtualListState>,
    text_edits: &'a HashMap<usize, TextEditState>,
    out: &'a mut Vec<PaintRecord>,
    chrome_out: &'a mut Vec<PaintRecord>,
    /// The viewport this layer is laid out in, which a `position: fixed` box and viewport-pinned
    /// chrome clip to: the page's, or for a modal the modal viewport (the desktop window, titlebar
    /// included, when the window paints modals above its titlebar).
    viewport: Frame,
}

#[derive(Clone, Copy)]
struct VisitState {
    parent_transform: Transform2D,
    acc_scroll: (f32, f32),
    nearest_scroll: (f32, f32),
    nearest_scroll_vp: (f32, f32),
    clip: Option<Frame>,
    rounded_clip: Option<(Frame, [f32; 4])>,
    parent_opacity: f32,
    parent_bg_argb: u32,
    parent_bg_solid: bool,
    parent_opacity_group: Option<OpacityGroup>,
    parent_group_has_bg: bool,
    skip_node: *mut Node,
}

impl VisitState {
    fn overlay(parent_transform: Transform2D, vp: Frame, parent_bg_argb: u32) -> Self {
        Self {
            parent_transform,
            acc_scroll: (0.0, 0.0),
            nearest_scroll: (0.0, 0.0),
            nearest_scroll_vp: (vp.w, vp.h),
            clip: Some(vp),
            rounded_clip: None,
            parent_opacity: 1.0,
            parent_bg_argb,
            parent_bg_solid: false,
            parent_opacity_group: None,
            parent_group_has_bg: false,
            skip_node: std::ptr::null_mut(),
        }
    }
}

fn make_chrome_record(
    node_ptr: usize,
    tag: Tag,
    bounds: Frame,
    vp: Frame,
    bg_argb: u32,
    opacity: f32,
    handlers: u32,
    dark_mode: bool,
    content: PaintContent,
) -> PaintRecord {
    PaintRecord {
        node_ptr,
        tag,
        bounds,
        transform: Transform2D::IDENTITY,
        clip_rect: Some(vp),
        content_clip: None,
        bg_argb,
        bg_image: None,
        gradient: GradientSpec::default(),
        css_background: bake_css::Rare::new(),
        css_effects: bake_css::Rare::new(),
        text_color_argb: 0,
        effect_children: Vec::new(),
        radius: [0.0; 4],
        border_widths: [0.0; 4],
        border_colors: [0; 4],
        border_style: 0,
        border_is_ring: false,
        ring_width: 0.0,
        ring_color_argb: 0,
        background_clip: 0,
        opacity,
        opacity_group: None,
        opacity_group_has_ancestor_bg: false,
        shadow: ShadowSpec::default(),
        handlers,
        focus_visible: false,
        dark_mode,
        subpixel_transform: false,
        content,
    }
}

unsafe fn visit_node(env: &mut VisitEnv<'_>, node: *mut Node, st: VisitState) {
    let n = &*node;
    if n.removed || n.computed.is_hidden() || node == st.skip_node {
        return;
    }

    let opacity = (st.parent_opacity * n.computed.opacity).clamp(0.0, 1.0);
    if opacity <= 0.0 {
        return;
    }
    let effective_bg_argb = composite_argb_over(n.computed.background_color, st.parent_bg_argb);
    let vk = n.effective_view_kind();
    let own_bg_alpha = (n.computed.background_color >> 24) & 0xFF;
    let css_background = n.css_computed.as_ref().map(|c| c.bg.clone()).unwrap_or_default();
    let node_is_non_solid = n.computed.gradient.stop_count >= 2
        || crate::gradients::needs_image(&css_background)
        || n.applied.background_image.is_some()
        || matches!(
            vk,
            VIEW_KIND_IMAGE | VIEW_KIND_SVG | VIEW_KIND_VIDEO | VIEW_KIND_CUSTOM
        );
    let next_bg_solid = if !node_is_non_solid && own_bg_alpha == 0xFF && n.computed.opacity >= 0.999 {
        true
    } else {
        st.parent_bg_solid && !node_is_non_solid
    };
    let (opacity_group, opacity_group_has_ancestor_bg, next_group_has_bg) = resolve_opacity_group(
        st.parent_opacity_group,
        st.parent_group_has_bg,
        st.parent_bg_argb,
        st.parent_bg_solid,
        n.computed.opacity,
        own_bg_alpha,
    );

    let doc = env.doc;
    let vp = env.viewport;
    let root_sy = if doc.root.is_null() { 0.0 } else { (*doc.root).scroll_y };

    // Viewport-pinned native chrome (<Header> / <TabBar>) paints on top of scrolled page content
    // unless the desktop shell hosts it externally (e.g. macOS window toolbar).
    if vk == VIEW_KIND_HEADER {
        if !doc.external_header {
            let payload = n
                .custom
                .as_ref()
                .and_then(|c| c.payload.as_deref())
                .unwrap_or("");
            let raw_f = n.applied.frame.unwrap_or_default();
            let bar_bounds = header_bar_bounds(payload, raw_f.h, doc.viewport_w, root_sy);
            if let Some(hp) = parse_header_paint(node as usize, payload, bar_bounds, root_sy, doc.dark_mode) {
                let bg_argb = hp.bg_argb;
                env.chrome_out.push(make_chrome_record(
                    node as usize,
                    n.kind,
                    bar_bounds,
                    vp,
                    bg_argb,
                    opacity,
                    n.handlers,
                    doc.dark_mode,
                    PaintContent::Header(hp),
                ));
            }
        }
        return;
    }

    if vk == VIEW_KIND_TABBAR {
        if !doc.external_tabbar {
            let payload = n
                .custom
                .as_ref()
                .and_then(|c| c.payload.as_deref())
                .unwrap_or("");
            let raw_f = n.applied.frame.unwrap_or_default();
            let bar_bounds = tabbar_bounds(raw_f.h, doc.viewport_w, doc.viewport_h);
            if let Some(tp) = parse_tabbar_paint(node as usize, payload, bar_bounds, doc.dark_mode) {
                let bg_argb = tp.bg_argb;
                env.chrome_out.push(make_chrome_record(
                    node as usize,
                    n.kind,
                    bar_bounds,
                    vp,
                    bg_argb,
                    opacity,
                    n.handlers,
                    doc.dark_mode,
                    PaintContent::TabBar(tp),
                ));
            }
        }
        return;
    }

    let raw_f = n.applied.frame.unwrap_or_default();
    let mut sticky_dx = 0.0f32;
    let mut sticky_dy = 0.0f32;
    let mut is_vp_fixed = false;

    // Apply sticky/fixed scroll offsets computed by bake-core (respecting transform/filter fixed CBs!)
    if let Some(sc) = n.applied.sticky {
        if (sc.edge_mask & 16) != 0 {
            is_vp_fixed = true;
            sticky_dx += st.acc_scroll.0;
            sticky_dy += st.acc_scroll.1;
        } else {
            let (sdx, sdy) = sc.offset_for_scroll(
                st.nearest_scroll.0,
                st.nearest_scroll.1,
                st.nearest_scroll_vp.0,
                st.nearest_scroll_vp.1,
            );
            sticky_dx += sdx;
            sticky_dy += sdy;
        }
    }

    // Compose CSS 2D transform around `transform-origin` into world coordinates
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
    let world_mat = Transform2D::multiply(st.parent_transform, local_mat);
    let world_box = transform_aabb(raw_f.w, raw_f.h, world_mat);
    let (record_bounds, record_transform, scale_x, scale_y) =
        classify_world_transform(raw_f.w, raw_f.h, world_mat);

    let effective_clip = if is_vp_fixed { Some(vp) } else { st.clip };

    // Cull nodes completely outside the active clip rect
    if let Some(c) = effective_clip {
        let visible = intersect(world_box, c);
        if visible.w <= 0.0 || visible.h <= 0.0 {
            if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
                return;
            }
        }
    }

    let bg_image = n
        .applied
        .background_image
        .as_ref()
        .map(|(url, spec)| BgImagePaint {
            url: url.clone(),
            spec: *spec,
        });
    let font_scale = (scale_x * scale_y).sqrt();
    let content = build_node_content(
        doc,
        node,
        n,
        vk,
        env.text_edits,
        scale_x,
        scale_y,
        font_scale,
        effective_bg_argb,
    );

    let mut css_effects = n
        .css_computed
        .as_ref()
        .map(|s| s.fx.clone())
        .unwrap_or_default();
    if matches!(content, PaintContent::Text { .. }) {
        inherit_text_shadow(n, &mut css_effects);
    }
    let has_filter = css_effects.filter.iter().any(bake_css::CssFilterOp::is_supported);
    let (effect_children, absorb_filtered_children) =
        collect_filtered_children(n, vk, has_filter, scale_x, scale_y, font_scale);

    let focus_visible = doc.input.focused == node && doc.input.focus_visible;
    let subpixel_transform = has_subpixel_transform(node, doc.dpr);
    let mut record = PaintRecord {
        node_ptr: node as usize,
        tag: n.kind,
        bounds: record_bounds,
        transform: record_transform,
        clip_rect: effective_clip,
        content_clip: None,
        bg_argb: n.computed.background_color,
        bg_image,
        gradient: n.computed.gradient,
        css_background,
        css_effects,
        text_color_argb: n.computed.inherited.color,
        effect_children,
        radius: [
            n.computed.border_radius_tl * font_scale,
            n.computed.border_radius_tr * font_scale,
            n.computed.border_radius_br * font_scale,
            n.computed.border_radius_bl * font_scale,
        ],
        border_widths: [
            n.computed.border_width_top * scale_y,
            n.computed.border_width_right * scale_x,
            n.computed.border_width_bottom * scale_y,
            n.computed.border_width_left * scale_x,
        ],
        border_colors: [
            n.computed.border_color_top,
            n.computed.border_color_right,
            n.computed.border_color_bottom,
            n.computed.border_color_left,
        ],
        border_style: n.computed.border_style,
        border_is_ring: n.computed.border_is_ring,
        ring_width: n.computed.ring_width * font_scale,
        ring_color_argb: n.computed.ring_color,
        background_clip: n.computed.background_clip,
        opacity,
        opacity_group,
        opacity_group_has_ancestor_bg,
        shadow: n.computed.shadow,
        handlers: n.applied.handlers.unwrap_or(n.handlers),
        focus_visible,
        dark_mode: n
            .css_computed
            .as_ref()
            .is_some_and(|c| c.color_scheme == bake_css::ColorScheme::Dark),
        subpixel_transform,
        content,
    };
    if let Some(rc) = st.rounded_clip {
        if !record.has_general_transform() {
            apply_rounded_clip_to_radius(record.bounds, &mut record.radius, rc);
        }
    }
    let next_rounded_clip = if n.computed.overflow_x != 0 || n.computed.overflow_y != 0 {
        let padding_box = if record.has_general_transform() {
            record.world_aabb()
        } else if record.border_is_ring {
            record.bounds
        } else {
            let [t, r, b, l] = record.border_widths;
            let f = record.bounds;
            Frame { x: f.x + l, y: f.y + t, w: (f.w - l - r).max(0.0), h: (f.h - t - b).max(0.0) }
        };
        record.content_clip = Some(effective_clip.map_or(padding_box, |c| intersect(c, padding_box)));
        if !record.has_general_transform() && record.radius.iter().any(|&r| r > 0.0) {
            let clamped = clamp_radii_local(record.radius, record.bounds.w.max(0.0), record.bounds.h.max(0.0));
            let inner = if record.border_is_ring {
                clamped
            } else {
                let [t, r, b, l] = record.border_widths.map(|w| w.max(0.0));
                [
                    (clamped[0] - l.max(t)).max(0.0),
                    (clamped[1] - r.max(t)).max(0.0),
                    (clamped[2] - r.max(b)).max(0.0),
                    (clamped[3] - l.max(b)).max(0.0),
                ]
            };
            if inner.iter().any(|&r| r > 0.0) {
                Some((padding_box, inner))
            } else {
                st.rounded_clip
            }
        } else {
            st.rounded_clip
        }
    } else {
        st.rounded_clip
    };
    let next_clip = if let Some(clip) = record.content_clip {
        Some(clip)
    } else if vk == VIEW_KIND_LIST {
        Some(effective_clip.map_or(world_box, |c| intersect(c, world_box)))
    } else {
        effective_clip
    };
    if !n.inline_fragments.is_empty() && matches!(record.content, PaintContent::Text { .. }) {
        let base_bounds = record.bounds;
        for frag in &n.inline_fragments {
            let mut frag_rec = record.clone();
            frag_rec.bounds = Frame {
                x: base_bounds.x + frag.x * scale_x,
                y: base_bounds.y + frag.y * scale_y,
                w: frag.w * scale_x,
                h: frag.h * scale_y,
            };
            if let PaintContent::Text {
                ref mut text,
                ref mut text_align,
                ref mut max_lines,
                ref mut ellipsis,
                ref mut nowrap,
                ref mut insets,
                ..
            } = frag_rec.content
            {
                *text = frag.text.clone();
                *text_align = 0;
                *max_lines = 0;
                *ellipsis = false;
                *nowrap = true;
                *insets = [
                    frag.insets[0] * scale_y,
                    frag.insets[1] * scale_x,
                    frag.insets[2] * scale_y,
                    frag.insets[3] * scale_x,
                ];
            }
            env.out.push(frag_rec);
        }
    } else {
        env.out.push(record);
    }
    if absorb_filtered_children {
        return;
    }

    // Virtualized List: position each bound slot by its `GpuiVirtualListState` offset
    if vk == VIEW_KIND_LIST {
        if let Some(vl) = env.virtual_lists.get(&(node as usize)) {
            let next_acc = (
                st.acc_scroll.0 - sticky_dx + n.scroll_x,
                st.acc_scroll.1 - sticky_dy + n.scroll_y,
            );
            let next_nearest = (n.scroll_x, n.scroll_y);
            let next_nearest_vp = (raw_f.w, raw_f.h);
            let vp_len = if vl.horizontal { raw_f.w } else { raw_f.h };
            for (slot_idx, &slot_child) in n.children.iter().enumerate() {
                let Some((sx, sy)) = vl.slot_visual_offset_in_viewport(slot_idx, vp_len) else {
                    continue;
                };
                let slot_frame = (*slot_child).applied.frame.unwrap_or_default();
                let slot_parent_mat = Transform2D::multiply(
                    world_mat,
                    Transform2D {
                        a: 1.0,
                        b: 0.0,
                        c: 0.0,
                        d: 1.0,
                        tx: sx - slot_frame.x,
                        ty: sy - slot_frame.y,
                    },
                );
                visit_node(
                    env,
                    slot_child,
                    VisitState {
                        parent_transform: slot_parent_mat,
                        acc_scroll: next_acc,
                        nearest_scroll: next_nearest,
                        nearest_scroll_vp: next_nearest_vp,
                        clip: next_clip,
                        rounded_clip: next_rounded_clip,
                        parent_opacity: opacity,
                        parent_bg_argb: effective_bg_argb,
                        parent_bg_solid: next_bg_solid,
                        parent_opacity_group: opacity_group,
                        parent_group_has_bg: next_group_has_bg,
                        skip_node: st.skip_node,
                    },
                );
            }
            return;
        }
    }

    // The parent transform already includes its sticky displacement.
    let next_acc = (st.acc_scroll.0 - sticky_dx + n.scroll_x, st.acc_scroll.1 - sticky_dy + n.scroll_y);
    let next_nearest = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (n.scroll_x, n.scroll_y)
    } else {
        (st.nearest_scroll.0 - sticky_dx, st.nearest_scroll.1 - sticky_dy)
    };
    let next_nearest_vp = if vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST {
        (raw_f.w, raw_f.h)
    } else {
        st.nearest_scroll_vp
    };

    let child_transform = Transform2D::multiply(
        world_mat,
        Transform2D {
            a: 1.0,
            b: 0.0,
            c: 0.0,
            d: 1.0,
            tx: -n.scroll_x,
            ty: -n.scroll_y,
        },
    );
    for child in paint_children(node, &doc.overlays) {
        if !doc.overlays.is_open(child) && child != st.skip_node {
            // A lifted box keeps its layout frame relative to the skipped DOM parents.
            let mut transform = child_transform;
            if (*child).parent != node {
                let mut parent = (*child).parent;
                while parent != node {
                    let frame = (*parent).applied.frame.unwrap_or_default();
                    transform.tx += frame.x;
                    transform.ty += frame.y;
                    parent = (*parent).parent;
                }
            }
            visit_node(
                env,
                child,
                VisitState {
                    parent_transform: transform,
                    acc_scroll: next_acc,
                    nearest_scroll: next_nearest,
                    nearest_scroll_vp: next_nearest_vp,
                    clip: next_clip,
                    rounded_clip: next_rounded_clip,
                    parent_opacity: opacity,
                    parent_bg_argb: effective_bg_argb,
                    parent_bg_solid: next_bg_solid,
                    parent_opacity_group: opacity_group,
                    parent_group_has_bg: next_group_has_bg,
                    skip_node: st.skip_node,
                },
            );
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn anonymous_flex_text_child_trims_leading_and_trailing_collapsible_whitespace() {
        use bake_core::doc::Doc;
        use bake_core::tags::{Tag, DISPLAY_FLEX};
        let mut doc = Doc::new(bake_core::doc::HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let label = doc.create_baked_node(Tag::Label);
            (*label).computed.display = DISPLAY_FLEX;
            let text_node = doc.create_baked_node(Tag::Text);
            (*text_node).parent = label;
            (*text_node).text = Some(" Remember me ".into());
            assert_eq!(
                bake_core::doc::flex_trimmed_text(&*text_node, " Remember me "),
                " Remember me "
            );
            doc.set_attr(text_node, "data-bake-text", Some("1"));
            assert_eq!(
                bake_core::doc::flex_trimmed_text(&*text_node, " Remember me "),
                "Remember me"
            );
        }
    }
}
