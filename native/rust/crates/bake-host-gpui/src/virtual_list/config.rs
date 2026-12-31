use bake_core::style_keys::{
    BAKE_LIST_FLAG_ALIGN_END, BAKE_LIST_FLAG_DYNAMIC_HEIGHT, BAKE_LIST_FLAG_INVERTED,
    BAKE_LIST_FLAG_STICKY_BOTTOM, list_flags_columns, list_flags_is_masonry,
};

#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct GpuiListConfig {
    pub item_count: usize,
    pub item_height: f32,
    pub horizontal: bool,
    pub dynamic_height: bool,
    pub sticky_to_bottom: bool,
    pub align_to_end: bool,
    pub inverted: bool,
    pub masonry: bool,
    pub num_columns: usize,
    pub column_gap: f32,
    pub row_gap: f32,
}

impl From<bake_host::ListConfig> for GpuiListConfig {
    fn from(cfg: bake_host::ListConfig) -> Self {
        let mut out = Self::from_node_fields(
            cfg.item_count as usize,
            cfg.item_height,
            cfg.horizontal != 0,
            cfg.flags,
        );
        out.column_gap = cfg.column_gap.max(0.0);
        out.row_gap = cfg.row_gap.max(0.0);
        out
    }
}

impl GpuiListConfig {
    pub fn from_node_fields(count: usize, item_height: f32, horizontal: bool, flags: u32) -> Self {
        let masonry = list_flags_is_masonry(flags);
        Self {
            item_count: count,
            item_height: item_height.max(1.0),
            horizontal,
            dynamic_height: (flags & BAKE_LIST_FLAG_DYNAMIC_HEIGHT) != 0,
            sticky_to_bottom: (flags & BAKE_LIST_FLAG_STICKY_BOTTOM) != 0,
            align_to_end: (flags & BAKE_LIST_FLAG_ALIGN_END) != 0,
            inverted: (flags & BAKE_LIST_FLAG_INVERTED) != 0,
            masonry,
            num_columns: if masonry { list_flags_columns(flags) } else { 1 },
            column_gap: 0.0,
            row_gap: 0.0,
        }
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::style_keys::{BAKE_LIST_COLUMNS_SHIFT, BAKE_LIST_FLAG_MASONRY};

    #[test]
    fn column_bits_only_apply_to_masonry() {
        let columns = 2 << BAKE_LIST_COLUMNS_SHIFT;
        let config = |flags| GpuiListConfig::from_node_fields(10, 40.0, false, flags);
        assert_eq!(config(columns).num_columns, 1);
        assert_eq!(config(columns | BAKE_LIST_FLAG_MASONRY).num_columns, 3);
    }
}
