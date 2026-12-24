//! Custom GPUI `Element` (`BakeGpuiRootElement`) rendering `bake-core`'s laid-out `SceneFrame`
//! directly onto Metal (macOS) / DirectX 11 (Windows) WITHOUT duplicating GPUI's Taffy layout.

mod box_paint;
mod controls_paint;
mod geometry;
mod inline_paint;
mod media_chrome_paint;
mod pointer;
#[cfg(test)]
pub(crate) use pointer::release_primary;
mod sided_box;
mod text_field_paint;
pub(crate) use text_field_paint::FieldFont;
mod text_paint;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, Element, ElementId, FocusHandle,
    GlobalElementId, Hitbox, HitboxBehavior, InspectorElementId, IntoElement, LayoutId, Pixels,
    Point, SharedString, Size, Style, Window, point, px, quad, size,
};

use crate::drawn_text::{self, painted, painted_from_core};
pub use crate::images::{DecodedMedia, SvgImageCache};
pub use geometry::{
    blink_aligned_paint_y, border_only_quad_bg, preblend_argb_over_backdrop,
    ring_quad_bounds_and_corners,
};
#[allow(unused_imports)]
pub(crate) use box_paint::paint_with_opacity;
#[allow(unused_imports)]
pub(crate) use geometry::{
    argb_to_hsla, compute_object_fit_box, font_weight_for_gpui_family,
    font_weight_from_u16, letter_spaced_glyph_x, light_on_dark_gamma_boost, raw_glyph_id,
    snapped_box, subpixel_rounded,
};

use crate::host::BakeDesktopHost;
use crate::scene::{PaintContent, PaintRecord, SceneFrame};
use crate::select_menu::SelectMenuPresenter;

use box_paint::{paint_box_overlays, paint_box_surface};
use controls_paint::{ControlPaintParams, paint_control_content};
use inline_paint::paint_inline_boxes;
use media_chrome_paint::{
    paint_chart_content, paint_header_content, paint_image_content, paint_svg_content,
    paint_tabbar_content,
};
use pointer::register_pointer_handlers;
use text_paint::{TextPaintParams, paint_text_content};

pub type ImeRegisterFn = Rc<dyn Fn(Bounds<Pixels>, &mut Window, &mut App)>;

pub struct BakeGpuiRootElement {
    pub host: Rc<RefCell<BakeDesktopHost>>,
    pub svg_cache: Rc<RefCell<SvgImageCache>>,
    pub drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    pub focus_handle: Option<FocusHandle>,
    pub ime_register: Option<ImeRegisterFn>,
    pub select_menu: Option<Rc<SelectMenuPresenter>>,
}

impl IntoElement for BakeGpuiRootElement {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

pub struct BakePrepaintState {
    pub scene: SceneFrame,
    pub hitbox: Hitbox,
    views: HashMap<usize, gpui::AnyElement>,
}

impl BakePrepaintState {
    fn new(
        scene: SceneFrame,
        hitbox: Hitbox,
        host: &BakeDesktopHost,
        origin: Point<Pixels>,
        window: &mut Window,
        cx: &mut App,
    ) -> Self {
        let mut views = HashMap::new();
        if !host.views().is_empty() {
            for rec in &scene.records {
                let Some(mut element) = host.view_element(rec) else { continue };
                let bounds = rec.world_aabb();
                let mask = rec.content_clip.or(rec.clip_rect).map(|clip| ContentMask {
                    bounds: Bounds {
                        origin: point(origin.x + px(clip.x), origin.y + px(clip.y)),
                        size: size(px(clip.w), px(clip.h)),
                    },
                });
                window.with_content_mask(mask, |window| {
                    element.prepaint_as_root(
                        point(origin.x + px(bounds.x), origin.y + px(bounds.y)),
                        size(px(bounds.w), px(bounds.h)).into(),
                        window,
                        cx,
                    );
                });
                views.insert(rec.node_ptr, element);
            }
        }
        Self { scene, hitbox, views }
    }
}

#[allow(clippy::too_many_arguments)]
fn paint_record(
    rec: &PaintRecord,
    view: Option<&mut gpui::AnyElement>,
    origin: Point<Pixels>,
    default_font: Option<&str>,
    ellipsis_cmap_glyph: Option<u32>,
    app_fonts: &Rc<RefCell<crate::fonts::AppFontRegistry>>,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) {
    let general_xform = rec.has_general_transform();
    let aabb = rec.world_aabb();
    let bounds = Bounds {
        origin: point(origin.x + px(aabb.x), origin.y + px(aabb.y)),
        size: size(px(aabb.w.max(0.0)), px(aabb.h.max(0.0))),
    };
    let clamped_r = rec.radius;
    let corners = Corners {
        top_left: px(clamped_r[0]),
        top_right: px(clamped_r[1]),
        bottom_right: px(clamped_r[2]),
        bottom_left: px(clamped_r[3]),
    };

    let draw_inner = |window: &mut Window, cx: &mut App| {
        // Snap both box edges independently. Text keeps its fractional layout origin.
        let content_bounds = bounds;
        let box_bounds = if general_xform { bounds } else { snapped_box(bounds, window.scale_factor()) };

        // 1 & 2. Shadows, effects, backgrounds, borders, CSS gradients & background-image
        let surface = paint_box_surface(
            rec,
            general_xform,
            origin,
            content_bounds,
            box_bounds,
            clamped_r,
            corners,
            svg_cache,
            window,
            cx,
        );

        // 3. Leaf content
        let bounds = content_bounds;
        let paint_content = |window: &mut Window, cx: &mut App| match &rec.content {
            PaintContent::Box => {}
            PaintContent::Text {
                text,
                fragments,
                inline_boxes,
                color_argb,
                font_size,
                font_family,
                font_weight,
                font_synthesis_weight,
                font_synthesis_style,
                smoothing,
                italic,
                line_height,
                text_align,
                max_lines,
                ellipsis,
                preserve_spaces,
                nowrap,
                word_break,
                rtl,
                bg_argb,
                text_decoration,
                font_variant_numeric,
                underline_offset,
                letter_spacing,
                insets,
                ..
            } => {
                let params = TextPaintParams {
                    rec,
                    bounds,
                    text,
                    color_argb: *color_argb,
                    font_size: *font_size,
                    font_family,
                    font_weight: *font_weight,
                    font_synthesis_weight: *font_synthesis_weight,
                    font_synthesis_style: *font_synthesis_style,
                    smoothing: *smoothing,
                    italic: *italic,
                    line_height: *line_height,
                    text_align: *text_align,
                    max_lines: *max_lines,
                    ellipsis: *ellipsis,
                    inserted_ellipsis: false,
                    preserve_spaces: *preserve_spaces,
                    nowrap: *nowrap,
                    word_break: *word_break,
                    rtl: *rtl,
                    bg_argb: *bg_argb,
                    text_decoration: *text_decoration,
                    font_variant_numeric: *font_variant_numeric,
                    underline_offset: *underline_offset,
                    letter_spacing: *letter_spacing,
                    insets: *insets,
                    default_font,
                    ellipsis_cmap_glyph,
                    fade: 1.0,
                    own_engine: None,
                    line_metrics: None,
                };
                paint_inline_boxes(rec, bounds, inline_boxes, svg_cache, window, cx);
                if fragments.is_empty() && inline_boxes.is_empty() {
                    let lines = paint_text_content(&params, app_fonts, svg_cache, window, cx);
                    painted(svg_cache, rec.node_ptr, lines);
                } else {
                    painted_from_core(svg_cache, rec.node_ptr);
                    for fragment in fragments {
                        paint_text_content(&params.fragment(fragment), app_fonts, svg_cache, window, cx);
                    }
                }
            }
            PaintContent::Chart { points, line_color_argb } => {
                paint_chart_content(rec, bounds, points, *line_color_argb, window);
            }
            PaintContent::Svg { xml, color_argb } => {
                paint_svg_content(rec, general_xform, aabb, bounds, corners, xml, *color_argb, svg_cache, window, cx);
            }
            PaintContent::Control {
                kind,
                fraction,
                accent,
                value,
                lines,
                pieces,
                placeholder,
                checked,
                disabled,
                secure,
                focused,
                focus_visible: _,
                cursor_utf8,
                selection_utf8,
                marked_utf8,
                color_argb,
                placeholder_color_argb,
                font_variant_numeric,
                face,
                font_size,
                line_height,
                font_weight,
                text_align,
                letter_spacing,
                insets,
                scroll,
                dark_mode,
            } => {
                let lines = paint_control_content(
                    &ControlPaintParams {
                        rec,
                        bounds,
                        clamped_r,
                        corners,
                        has_bg: surface.has_bg,
                        has_border: surface.has_border,
                        default_font,
                        app_fonts,
                        kind: *kind,
                        fraction: *fraction,
                        accent: *accent,
                        value,
                        lines: lines.as_deref(),
                        pieces: pieces.as_deref(),
                        placeholder,
                        checked: *checked,
                        disabled: *disabled,
                        secure: *secure,
                        focused: *focused,
                        cursor_utf8: *cursor_utf8,
                        selection_utf8: *selection_utf8,
                        marked_utf8: *marked_utf8,
                        color_argb: *color_argb,
                        placeholder_color_argb: *placeholder_color_argb,
                        font_variant_numeric: *font_variant_numeric,
                        face,
                        font_size: *font_size,
                        line_height: *line_height,
                        font_weight: *font_weight,
                        text_align: *text_align,
                        letter_spacing: *letter_spacing,
                        insets: *insets,
                        scroll: *scroll,
                        dark_mode: *dark_mode,
                    },
                    svg_cache,
                    window,
                    cx,
                );
                // An empty field shows no text, so there is nothing to compare.
                if lines > 0 {
                    painted(svg_cache, rec.node_ptr, lines);
                }
            }
            PaintContent::Image {
                src,
                object_fit,
                pos_x_pct,
                pos_x_px,
                pos_y_pct,
                pos_y_px,
                insets,
            } => {
                paint_image_content(
                    rec,
                    general_xform,
                    aabb,
                    box_bounds,
                    corners,
                    src,
                    *object_fit,
                    *pos_x_pct,
                    *pos_x_px,
                    *pos_y_pct,
                    *pos_y_px,
                    *insets,
                    svg_cache,
                    window,
                    cx,
                );
            }
            PaintContent::Header(hdr) => {
                paint_header_content(rec, hdr, origin, bounds, svg_cache, window, cx);
            }
            PaintContent::TabBar(tb) => {
                paint_tabbar_content(rec, tb, origin, bounds, svg_cache, window, cx);
            }
            PaintContent::Canvas(frame) => {
                let image = svg_cache.borrow_mut().canvas_image(frame);
                paint_with_opacity(rec.opacity, bounds, window, cx, |window, _cx| {
                    let _ = window.paint_image(bounds, corners, image, 0, false);
                });
            }
            PaintContent::Custom { .. } => {
                if let Some(element) = view {
                    paint_with_opacity(rec.opacity, bounds, window, cx, |window, cx| {
                        element.paint(window, cx);
                    });
                }
            }
        };
        if let Some(c) = rec.content_clip {
            let mask_bounds = Bounds {
                origin: point(origin.x + px(c.x), origin.y + px(c.y)),
                size: size(px(c.w.max(0.0)), px(c.h.max(0.0))),
            };
            window.with_content_mask(Some(ContentMask { bounds: mask_bounds }), |window| {
                paint_content(window, cx)
            });
        } else {
            paint_content(window, cx);
        }

        // 4. Media border re-stroke, outer spread ring, and UA :focus-visible outline
        paint_box_overlays(rec, &surface, bounds, clamped_r, corners, svg_cache, window, cx);
    };

    if let Some(c) = rec.clip_rect {
        let mask_bounds = Bounds {
            origin: point(origin.x + px(c.x), origin.y + px(c.y)),
            size: size(px(c.w.max(0.0)), px(c.h.max(0.0))),
        };
        window.with_content_mask(Some(ContentMask { bounds: mask_bounds }), |window| {
            draw_inner(window, cx);
        });
    } else {
        draw_inner(window, cx);
    }
}

fn load_missing_images(host: &RefCell<BakeDesktopHost>, images: &RefCell<SvgImageCache>) {
    let missing = images.borrow_mut().take_missing();
    if !missing.is_empty() {
        host.borrow().load_images_again(missing);
    }
}

impl Element for BakeGpuiRootElement {
    type RequestLayoutState = ();
    type PrepaintState = BakePrepaintState;

    fn id(&self) -> Option<ElementId> {
        Some(ElementId::Name(SharedString::from("bn-gpui-root")))
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size = Size {
            width: gpui::relative(1.0).into(),
            height: gpui::relative(1.0).into(),
        };
        let layout_id = window.request_layout(style, [], cx);
        (layout_id, ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let w: f32 = bounds.size.width.into();
        let h: f32 = bounds.size.height.into();
        let dpr = window.scale_factor();
        let mut h_mut = self.host.borrow_mut();
        h_mut.set_root_window_origin(f32::from(bounds.origin.x), f32::from(bounds.origin.y));
        h_mut.ensure_text_system(window.text_system().clone());
        let include_modals = !h_mut.separate_modal_layer();
        let scene = h_mut.build_scene_split(w, h, dpr, include_modals);
        drop(h_mut);
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::Normal);
        BakePrepaintState::new(scene, hitbox, &self.host.borrow(), bounds.origin, window, cx)
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.svg_cache.borrow_mut().begin_frame(window);
        drawn_text::begin(&self.svg_cache, &prepaint.scene.left_out, true);
        let origin = bounds.origin;
        let (default_font, ellipsis_gid, app_fonts, root_bg_argb, separate_modals, cursor_style) = {
            let h = self.host.borrow();
            (
                h.default_font_family().map(ToOwned::to_owned),
                h.ellipsis_cmap_glyph(),
                h.app_fonts(),
                unsafe { h.doc.canvas_argb() },
                h.separate_modal_layer(),
                h.hovered_cursor_style(),
            )
        };
        if !separate_modals {
            window.set_cursor_style(cursor_style, &prepaint.hitbox);
        }
        if ((root_bg_argb >> 24) & 0xFF) > 0 {
            window.paint_quad(quad(
                bounds,
                Corners::all(px(0.0)),
                argb_to_hsla(root_bg_argb, 1.0),
                Edges::all(px(0.0)),
                gpui::transparent_black(),
                BorderStyle::Solid,
            ));
        }
        for (rec_idx, rec) in prepaint.scene.records.iter().enumerate() {
            if let Some(blur_css) = crate::backdrop::backdrop_blur_css_px(rec) {
                crate::backdrop::paint_backdrop_blur(
                    &prepaint.scene.records[..rec_idx],
                    rec,
                    blur_css,
                    root_bg_argb,
                    bounds,
                    origin,
                    default_font.as_deref(),
                    ellipsis_gid,
                    &app_fonts,
                    &self.svg_cache,
                    window,
                    cx,
                );
            }
            paint_record(
                rec,
                prepaint.views.get_mut(&rec.node_ptr),
                origin,
                default_font.as_deref(),
                ellipsis_gid,
                &app_fonts,
                &self.svg_cache,
                window,
                cx,
            );
        }

        load_missing_images(&self.host, &self.svg_cache);

        if separate_modals {
            self.svg_cache.borrow_mut().page_backdrop_snapshot =
                Some((origin, prepaint.scene.records.clone()));
        } else {
            self.svg_cache.borrow_mut().page_backdrop_snapshot = None;
            if let Some(register) = &self.ime_register {
                if self.host.borrow().focused_is_text_input() {
                    register(bounds, window, cx);
                }
            }
            register_pointer_handlers(
                &self.host,
                &prepaint.hitbox,
                &self.drag_origin,
                &self.focus_handle,
                &self.select_menu,
                bounds,
                origin,
                true,
                window,
            );
        }
    }
}

/// Full-window GPUI element rendering top-layer modal dialogs + `::backdrop` ABOVE the
/// integrated custom titlebar so `dialog.showModal()` covers the entire window `(0, 0, w, h)`
/// with full-window hit-testing coordinates.
pub struct BakeGpuiModalOverlayElement {
    pub host: Rc<RefCell<BakeDesktopHost>>,
    pub svg_cache: Rc<RefCell<SvgImageCache>>,
    pub drag_origin: Rc<RefCell<Option<(f32, f32)>>>,
    pub focus_handle: Option<FocusHandle>,
    pub ime_register: Option<ImeRegisterFn>,
    pub select_menu: Option<Rc<SelectMenuPresenter>>,
}

impl IntoElement for BakeGpuiModalOverlayElement {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

impl Element for BakeGpuiModalOverlayElement {
    type RequestLayoutState = ();
    type PrepaintState = BakePrepaintState;

    fn id(&self) -> Option<ElementId> {
        Some(ElementId::Name(SharedString::from("bn-gpui-modal-overlay")))
    }

    fn source_location(&self) -> Option<&'static core::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.size = Size {
            width: gpui::relative(1.0).into(),
            height: gpui::relative(1.0).into(),
        };
        let layout_id = window.request_layout(style, [], cx);
        (layout_id, ())
    }

    fn prepaint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        let w: f32 = bounds.size.width.into();
        let h: f32 = bounds.size.height.into();
        let mut h_mut = self.host.borrow_mut();
        h_mut.ensure_text_system(window.text_system().clone());
        let scene = h_mut.build_modal_scene(w, h);
        drop(h_mut);
        let hitbox = window.insert_hitbox(bounds, HitboxBehavior::BlockMouse);
        BakePrepaintState::new(scene, hitbox, &self.host.borrow(), bounds.origin, window, cx)
    }

    fn paint(
        &mut self,
        _id: Option<&GlobalElementId>,
        _inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _request_layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        let origin = bounds.origin;
        let (default_font, ellipsis_gid, app_fonts, root_bg_argb, cursor_style) = {
            let h = self.host.borrow();
            (
                h.default_font_family().map(ToOwned::to_owned),
                h.ellipsis_cmap_glyph(),
                h.app_fonts(),
                unsafe { h.doc.canvas_argb() },
                h.hovered_cursor_style(),
            )
        };
        window.set_cursor_style(cursor_style, &prepaint.hitbox);
        drawn_text::begin(&self.svg_cache, &prepaint.scene.left_out, false);
        let shifted_page_records = if prepaint
            .scene
            .records
            .iter()
            .any(|r| crate::backdrop::backdrop_blur_css_px(r).is_some())
        {
            self.svg_cache
                .borrow()
                .page_backdrop_snapshot
                .as_ref()
                .map(|(page_origin, recs)| {
                    let dx: f32 = (page_origin.x - origin.x).into();
                    let dy: f32 = (page_origin.y - origin.y).into();
                    crate::backdrop::shift_backdrop_records(recs, dx, dy)
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        for (rec_idx, rec) in prepaint.scene.records.iter().enumerate() {
            if let Some(blur_css) = crate::backdrop::backdrop_blur_css_px(rec) {
                let mut behind = Vec::with_capacity(shifted_page_records.len() + rec_idx);
                behind.extend_from_slice(&shifted_page_records);
                behind.extend_from_slice(&prepaint.scene.records[..rec_idx]);
                crate::backdrop::paint_backdrop_blur(
                    &behind,
                    rec,
                    blur_css,
                    root_bg_argb,
                    bounds,
                    origin,
                    default_font.as_deref(),
                    ellipsis_gid,
                    &app_fonts,
                    &self.svg_cache,
                    window,
                    cx,
                );
            }
            paint_record(
                rec,
                prepaint.views.get_mut(&rec.node_ptr),
                origin,
                default_font.as_deref(),
                ellipsis_gid,
                &app_fonts,
                &self.svg_cache,
                window,
                cx,
            );
        }
        load_missing_images(&self.host, &self.svg_cache);

        if let Some(register) = &self.ime_register {
            if self.host.borrow().focused_is_text_input() {
                register(bounds, window, cx);
            }
        }
        register_pointer_handlers(
            &self.host,
            &prepaint.hitbox,
            &self.drag_origin,
            &self.focus_handle,
            &self.select_menu,
            bounds,
            origin,
            false,
            window,
        );
    }
}
