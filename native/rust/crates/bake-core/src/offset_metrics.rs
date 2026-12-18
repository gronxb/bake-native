//! CSSOM View offset and client box metrics (`offsetLeft`, `offsetTop`, `offsetWidth`,
//! `offsetHeight`, `offsetParent`, `clientLeft`, `clientTop`, `clientWidth`, `clientHeight`).
//!
//! Computed from untransformed layout frames without applying CSS `transform` or ancestor scroll
//! offsets, matching Chromium's CSSOM View behavior.

use bake_css::ElementState;

use crate::doc::{containing_block_of, has_fixed_cb_ancestor};
use crate::events::sticky_offset_for_node;
use crate::node::Node;
use crate::sticky::{POSITION_ABSOLUTE, POSITION_FIXED, POSITION_STATIC};
use crate::style::{Frame, StyleComputed};
use crate::tags::{Tag, DISPLAY_CONTENTS, DISPLAY_INLINE, DISPLAY_NONE};

const TOP_LAYER_STATES: ElementState = ElementState::POPOVER_OPEN.union(ElementState::MODAL);

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OffsetMetrics {
    pub offset_left: f32,
    pub offset_top: f32,
    pub offset_width: f32,
    pub offset_height: f32,
    pub client_left: f32,
    pub client_top: f32,
    pub client_width: f32,
    pub client_height: f32,
    pub offset_parent: *const Node,
}

impl Default for OffsetMetrics {
    fn default() -> Self {
        Self {
            offset_left: 0.0,
            offset_top: 0.0,
            offset_width: 0.0,
            offset_height: 0.0,
            client_left: 0.0,
            client_top: 0.0,
            client_width: 0.0,
            client_height: 0.0,
            offset_parent: std::ptr::null(),
        }
    }
}

#[inline]
fn is_replaced_inline(tag: Tag) -> bool {
    matches!(
        tag,
        Tag::Img
            | Tag::Image
            | Tag::Input
            | Tag::TextInput
            | Tag::Textarea
            | Tag::Select
            | Tag::Button
            | Tag::Progress
            | Tag::Meter
            | Tag::Switch
            | Tag::ActivityIndicator
            | Tag::Video
            | Tag::Canvas
            | Tag::Svg
            | Tag::Chart
            | Tag::SwiftUi
            | Tag::Custom
    )
}

/// Layout border widths `(left, top, right, bottom)`: Tailwind `ring-*` stores its paint ring in
/// `border_width_*` with `border_is_ring = true` and contributes zero layout border.
#[inline]
fn layout_borders(c: &StyleComputed) -> (f32, f32, f32, f32) {
    if c.border_is_ring {
        (0.0, 0.0, 0.0, 0.0)
    } else {
        (
            c.border_width_left,
            c.border_width_top,
            c.border_width_right,
            c.border_width_bottom,
        )
    }
}

#[inline]
unsafe fn node_frame(node: *const Node) -> Frame {
    let n = &*node;
    if let Some(f) = n.applied.frame {
        return f;
    }
    if n.is_root && !n.doc.is_null() {
        let doc = &*n.doc;
        return Frame {
            x: 0.0,
            y: 0.0,
            w: doc.viewport_w,
            h: doc.viewport_h,
        };
    }
    Frame::default()
}

/// Returns true if `node` is connected to the document root and generates a CSS layout box.
unsafe fn has_connected_layout_box(node: *const Node) -> bool {
    if node.is_null() || (*node).computed.display == DISPLAY_CONTENTS {
        return false;
    }
    let mut cur = node;
    let mut reached_root = false;
    while !cur.is_null() {
        let n = &*cur;
        if n.removed || n.computed.display == DISPLAY_NONE || crate::node::is_list_slot_unbound(cur)
        {
            return false;
        }
        if n.is_root {
            reached_root = true;
            break;
        }
        cur = n.parent;
    }
    reached_root
}

/// Finds `node`'s CSSOM View `offsetParent` (or null for root and `position: fixed`).
unsafe fn find_offset_parent(node: *const Node) -> *const Node {
    let n = &*node;
    if n.is_root || n.computed.position == POSITION_FIXED {
        return std::ptr::null();
    }
    let is_static = n.computed.position == POSITION_STATIC;
    let mut cur = n.parent as *const Node;
    while !cur.is_null() {
        let anc = &*cur;
        if anc.computed.display == DISPLAY_CONTENTS || anc.generated.is_some() {
            cur = anc.parent as *const Node;
            continue;
        }
        if anc.is_root
            || anc.computed.position != POSITION_STATIC
            || (is_static && matches!(anc.kind, Tag::Table | Tag::Td | Tag::Th))
        {
            return cur;
        }
        cur = anc.parent as *const Node;
    }
    std::ptr::null()
}

/// Computes CSSOM View `offset*`, `client*`, and `offsetParent` for `node`, walking untransformed
/// layout frames and ignoring CSS `transform` and ancestor scroll offsets.
pub unsafe fn offset_metrics(node: *const Node) -> OffsetMetrics {
    if !has_connected_layout_box(node) {
        return OffsetMetrics::default();
    }

    let n = &*node;
    let f = node_frame(node);
    let (client_left, client_top, client_width, client_height) =
        if n.computed.display == DISPLAY_INLINE && !is_replaced_inline(n.kind) {
            (0.0, 0.0, 0.0, 0.0)
        } else {
            let (bl, bt, br, bb) = layout_borders(&n.computed);
            (bl, bt, (f.w - bl - br).max(0.0), (f.h - bt - bb).max(0.0))
        };

    if n.is_root {
        return OffsetMetrics {
            offset_left: 0.0,
            offset_top: 0.0,
            offset_width: f.w,
            offset_height: f.h,
            client_left,
            client_top,
            client_width,
            client_height,
            offset_parent: std::ptr::null(),
        };
    }

    let offset_parent = find_offset_parent(node);
    let (sdx, sdy) = sticky_offset_for_node(node);
    let (lx, ly) = crate::node::list_slot_offset(node);
    let mut x = f.x + sdx + lx;
    let mut y = f.y + sdy + ly;

    let pos = n.computed.position;
    let is_top_layer = n.element_state.intersects(TOP_LAYER_STATES);
    let (mut reached_cb, mut cb) =
        if is_top_layer || (pos == POSITION_FIXED && !has_fixed_cb_ancestor(node)) {
            (false, std::ptr::null::<Node>())
        } else if pos == POSITION_ABSOLUTE || pos == POSITION_FIXED {
            (false, containing_block_of(node, pos) as *const Node)
        } else {
            (true, std::ptr::null::<Node>())
        };

    let mut cur = n.parent as *const Node;
    while !cur.is_null() && cur != offset_parent && !(*cur).is_root {
        if !reached_cb && !cb.is_null() && cur == cb {
            reached_cb = true;
        }
        let cf = node_frame(cur);
        if reached_cb {
            let (csdx, csdy) = sticky_offset_for_node(cur);
            let (clx, cly) = crate::node::list_slot_offset(cur);
            x += cf.x + csdx + clx;
            y += cf.y + csdy + cly;
            let cpos = (*cur).computed.position;
            if (*cur).element_state.intersects(TOP_LAYER_STATES)
                || (cpos == POSITION_FIXED && !has_fixed_cb_ancestor(cur))
            {
                reached_cb = false;
                cb = std::ptr::null();
            } else if cpos == POSITION_ABSOLUTE || cpos == POSITION_FIXED {
                reached_cb = false;
                cb = containing_block_of(cur, cpos) as *const Node;
            }
        } else {
            x += cf.x;
            y += cf.y;
        }
        cur = (*cur).parent as *const Node;
    }

    if !offset_parent.is_null() {
        let (pbl, pbt, _, _) = layout_borders(&(*offset_parent).computed);
        x -= pbl;
        y -= pbt;
    }

    OffsetMetrics {
        offset_left: x,
        offset_top: y,
        offset_width: f.w,
        offset_height: f.h,
        client_left,
        client_top,
        client_width,
        client_height,
        offset_parent,
    }
}

/// FFI entrypoint for `bake_node_get_offset_metrics`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_node_get_offset_metrics(
    node: *const Node,
    out: *mut OffsetMetrics,
) {
    if out.is_null() {
        return;
    }
    if node.is_null() || (*node).doc.is_null() {
        *out = OffsetMetrics::default();
        return;
    }
    *out = offset_metrics(node);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::{Doc, HostCallbacks};
    use crate::events::bounding_client_rect;
    use crate::style::{Frame, Transform2D};
    use crate::style_keys::{StyleKey, UNIT_POINT};
    use crate::tags::{Tag, DISPLAY_CONTENTS, DISPLAY_NONE};

    fn make_doc() -> Box<Doc> {
        Doc::new(HostCallbacks::default(), std::ptr::null_mut())
    }

    unsafe fn set_px(doc: &mut Doc, node: *mut Node, key: StyleKey, val: f32) {
        doc.set_style(node, key, val as f64, UNIT_POINT);
    }

    #[test]
    fn offset_metrics_relative_to_positioned_parent_padding_edge() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            let container = doc.create_node(Tag::Div);
            doc.set_class_list(container, "container");
            doc.load_stylesheet(
                "body { margin: 0; }
                 .container { position: relative; margin-left: 30px; margin-top: 40px; border: 6px solid black; padding: 12px 16px; width: 200px; height: 150px; box-sizing: border-box; }
                 .child { width: 80px; height: 40px; margin-left: 5px; margin-top: 8px; border: 2px solid red; }",
            );
            let child = doc.create_node(Tag::Div);
            doc.set_class_list(child, "child");

            doc.insert_node(root, container, std::ptr::null_mut());
            doc.insert_node(container, child, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            // container border-box is at (30, 40), border=6, padding-top=12, padding-left=16
            // child border-box is at container.x + 6 + 16 + 5 = 57, container.y + 6 + 12 + 8 = 66
            // relative to container's padding edge (36, 46): offsetLeft = 21, offsetTop = 20
            let m = offset_metrics(child);
            assert_eq!(m.offset_parent, container as *const Node);
            assert!((m.offset_left - 21.0).abs() < 1e-3, "offset_left={}", m.offset_left);
            assert!((m.offset_top - 20.0).abs() < 1e-3, "offset_top={}", m.offset_top);
            // `.child` uses default content-box sizing: 80x40 content + 2px border each side = 84x44 border-box
            assert!((m.offset_width - 84.0).abs() < 1e-3, "offset_width={}", m.offset_width);
            assert!((m.offset_height - 44.0).abs() < 1e-3, "offset_height={}", m.offset_height);
            assert!((m.client_left - 2.0).abs() < 1e-3, "client_left={}", m.client_left);
            assert!((m.client_top - 2.0).abs() < 1e-3, "client_top={}", m.client_top);
            assert!((m.client_width - 80.0).abs() < 1e-3, "client_width={}", m.client_width);
            assert!((m.client_height - 40.0).abs() < 1e-3, "client_height={}", m.client_height);

            // container itself has root as offsetParent
            let cm = offset_metrics(container);
            assert_eq!(cm.offset_parent, root as *const Node);
            assert!((cm.offset_left - 30.0).abs() < 1e-3, "container offset_left={}", cm.offset_left);
            assert!((cm.offset_top - 40.0).abs() < 1e-3, "container offset_top={}", cm.offset_top);
            assert!((cm.client_left - 6.0).abs() < 1e-3);
            assert!((cm.client_top - 6.0).abs() < 1e-3);
            assert!((cm.client_width - 188.0).abs() < 1e-3);
            assert!((cm.client_height - 138.0).abs() < 1e-3);
        }
    }

    #[test]
    fn offset_metrics_ignores_transforms_on_self_and_ancestors() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            doc.load_stylesheet(
                ".container { position: relative; margin-left: 20px; margin-top: 30px; padding: 10px; border: 4px solid black; width: 200px; height: 200px; box-sizing: border-box; transform: translate(50px, 80px) scale(2); }
                 .child { width: 60px; height: 30px; transform: translate(15px, 25px) scale(2); }",
            );
            let container = doc.create_node(Tag::Div);
            doc.set_class_list(container, "container");
            let child = doc.create_node(Tag::Div);
            doc.set_class_list(child, "child");

            doc.insert_node(root, container, std::ptr::null_mut());
            doc.insert_node(container, child, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            // getBoundingClientRect reflects the transforms (scaled 4x total!)
            let rect = bounding_client_rect(child);
            assert!(
                (rect.w - 240.0).abs() < 1e-2 && (rect.h - 120.0).abs() < 1e-2,
                "expected transformed boundingClientRect 240x120, got {}x{}",
                rect.w,
                rect.h
            );

            // offset* completely ignores transforms on self and ancestor
            let m = offset_metrics(child);
            assert_eq!(m.offset_parent, container as *const Node);
            assert!((m.offset_left - 10.0).abs() < 1e-3, "offset_left={}", m.offset_left);
            assert!((m.offset_top - 10.0).abs() < 1e-3, "offset_top={}", m.offset_top);
            assert!((m.offset_width - 60.0).abs() < 1e-3, "offset_width={}", m.offset_width);
            assert!((m.offset_height - 30.0).abs() < 1e-3, "offset_height={}", m.offset_height);

            // Direct compositor-bypass transform also does not affect offset metrics
            (*child).direct_transform = Some(Transform2D {
                a: 3.0,
                b: 0.0,
                c: 0.0,
                d: 3.0,
                tx: 99.0,
                ty: 77.0,
            });
            let m2 = offset_metrics(child);
            assert_eq!(m2, m);
        }
    }

    #[test]
    fn offset_metrics_ignores_ancestor_scroll_offsets() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            doc.load_stylesheet(
                ".scroller { position: relative; overflow: scroll; width: 200px; height: 100px; padding: 12px; border: 3px solid black; box-sizing: border-box; }
                 .item { width: 100px; height: 250px; }",
            );
            let scroller = doc.create_node(Tag::Div);
            doc.set_class_list(scroller, "scroller");
            let item = doc.create_node(Tag::Div);
            doc.set_class_list(item, "item");

            doc.insert_node(root, scroller, std::ptr::null_mut());
            doc.insert_node(scroller, item, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            let before_rect = bounding_client_rect(item);
            let before_off = offset_metrics(item);

            doc.set_scroll_offset(scroller, 20.0, 75.0);

            let after_rect = bounding_client_rect(item);
            let after_off = offset_metrics(item);

            assert!((after_rect.x - (before_rect.x - 20.0)).abs() < 1e-3);
            assert!((after_rect.y - (before_rect.y - 75.0)).abs() < 1e-3);
            assert_eq!(after_off, before_off);
            assert_eq!(after_off.offset_parent, scroller as *const Node);
            assert!((after_off.offset_left - 12.0).abs() < 1e-3);
            assert!((after_off.offset_top - 12.0).abs() < 1e-3);
        }
    }

    #[test]
    fn offset_metrics_display_none_contents_visibility_and_fixed() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            doc.load_stylesheet(
                ".rel { position: relative; margin: 20px; border: 4px solid black; padding: 10px; width: 200px; height: 200px; }
                 .hidden { display: none; width: 50px; height: 50px; }
                 .vis-hidden { visibility: hidden; width: 50px; height: 30px; }
                 .fixed { position: fixed; left: 18px; top: 24px; width: 90px; height: 40px; transform: translate(40px, 60px); }
                 .contents { display: contents; }",
            );
            let rel = doc.create_node(Tag::Div);
            doc.set_class_list(rel, "rel");
            let hidden = doc.create_node(Tag::Div);
            doc.set_class_list(hidden, "hidden");
            let hidden_child = doc.create_node(Tag::Div);
            set_px(&mut doc, hidden_child, StyleKey::Width, 20.0);
            set_px(&mut doc, hidden_child, StyleKey::Height, 20.0);
            let vis_hidden = doc.create_node(Tag::Div);
            doc.set_class_list(vis_hidden, "vis-hidden");
            let fixed = doc.create_node(Tag::Div);
            doc.set_class_list(fixed, "fixed");
            let contents = doc.create_node(Tag::Div);
            doc.set_class_list(contents, "contents");

            doc.insert_node(root, rel, std::ptr::null_mut());
            doc.insert_node(rel, hidden, std::ptr::null_mut());
            doc.insert_node(hidden, hidden_child, std::ptr::null_mut());
            doc.insert_node(rel, vis_hidden, std::ptr::null_mut());
            doc.insert_node(rel, fixed, std::ptr::null_mut());
            doc.insert_node(rel, contents, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            // display: none on self -> all 0 + null parent
            assert_eq!(offset_metrics(hidden), OffsetMetrics::default());
            // display: none on ancestor -> all 0 + null parent
            assert_eq!(offset_metrics(hidden_child), OffsetMetrics::default());
            // display: contents on self -> all 0 + null parent
            assert_eq!(offset_metrics(contents), OffsetMetrics::default());

            // visibility: hidden still has a layout box!
            let vm = offset_metrics(vis_hidden);
            assert_eq!(vm.offset_parent, rel as *const Node);
            assert!((vm.offset_width - 50.0).abs() < 1e-3);
            assert!((vm.offset_height - 30.0).abs() < 1e-3);

            // position: fixed -> offsetParent = null, offsetLeft/Top relative to ICB ignoring transform
            let fm = offset_metrics(fixed);
            assert!(fm.offset_parent.is_null(), "fixed offsetParent must be null");
            assert!((fm.offset_left - 18.0).abs() < 1e-3, "fixed offset_left={}", fm.offset_left);
            assert!((fm.offset_top - 24.0).abs() < 1e-3, "fixed offset_top={}", fm.offset_top);
            assert!((fm.offset_width - 90.0).abs() < 1e-3);
            assert!((fm.offset_height - 40.0).abs() < 1e-3);

            // detached node -> all 0 + null parent
            let detached = doc.create_node(Tag::Div);
            assert_eq!(offset_metrics(detached), OffsetMetrics::default());
            // root node -> offsetParent = null, size = viewport
            let rm = offset_metrics(root);
            assert!(rm.offset_parent.is_null());
            assert_eq!(rm.offset_left, 0.0);
            assert_eq!(rm.offset_top, 0.0);
            assert_eq!(rm.offset_width, 400.0);
            assert_eq!(rm.offset_height, 800.0);
        }
    }

    #[test]
    fn offset_metrics_skips_static_wrapper_and_supports_absolute_and_table() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            doc.load_stylesheet(
                ".rel { position: relative; border: 5px solid black; padding: 10px; width: 300px; height: 300px; }
                 .wrap { border: 3px solid blue; padding: 7px; }
                 .flow { width: 40px; height: 20px; }
                 .abs { position: absolute; left: 8px; top: 12px; width: 50px; height: 25px; }",
            );
            let rel = doc.create_node(Tag::Div);
            doc.set_class_list(rel, "rel");
            let wrap = doc.create_node(Tag::Div);
            doc.set_class_list(wrap, "wrap");
            let flow = doc.create_node(Tag::Div);
            doc.set_class_list(flow, "flow");
            let abs = doc.create_node(Tag::Div);
            doc.set_class_list(abs, "abs");

            doc.insert_node(root, rel, std::ptr::null_mut());
            doc.insert_node(rel, wrap, std::ptr::null_mut());
            doc.insert_node(wrap, flow, std::ptr::null_mut());
            doc.insert_node(wrap, abs, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            // flow: rel padding (10) + wrap border (3) + wrap padding (7) = 20
            let fm = offset_metrics(flow);
            assert_eq!(fm.offset_parent, rel as *const Node);
            assert!((fm.offset_left - 20.0).abs() < 1e-3, "flow offset_left={}", fm.offset_left);
            assert!((fm.offset_top - 20.0).abs() < 1e-3, "flow offset_top={}", fm.offset_top);

            // abs: positioned against rel padding edge at (8, 12)
            let am = offset_metrics(abs);
            assert_eq!(am.offset_parent, rel as *const Node);
            assert!((am.offset_left - 8.0).abs() < 1e-3, "abs offset_left={}", am.offset_left);
            assert!((am.offset_top - 12.0).abs() < 1e-3, "abs offset_top={}", am.offset_top);

            // Static child inside static <td> has <td> as offsetParent; positioned child skips static <td>
            let mut td_root = Node::new(
                std::ptr::null_mut(),
                crate::doc::ReleaseQueue::default(),
                Tag::View,
                true,
                taffy::NodeId::from(0u64),
                1,
                true,
            );
            td_root.applied.frame = Some(Frame { x: 0.0, y: 0.0, w: 400.0, h: 400.0 });
            let mut td = Node::new(
                std::ptr::null_mut(),
                crate::doc::ReleaseQueue::default(),
                Tag::Td,
                false,
                taffy::NodeId::from(0u64),
                1,
                true,
            );
            td.parent = &mut td_root as *mut Node;
            td.applied.frame = Some(Frame { x: 20.0, y: 30.0, w: 120.0, h: 60.0 });
            td.computed.border_width_left = 2.0;
            td.computed.border_width_top = 2.0;
            let mut static_in_td = Node::new(
                std::ptr::null_mut(),
                crate::doc::ReleaseQueue::default(),
                Tag::Div,
                false,
                taffy::NodeId::from(0u64),
                1,
                true,
            );
            static_in_td.parent = &mut td as *mut Node;
            static_in_td.applied.frame = Some(Frame { x: 10.0, y: 12.0, w: 40.0, h: 20.0 });

            let tm = offset_metrics(&static_in_td as *const Node);
            assert_eq!(tm.offset_parent, &td as *const Node);
            assert!((tm.offset_left - 8.0).abs() < 1e-3);
            assert!((tm.offset_top - 10.0).abs() < 1e-3);

            // Changing child to position: relative skips static <td> up to root
            static_in_td.computed.position = crate::sticky::POSITION_RELATIVE;
            let tm_rel = offset_metrics(&static_in_td as *const Node);
            assert_eq!(tm_rel.offset_parent, &td_root as *const Node);
            assert!((tm_rel.offset_left - 30.0).abs() < 1e-3);
            assert!((tm_rel.offset_top - 42.0).abs() < 1e-3);
        }
    }

    #[test]
    fn offset_metrics_ancestor_display_none_after_prior_layout() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;
            let parent = doc.create_node(Tag::Div);
            let child = doc.create_node(Tag::Div);
            set_px(&mut doc, parent, StyleKey::Width, 100.0);
            set_px(&mut doc, parent, StyleKey::Height, 100.0);
            set_px(&mut doc, child, StyleKey::Width, 40.0);
            set_px(&mut doc, child, StyleKey::Height, 40.0);
            doc.insert_node(root, parent, std::ptr::null_mut());
            doc.insert_node(parent, child, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            // Initially laid out with non-zero size
            assert!((offset_metrics(child).offset_width - 40.0).abs() < 1e-3);

            // Hiding parent does not clear child.applied.frame, yet child must report 0 + null
            doc.set_style(parent, StyleKey::Display, DISPLAY_NONE as f64, UNIT_POINT);
            doc.commit(400.0, 800.0);
            assert_eq!(offset_metrics(child), OffsetMetrics::default());

            // Restoring parent display and marking parent display: contents skips it as offsetParent
            doc.set_style(parent, StyleKey::Display, DISPLAY_CONTENTS as f64, UNIT_POINT);
            (*parent).computed.position = crate::sticky::POSITION_RELATIVE;
            doc.commit(400.0, 800.0);
            assert_eq!(offset_metrics(parent), OffsetMetrics::default());
        }
    }

    #[test]
    fn offset_metrics_ignores_border_is_ring_paint_rings() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            doc.load_stylesheet(
                "body { margin: 0; }
                 .ring-box { position: relative; width: 120px; height: 80px; padding: 10px 14px; box-sizing: border-box; box-shadow: 0 0 0 3px rgb(59, 130, 246); }
                 .inner { width: 40px; height: 20px; }",
            );
            let ring_box = doc.create_node(Tag::Div);
            doc.set_class_list(ring_box, "ring-box");
            let inner = doc.create_node(Tag::Div);
            doc.set_class_list(inner, "inner");

            doc.insert_node(root, ring_box, std::ptr::null_mut());
            doc.insert_node(ring_box, inner, std::ptr::null_mut());
            doc.commit(400.0, 800.0);

            assert!((*ring_box).computed.border_is_ring, "expected box-shadow ring to set border_is_ring");

            let rm = offset_metrics(ring_box);
            assert_eq!(rm.client_left, 0.0);
            assert_eq!(rm.client_top, 0.0);
            assert!((rm.client_width - 120.0).abs() < 1e-3, "client_width={}", rm.client_width);
            assert!((rm.client_height - 80.0).abs() < 1e-3, "client_height={}", rm.client_height);

            // Child offsetLeft/offsetTop must not subtract the paint-only 3px ring
            let im = offset_metrics(inner);
            assert_eq!(im.offset_parent, ring_box as *const Node);
            assert!((im.offset_left - 14.0).abs() < 1e-3, "inner offset_left={}", im.offset_left);
            assert!((im.offset_top - 10.0).abs() < 1e-3, "inner offset_top={}", im.offset_top);
        }
    }

    #[test]
    fn offset_metrics_skips_list_slot_and_sticky_offsets_below_out_of_flow_cb() {
        unsafe {
            let mut doc = make_doc();
            let root = doc.root;

            // 1. position: fixed and top-layer modal inside a bound <List> slot skip the row offset
            let list = doc.create_node(Tag::List);
            set_px(&mut doc, list, StyleKey::Width, 300.0);
            set_px(&mut doc, list, StyleKey::Height, 400.0);
            set_px(&mut doc, list, StyleKey::ListItemCount, 20.0);
            set_px(&mut doc, list, StyleKey::ListItemHeight, 60.0);
            let slot = doc.create_node(Tag::Div);
            set_px(&mut doc, slot, StyleKey::Width, 300.0);
            set_px(&mut doc, slot, StyleKey::Height, 60.0);
            let flow_in_slot = doc.create_node(Tag::Div);
            set_px(&mut doc, flow_in_slot, StyleKey::Width, 50.0);
            set_px(&mut doc, flow_in_slot, StyleKey::Height, 20.0);
            let fixed_in_slot = doc.create_node(Tag::Div);
            doc.load_stylesheet(
                "body { margin: 0; }
                 .fixed-slot { position: fixed; left: 12px; top: 18px; width: 80px; height: 30px; }
                 .scroller { overflow: scroll; width: 300px; height: 200px; }
                 .cb { transform: translateZ(0); margin-left: 20px; margin-top: 30px; width: 200px; height: 400px; }
                 .sticky { position: sticky; top: 0; margin-top: 10px; width: 100px; height: 40px; }
                 .fixed-in-cb { position: fixed; left: 8px; top: 12px; width: 50px; height: 20px; }",
            );
            doc.set_class_list(fixed_in_slot, "fixed-slot");

            doc.insert_node(root, list, std::ptr::null_mut());
            doc.insert_node(list, slot, std::ptr::null_mut());
            doc.insert_node(slot, flow_in_slot, std::ptr::null_mut());
            doc.insert_node(slot, fixed_in_slot, std::ptr::null_mut());
            doc.set_list_slot_row(slot, Some(4)); // row 4 * 60px = 240px offset
            doc.commit(400.0, 800.0);

            // In-flow child inside bound slot includes row offset (240px)
            let flm = offset_metrics(flow_in_slot);
            assert!((flm.offset_top - 240.0).abs() < 1e-3, "flow_in_slot offset_top={}", flm.offset_top);

            // Fixed child inside bound slot skips row offset -> viewport inset (12, 18)
            let fxm = offset_metrics(fixed_in_slot);
            assert!(fxm.offset_parent.is_null());
            assert!((fxm.offset_left - 12.0).abs() < 1e-3, "fixed_in_slot offset_left={}", fxm.offset_left);
            assert!((fxm.offset_top - 18.0).abs() < 1e-3, "fixed_in_slot offset_top={}", fxm.offset_top);

            // 2. transformed CB -> sticky (stuck) -> position: fixed skips sticky's displacement
            unsafe extern "C" fn dummy_view(
                _: *mut std::ffi::c_void,
                _: u32,
            ) -> *mut std::ffi::c_void {
                1usize as *mut std::ffi::c_void
            }
            let mut doc2 = Doc::new(
                HostCallbacks {
                    create_view: Some(dummy_view),
                    ..HostCallbacks::default()
                },
                std::ptr::null_mut(),
            );
            let root2 = doc2.root;
            doc2.load_stylesheet(
                "body { margin: 0; }
                 .scroller { overflow: scroll; width: 300px; height: 200px; }
                 .cb { transform: translateZ(0); margin-left: 20px; margin-top: 30px; width: 200px; height: 400px; }
                 .sticky { position: sticky; top: 0; margin-top: 10px; width: 100px; height: 40px; }
                 .fixed-in-cb { position: fixed; left: 8px; top: 12px; width: 50px; height: 20px; }",
            );
            let scroller = doc2.create_node(Tag::Div);
            doc2.set_class_list(scroller, "scroller");
            let cb = doc2.create_node(Tag::Div);
            doc2.set_class_list(cb, "cb");
            let sticky = doc2.create_node(Tag::Div);
            doc2.set_class_list(sticky, "sticky");
            let fixed_in_cb = doc2.create_node(Tag::Div);
            doc2.set_class_list(fixed_in_cb, "fixed-in-cb");

            doc2.insert_node(root2, scroller, std::ptr::null_mut());
            doc2.insert_node(scroller, cb, std::ptr::null_mut());
            doc2.insert_node(cb, sticky, std::ptr::null_mut());
            doc2.insert_node(sticky, fixed_in_cb, std::ptr::null_mut());
            doc2.commit(400.0, 800.0);

            let before_fixed = offset_metrics(fixed_in_cb);
            doc2.set_scroll_offset(scroller, 0.0, 100.0);
            assert!(sticky_offset_for_node(sticky).1 > 0.0, "expected sticky to be displaced by scroll");
            let after_fixed = offset_metrics(fixed_in_cb);

            assert!(after_fixed.offset_parent.is_null());
            assert_eq!(after_fixed, before_fixed);
            assert!((after_fixed.offset_left - 28.0).abs() < 1e-3, "fixed_in_cb offset_left={}", after_fixed.offset_left);
            assert!((after_fixed.offset_top - 42.0).abs() < 1e-3, "fixed_in_cb offset_top={}", after_fixed.offset_top);
        }
    }
}
