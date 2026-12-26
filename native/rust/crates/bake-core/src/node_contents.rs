//! What a removed node gives back in the commit that removes it. JavaScript can hold its handle for long, and Hermes
//! does not know how large the node is.
use crate::a11y::A11yProps;
use crate::node::Node;
use crate::style::{Applied, StyleSpecified};

impl Node {
    /// Frees all that the node owns. What stays is its identity: a removed node cannot come back into the document,
    /// and each of its reads answers as if it was never laid out.
    pub(crate) fn free_contents(&mut self) {
        // Without `..`, so that a new field cannot be forgotten: it has to be put in one of the two groups.
        let Self {
            children,
            style,
            id,
            classes,
            attributes,
            pending_pseudo_css,
            css_computed,
            text,
            balanced_text,
            image_src,
            custom,
            control,
            paragraph,
            a11y,
            applied,

            // Its identity. Hermes' thread may be counting `refs` down at this moment.
            doc: _,
            kind: _,
            is_root: _,
            layout_id: _,
            refs: _,
            release_queue: _,
            attached_to_tree: _,
            removed: _,
            generated: _,
            // Values in the node itself, which own nothing.
            parent: _,
            walk_index: _,
            is_virtual_list: _,
            element_state: _,
            container_size: _,
            computed: _,
            keyboard_y: _,
            keyboard_carries: _,
            direct_transform: _,
            direct_transform_origin: _,
            direct_opacity: _,
            pending_text_width: _,
            image_natural_size: _,
            default_width: _,
            text_item_insets: _,
            unbroken_from: _,
            balanced_from: _,
            shared_line_limit: _,
            tab_index: _,
            relational_key: _,
            scroll_x: _,
            scroll_y: _,
            scroll_limit: _,
            list_slot_binding: _,
            list_content_extent: _,
            handlers: _,
            paint_span: _,
            paint_records: _,
            inline_items: _,
            paint_colors: _,
            paint_ring: _,
            paint_order_dirty: _,
            layout_reordered: _,
            reordered: _,
            children_reordered: _,
            parked: _,
            holds_parked: _,
            stack_key: _,
            applied_transform_origin: _,
            dirty: _,
            view: _,
            view_attached: _,
            host_view_args: _,
        } = self;
        debug_assert!(children.is_empty(), "they are removed first");
        *children = Vec::new();
        *style = StyleSpecified::default();
        *id = None;
        *classes = Vec::new();
        *attributes = Vec::new();
        *pending_pseudo_css = None;
        *css_computed = None;
        *text = None;
        *balanced_text = None;
        *image_src = None;
        *custom = None;
        *control = None;
        *paragraph = None;
        *a11y = A11yProps::default();
        *applied = Applied::default();
    }
}
