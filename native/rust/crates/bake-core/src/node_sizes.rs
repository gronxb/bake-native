//! Probe, not for main: what a node's own bytes are. `--nocapture` prints them.
use crate::a11y::A11yProps;
use crate::node::Node;
use crate::style::{Applied, AppliedVisual, StyleComputed};
use std::mem::{offset_of, size_of};

fn size<O, F>(_: fn(&O) -> &F) -> usize {
    size_of::<F>()
}

macro_rules! sizes {
    ($what:ident: $($field:ident)*) => {{
        let mut all = vec![$((size::<$what, _>(|n| &n.$field), stringify!($field), offset_of!($what, $field))),*];
        let sum: usize = all.iter().map(|f| f.0).sum();
        println!("SIZE {} {} bytes, {} fields, {} of padding", stringify!($what), size_of::<$what>(), all.len(), size_of::<$what>() - sum);
        all.sort_unstable_by(|a, b| b.cmp(a));
        for (bytes, field, _) in all.iter().filter(|f| f.0 >= 8) {
            println!("SIZE   {}.{field} {bytes}", stringify!($what));
        }
    }};
}

#[test]
fn what_a_node_is_made_of() {
    sizes!(Node: doc kind is_root parent children walk_index style id classes attributes is_virtual_list element_state generated pending_pseudo_css css_computed container_size computed keyboard_y keyboard_carries direct_transform direct_transform_origin direct_opacity text pending_text_width balanced_text image_src image_natural_size custom control default_width paragraph text_item_insets unbroken_from balanced_from shared_line_limit a11y tab_index relational_key scroll_x scroll_y scroll_limit list_slot_binding list_content_extent handlers layout_id applied paint_span paint_records inline_items paint_colors paint_ring paint_order_dirty layout_reordered reordered children_reordered parked holds_parked stack_key applied_transform_origin dirty refs release_queue attached_to_tree view view_attached host_view_args removed);
    sizes!(Applied: view_kind frame snapped_frame visual transform text_meta snapped_insets unbroken text_applied image_spec custom_floats_applied custom_payload_applied chart_color payload_arg list_config handlers sticky has_lift_candidate place lifted a11y background_image);
    sizes!(AppliedVisual: bg_argb radius_tl radius_tr radius_br radius_bl border_curve border_width border_argb opacity shadow overflow_clip z_index gradient border_style filter_blur background_clip border_widths);
    sizes!(StyleComputed: display box_sizing width height min_width max_width min_height max_height aspect_ratio flex flex_grow flex_shrink flex_basis flex_direction flex_wrap align_items align_self align_content justify_content justify_items justify_self gap row_gap column_gap order padding_top padding_right padding_bottom padding_left margin_top margin_right margin_bottom margin_left position top right bottom left z_index overflow_x overflow_y grid_columns grid_rows grid_col_start grid_col_end grid_row_start grid_row_end grid_auto_flow background_color gradient background_clip opacity border_radius_tl border_radius_tr border_radius_br border_radius_bl border_curve border_width_top border_width_right border_width_bottom border_width_left border_color_top border_color_right border_color_bottom border_color_left border_style border_is_ring ring_width ring_color clip_path_empty outline_width outline_color outline_offset shadow filter_blur backdrop_blur appearance_auto field_sizing_content object_fit object_pos_x_pct object_pos_x_px object_pos_y_pct object_pos_y_px touch_action transform has_transform transform_origin_x transform_origin_y transform_origin_px_x transform_origin_px_y inherited text_decoration text_overflow number_of_lines line_color list_item_count list_item_height list_horizontal list_flags);
    println!("SIZE A11yProps {}", size_of::<A11yProps>());
}
