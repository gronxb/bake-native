//! Sticky and fixed positioning constraint computation (zero-relayout scroll offsets).

use crate::style::{Dim, Frame, StyleComputed};

/// Position mode codes matching `StyleKey::Position` and `packages/core/src/signal/style-keys.js`.
/// `POSITION_RELATIVE..=POSITION_STICKY` keep codes 0..=3 for 100% JS/baked compatibility;
/// `POSITION_STATIC = 4` distinguishes CSS `position: static` from `position: relative`.
pub const POSITION_RELATIVE: u8 = 0;
pub const POSITION_ABSOLUTE: u8 = 1;
pub const POSITION_FIXED: u8 = 2;
pub const POSITION_STICKY: u8 = 3;
pub const POSITION_STATIC: u8 = 4;

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct StickyConstraint {
    /// Bitmask of active sticky edges: 1=top, 2=right, 4=bottom, 8=left, 16=fixed.
    pub edge_mask: u32,
    pub inset_top: f32,
    pub inset_right: f32,
    pub inset_bottom: f32,
    pub inset_left: f32,
    /// Normal-flow box in scroll-container coordinates.
    pub flow_x: f32,
    pub flow_y: f32,
    pub flow_w: f32,
    pub flow_h: f32,
    /// Containing block limit box in scroll-container coordinates.
    pub limit_x: f32,
    pub limit_y: f32,
    pub limit_w: f32,
    pub limit_h: f32,
}

impl StickyConstraint {
    pub fn from_computed(
        style: &StyleComputed,
        flow: Frame,
        limit: Frame,
        viewport: (f32, f32),
        [top, right, bottom, left]: [f32; 4],
    ) -> Option<Self> {
        if style.position == POSITION_FIXED {
            return Some(Self {
                edge_mask: 16,
                inset_top: dim_px(style.top, limit.h),
                inset_right: dim_px(style.right, limit.w),
                inset_bottom: dim_px(style.bottom, limit.h),
                inset_left: dim_px(style.left, limit.w),
                flow_x: flow.x,
                flow_y: flow.y,
                flow_w: flow.w,
                flow_h: flow.h,
                limit_x: limit.x,
                limit_y: limit.y,
                limit_w: limit.w,
                limit_h: limit.h,
            });
        }
        if style.position != POSITION_STICKY {
            return None;
        }
        let mut mask = 0u32;
        if !matches!(style.top, Dim::Auto) {
            mask |= 1;
        }
        if !matches!(style.right, Dim::Auto) {
            mask |= 2;
        }
        if !matches!(style.bottom, Dim::Auto) {
            mask |= 4;
        }
        if !matches!(style.left, Dim::Auto) {
            mask |= 8;
        }
        if mask == 0 {
            return None;
        }
        // Insets are relative to the scrollport's content box. The containing block
        // limits travel independently and can be much taller than the viewport.
        let w = (viewport.0 - left - right).max(0.0);
        let h = (viewport.1 - top - bottom).max(0.0);
        Some(Self {
            edge_mask: mask,
            inset_top: top + dim_px(style.top, h),
            inset_right: right + dim_px(style.right, w),
            inset_bottom: bottom + dim_px(style.bottom, h),
            inset_left: left + dim_px(style.left, w),
            flow_x: flow.x,
            flow_y: flow.y,
            flow_w: flow.w,
            flow_h: flow.h,
            limit_x: limit.x,
            limit_y: limit.y,
            limit_w: limit.w,
            limit_h: limit.h,
        })
    }

    /// Compute the scroll-driven visual translation `(dx, dy)` for a scrollport offset `(scroll_x, scroll_y)`
    /// and viewport size `(vp_w, vp_h)`.
    pub fn offset_for_scroll(&self, scroll_x: f32, scroll_y: f32, vp_w: f32, vp_h: f32) -> (f32, f32) {
        if (self.edge_mask & 16) != 0 {
            // Fixed element tracks scrollport origin 1:1
            return (scroll_x, scroll_y);
        }
        let mut dx = 0.0f32;
        let mut dy = 0.0f32;

        if (self.edge_mask & 1) != 0 {
            // Sticky top
            let desired_y = scroll_y + self.inset_top;
            let max_y = (self.limit_y + self.limit_h - self.flow_h).max(self.flow_y);
            let clamped = desired_y.clamp(self.flow_y, max_y);
            dy = clamped - self.flow_y;
        } else if (self.edge_mask & 4) != 0 {
            // Sticky bottom
            let desired_y = scroll_y + vp_h - self.inset_bottom - self.flow_h;
            let min_y = self.limit_y.min(self.flow_y);
            let clamped = desired_y.clamp(min_y, self.flow_y);
            dy = clamped - self.flow_y;
        }

        if (self.edge_mask & 8) != 0 {
            // Sticky left
            let desired_x = scroll_x + self.inset_left;
            let max_x = (self.limit_x + self.limit_w - self.flow_w).max(self.flow_x);
            let clamped = desired_x.clamp(self.flow_x, max_x);
            dx = clamped - self.flow_x;
        } else if (self.edge_mask & 2) != 0 {
            // Sticky right
            let desired_x = scroll_x + vp_w - self.inset_right - self.flow_w;
            let min_x = self.limit_x.min(self.flow_x);
            let clamped = desired_x.clamp(min_x, self.flow_x);
            dx = clamped - self.flow_x;
        }

        (dx, dy)
    }
}

pub(crate) fn dim_px(d: Dim, basis: f32) -> f32 {
    match d {
        Dim::Point(v) => v,
        Dim::Percent(p) => basis * (p / 100.0),
        Dim::Calc(px, pct) => px + basis * (pct / 100.0),
        Dim::Math(id) => id.eval(f64::from(basis)) as f32,
        Dim::Auto => 0.0,
    }
}
