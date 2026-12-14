//! Inspector tree construction and deterministic node ID assignment.

use std::collections::HashMap;

use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::style::Frame;
use bake_core::style_keys::{STYLE_KEY_NAMES_C, UNIT_UNSET};
use bake_core::tags::{VIEW_KIND_LIST, VIEW_KIND_SCROLL};

use crate::dto::{ComputedSummaryDto, InlineStyleDto, TreeNodeDto};
use crate::format::{
    clean_f32, decode_handlers, display_name, flex_dir_name, format_style_value, overflow_name,
    position_name, resolve_dim_px, tag_name, unit_name, view_kind_name,
};

pub(crate) unsafe fn assign_ids(
    node: *mut Node,
    next_id: &mut u32,
    ptr_to_id: &mut HashMap<usize, u32>,
    id_to_ptr: &mut HashMap<u32, *mut Node>,
) {
    if node.is_null() || (*node).removed {
        return;
    }
    if !(*node).is_root {
        let id = *next_id;
        *next_id += 1;
        ptr_to_id.insert(node as usize, id);
        id_to_ptr.insert(id, node);
    }
    for &c in &(*node).children {
        assign_ids(c, next_id, ptr_to_id, id_to_ptr);
    }
}

pub(crate) unsafe fn build_tree_dto(
    doc: &Doc,
    node: *mut Node,
    parent_id: Option<u32>,
    ptr_to_id: &HashMap<usize, u32>,
    world_frames: &HashMap<usize, Frame>,
) -> TreeNodeDto {
    let n = &*node;
    let id = *ptr_to_id.get(&(node as usize)).unwrap_or(&0);
    let vk = n.effective_view_kind();
    let frame = n.applied.frame.unwrap_or_default();
    let world_frame = world_frames.get(&(node as usize)).copied().unwrap_or(frame);
    let ref_w = frame.w.max(doc.viewport_w);

    let inline_styles = n
        .style
        .entries
        .iter()
        .filter(|e| e.unit != UNIT_UNSET)
        .map(|e| {
            let key = STYLE_KEY_NAMES_C
                .get(e.key as usize)
                .and_then(|s| s.to_str().ok())
                .unwrap_or("unknown")
                .to_owned();
            InlineStyleDto {
                key,
                unit: unit_name(e.unit),
                value: if e.value.is_finite() { e.value } else { 0.0 },
                formatted: format_style_value(e.key, e.unit, e.value),
            }
        })
        .collect();

    let computed = ComputedSummaryDto {
        display: display_name(n.computed.display),
        position: position_name(n.computed.position),
        flex_direction: flex_dir_name(n.computed.flex_direction),
        overflow_x: overflow_name(n.computed.overflow_x),
        overflow_y: overflow_name(n.computed.overflow_y),
        bg_argb: n.computed.background_color,
        color_argb: n.computed.inherited.color,
        font_size: clean_f32(n.computed.inherited.font_size),
        font_weight: n.computed.inherited.font_weight,
        line_height: clean_f32(n.computed.inherited.line_height),
        opacity: clean_f32(n.computed.opacity),
        z_index: n.computed.z_index,
        radius: [
            clean_f32(n.computed.border_radius_tl),
            clean_f32(n.computed.border_radius_tr),
            clean_f32(n.computed.border_radius_br),
            clean_f32(n.computed.border_radius_bl),
        ],
        border_widths: [
            clean_f32(n.computed.border_width_top),
            clean_f32(n.computed.border_width_right),
            clean_f32(n.computed.border_width_bottom),
            clean_f32(n.computed.border_width_left),
        ],
        padding: [
            clean_f32(resolve_dim_px(n.computed.padding_top, ref_w)),
            clean_f32(resolve_dim_px(n.computed.padding_right, ref_w)),
            clean_f32(resolve_dim_px(n.computed.padding_bottom, ref_w)),
            clean_f32(resolve_dim_px(n.computed.padding_left, ref_w)),
        ],
        margin: [
            clean_f32(resolve_dim_px(n.computed.margin_top, ref_w)),
            clean_f32(resolve_dim_px(n.computed.margin_right, ref_w)),
            clean_f32(resolve_dim_px(n.computed.margin_bottom, ref_w)),
            clean_f32(resolve_dim_px(n.computed.margin_left, ref_w)),
        ],
        hidden: n.computed.is_hidden(),
    };

    let children = n
        .children
        .iter()
        .filter(|&&c| !c.is_null() && !(*c).removed)
        .map(|&c| build_tree_dto(doc, c, Some(id), ptr_to_id, world_frames))
        .collect();

    TreeNodeDto {
        id,
        parent_id,
        tag: tag_name(n.kind),
        view_kind: view_kind_name(vk),
        classes: n.classes.clone(),
        text: n.text.as_deref().map(ToOwned::to_owned),
        image_src: n.image_src.as_deref().map(ToOwned::to_owned),
        custom_type_id: n.custom_type_id(),
        custom_payload: n
            .custom
            .as_ref()
            .and_then(|c| c.payload.as_deref())
            .map(ToOwned::to_owned),
        floats_count: n
            .custom
            .as_ref()
            .and_then(|c| c.floats.as_deref())
            .map(|f| f.len())
            .unwrap_or(0),
        handlers: decode_handlers(n.applied.handlers.unwrap_or(n.handlers)),
        frame: frame.into(),
        world_frame: world_frame.into(),
        scroll: [clean_f32(n.scroll_x), clean_f32(n.scroll_y)],
        scrollable: vk == VIEW_KIND_SCROLL || vk == VIEW_KIND_LIST,
        computed,
        inline_styles,
        children,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::doc::HostCallbacks;
    use bake_core::style_keys::{StyleKey, UNIT_POINT};
    use bake_core::tags::Tag;

    #[test]
    fn assigns_sequential_ids_skipping_root_and_builds_tree_dto() {
        let mut doc = Doc::new(HostCallbacks::default(), std::ptr::null_mut());
        unsafe {
            let parent = doc.create_node(Tag::Div);
            doc.set_class_list(parent, "box");
            doc.set_style(parent, StyleKey::Width, 120.0, UNIT_POINT);
            doc.insert_node(doc.root, parent, std::ptr::null_mut());

            let child = doc.create_node(Tag::Text);
            doc.set_text(child, "hello");
            doc.insert_node(parent, child, std::ptr::null_mut());

            doc.commit(390.0, 844.0);

            let mut next_id = 1;
            let mut ptr_to_id = HashMap::new();
            let mut id_to_ptr = HashMap::new();
            assign_ids(doc.root, &mut next_id, &mut ptr_to_id, &mut id_to_ptr);

            assert!(!ptr_to_id.contains_key(&(doc.root as usize)));
            assert_eq!(ptr_to_id.get(&(parent as usize)), Some(&1));
            assert_eq!(ptr_to_id.get(&(child as usize)), Some(&2));
            assert_eq!(id_to_ptr.len(), 2);

            let world_frames = HashMap::new();
            let dto = build_tree_dto(&doc, parent, None, &ptr_to_id, &world_frames);
            assert_eq!(dto.id, 1);
            assert_eq!(dto.parent_id, None);
            assert_eq!(dto.tag, "div");
            assert_eq!(dto.classes, vec!["box"]);
            assert_eq!(dto.inline_styles.len(), 1);
            assert_eq!(dto.inline_styles[0].formatted, "120px");
            assert_eq!(dto.children.len(), 1);
            assert_eq!(dto.children[0].id, 2);
            assert_eq!(dto.children[0].parent_id, Some(1));
            assert_eq!(dto.children[0].text.as_deref(), Some("hello"));
        }
    }
}
