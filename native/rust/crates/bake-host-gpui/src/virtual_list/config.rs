use bake_core::style_keys::{
    BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED, BAKE_LIST_FLAG_STICKY_BOTTOM,
};

use super::ListEdges;

/// What the core says about a list, as the desktop reads it.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct GpuiListConfig {
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
    pub edges: ListEdges,
}

impl From<bake_host::ListConfig> for GpuiListConfig {
    fn from(cfg: bake_host::ListConfig) -> Self {
        let fields = Self::from_node_fields(cfg.item_count as usize, cfg.item_height, cfg.horizontal != 0, cfg.flags);
        Self { edges: ListEdges { padding: cfg.padding, border: cfg.border }, ..fields }
    }
}

impl GpuiListConfig {
    pub fn from_node_fields(count: usize, item_height: f32, horizontal: bool, flags: u32) -> Self {
        Self {
            item_count: count,
            item_height: item_height.max(1.0),
            horizontal,
            dynamic_height: (flags & BAKE_LIST_FLAG_DYNAMIC_HEIGHT) != 0,
            sticky_to_bottom: (flags & BAKE_LIST_FLAG_STICKY_BOTTOM) != 0,
            align_to_end: (flags & BAKE_LIST_FLAG_ALIGN_END) != 0,
            inverted: (flags & BAKE_LIST_FLAG_INVERTED) != 0,
            edges: ListEdges::default(),
        }
    }

    /// The side of the scrollport along which a list with a box of `w` by `h` scrolls.
    pub(crate) fn viewport_len(&self, w: f32, h: f32) -> f32 {
        let (w, h) = self.edges.scrollport(w, h);
        if self.horizontal { w } else { h }
    }
}
