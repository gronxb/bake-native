//! DOM-to-flat-`SceneFrame` traversal and per-node `PaintRecord` construction.

use std::collections::HashMap;

use crate::host::DesktopDoc as Doc;
use bake_core::events::paint_children;
use bake_core::node::Node;
use bake_core::style::{Frame, Transform2D};
use bake_core::tags::Tag;

use crate::text_edit::TextEditState;

use super::geometry::{center_rect_in_viewport, composite_argb_over, make_backdrop_record};
use super::{OpacityGroup, PaintRecord, SceneFrame};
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
    text_edits: &HashMap<usize, TextEditState>,
) -> SceneFrame {
    build_scene_frame_split(doc, text_edits, true)
}

/// Build the page paint scene, optionally omitting modal top-layer overlays (and anything stacked
/// above a modal) when the desktop window renders them in a full-window overlay above the titlebar.
pub unsafe fn build_scene_frame_split(
    doc: &Doc,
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
        text_edits,
        out,
        chrome_out: overlay_chrome,
        viewport: entry_vp,
    };
    visit_node(&mut env, entry_node, VisitState::overlay(top_mat, entry_vp, entry_bg));
}

struct VisitEnv<'a> {
    doc: &'a Doc,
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

#[cfg(test)]
mod tests {
    #[test]
    fn anonymous_flex_text_child_trims_leading_and_trailing_collapsible_whitespace() {
        use bake_core::doc::Doc;
        use bake_core::tags::{Tag, DISPLAY_FLEX};
        use crate::native_host::GpuiNativeHost;
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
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
