//! DOM-to-flat-`SceneFrame` traversal and per-node `PaintRecord` construction.

use std::collections::HashMap;

use crate::host::DesktopDoc as Doc;
use bake_core::paint_order::lifted_parent_offset;
use bake_core::node::Node;
use bake_core::style::{Frame, Transform2D};
use bake_core::tags::Tag;

use crate::drawn_text::DrawnText;
use crate::text_edit::TextEditState;

use super::geometry::{center_rect_in_viewport, composite_argb_over, layer_record};
use super::retained::PaintContext;
use bake_core::paint_effects::replay::PaintBackdrop;
use super::{ PaintRecord, SceneFrame};
mod paint;
use paint::visit_node;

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
        if node.kind == Tag::Modal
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

/// Build a flat GPU-ready paint list directly from `bake-core`'s laid-out `Doc`.
pub unsafe fn build_scene_frame(
    doc: &Doc,
    text_edits: &HashMap<u64, TextEditState>,
) -> SceneFrame {
    build_scene_frame_split(doc, text_edits, true)
}

/// Build the page paint scene, optionally omitting modal top-layer overlays (and anything stacked
/// above a modal) when the desktop window renders them in a full-window overlay above the titlebar.
pub unsafe fn build_scene_frame_split(
    doc: &Doc,
    text_edits: &HashMap<u64, TextEditState>,
    include_modal_overlays: bool,
) -> SceneFrame {
    let mut scene = SceneFrame {
        width: doc.viewport_w,
        height: doc.viewport_h,
        // The root links give a lower bound without another count traversal.
        records: Vec::with_capacity(doc.host.view(crate::native_host::GpuiNativeHost::ROOT_ID)
            .map_or(0, |root| root.children.len())),
        left_out: Default::default(),
    };
    if doc.root.is_null() {
        return scene;
    }

    let vp = Frame { w: scene.width, h: scene.height, ..Frame::default() };
    let mut env = VisitEnv::new(doc, text_edits, &mut scene.records, &mut scene.left_out, vp);
    let sheet = find_open_sheet_node(doc);
    let scroll = ((*doc.root).scroll_x, (*doc.root).scroll_y);
    let mut page = VisitState::layer(vp, env.page_bg, scroll);
    page.backdrop.solid = true;
    page.skip_node = sheet.unwrap_or_default();
    paint::visit_children(&mut env, doc.root, page);
    env.flush_chrome();

    if let Some(sheet) = sheet {
        let bounds = compute_sheet_bounds(sheet, vp);
        let frame = (*sheet).applied.frame.unwrap_or_default();
        env.overlay(sheet, (bounds.x - frame.x, bounds.y - frame.y), 0x3300_0000);
        env.flush_chrome();
    }
    env.overlays(if include_modal_overlays { Layers::All } else { Layers::BelowModal });
    scene
}

/// Paint from the first modal through the top of the stack above the desktop titlebar.
pub unsafe fn build_modal_overlay_scene(
    doc: &Doc,
    text_edits: &HashMap<u64, TextEditState>,
    width: f32,
    height: f32,
) -> SceneFrame {
    let mut scene = SceneFrame { width, height, records: Vec::new(), left_out: Default::default() };
    if !doc.root.is_null() && !doc.overlays.entries.is_empty() {
        let vp = Frame { w: width, h: height, ..Frame::default() };
        VisitEnv::new(doc, text_edits, &mut scene.records, &mut scene.left_out, vp).overlays(Layers::ModalAndAbove);
    }
    scene
}

enum Layers {
    All,
    BelowModal,
    ModalAndAbove,
}

struct VisitEnv<'a> {
    doc: &'a Doc,
    text_edits: &'a HashMap<u64, TextEditState>,
    out: &'a mut Vec<PaintRecord>,
    left_out: &'a mut DrawnText,
    chrome_out: Vec<PaintRecord>,
    viewport: Frame,
    page_bg: u32,
}

impl<'a> VisitEnv<'a> {
    unsafe fn new(
        doc: &'a Doc,
        text_edits: &'a HashMap<u64, TextEditState>,
        out: &'a mut Vec<PaintRecord>,
        left_out: &'a mut DrawnText,
        viewport: Frame,
    ) -> Self {
        let page_bg = composite_argb_over(
            (*doc.root).computed.background_color,
            if doc.dark_mode { 0xFF00_0000 } else { 0xFFFF_FFFF },
        );
        Self { doc, text_edits, out, left_out, chrome_out: Vec::new(), viewport, page_bg }
    }

    fn flush_chrome(&mut self) {
        self.out.append(&mut self.chrome_out);
    }

    unsafe fn overlays(&mut self, layers: Layers) {
        let entries = &self.doc.overlays.entries;
        let first_modal = entries.iter().position(|e| e.is_modal).unwrap_or(entries.len());
        let stack = match layers {
            Layers::All => &entries[..],
            Layers::BelowModal => &entries[..first_modal],
            Layers::ModalAndAbove => &entries[first_modal..],
        };
        let page = self.viewport;
        for entry in stack {
            if entry.node.is_null() || (*entry.node).removed {
                continue;
            }
            // In a combined scene only the modal itself gets the modal viewport.
            self.viewport = if entry.is_modal && matches!(layers, Layers::All) {
                self.doc.modal_viewport().map_or(page, |(w, h)| Frame { w, h, ..page })
            } else {
                page
            };
            let offset = lifted_parent_offset(entry.node, self.doc.root);
            self.overlay(entry.node, offset, 0);
        }
        self.flush_chrome();
    }

    unsafe fn overlay(&mut self, node: *mut Node, (tx, ty): (f32, f32), backdrop: u32) {
        if backdrop >> 24 != 0 {
            self.out.push(layer_record(self.viewport, backdrop));
        }
        let bg = composite_argb_over(backdrop, self.page_bg);
        let mut state = VisitState::layer(self.viewport, bg, (0., 0.));
        state.geometry.world = Transform2D { tx, ty, ..Transform2D::IDENTITY };
        visit_node(self, node, state);
    }
}

#[derive(Clone, Copy)]
struct VisitState {
    geometry: PaintContext,
    rounded_clip: Option<(Frame, [f32; 4])>,
    backdrop: PaintBackdrop,
    skip_node: *mut Node,
}

impl VisitState {
    fn layer(vp: Frame, parent_bg_argb: u32, scroll: (f32, f32)) -> Self {
        let world = Transform2D { tx: -scroll.0, ty: -scroll.1, ..Transform2D::IDENTITY };
        Self {
            geometry: PaintContext::root(world, Some(vp), scroll),
            rounded_clip: None,
            backdrop: PaintBackdrop { color: parent_bg_argb, ..Default::default() },
            skip_node: std::ptr::null_mut(),
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn anonymous_flex_text_child_trims_leading_and_trailing_collapsible_whitespace() {
        use bake_core::doc::Doc;
        use bake_core::tags::{Tag, DISPLAY_FLEX};
        use crate::native_host::GpuiNativeHost;
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        unsafe {
            let label = doc.create_baked_node(Tag::View);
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
