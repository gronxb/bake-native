//! What a node draws, for the `paints` field of the layout dump (`layout_dump.rs`). parity5 keeps
//! the text anti-aliasing allowance under a layer box only when both dumps say the box paints
//! nothing (`tests/e2e/parity5/layer-paint.ts`), so a doubt here is recorded as paint. The names
//! are the web dump's (`allPaintsOf` in `tests/e2e/parity5/web.ts`).
//!
//! Like the web dump it reads the style, not the result: `opacity: 0` and `visibility: hidden`
//! boxes still list what they would draw.

use super::*;
use crate::node::GeneratedKind;
use crate::tags::{VIEW_KIND_LIST, VIEW_KIND_MODAL, VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW};
use bake_css::CssFilterOp;

fn visible(argb: u32) -> bool {
    argb >> 24 != 0
}

/// The kinds the box's own style draws: the fields and predicates the hosts paint it from.
/// `list-style` markers, `mask`, `mix-blend-mode` and the filter functions native rejects
/// (`CssFilterOp::Unsupported`) draw nothing, so they are not paint.
fn style_paints(n: &Node, kinds: &mut Vec<&'static str>) {
    let c = &n.computed;
    let css = n.css_computed.as_deref();
    if visible(c.background_color) {
        kinds.push("background");
    }
    if c.gradient.is_active()
        || css.is_some_and(|s| s.bg.background_image.is_some() || crate::paint_effects::needs_gradient_image(&s.bg))
    {
        kinds.push("image");
    }
    // A `box-shadow` ring without a border goes to the hosts in the border fields.
    let border = [
        (c.border_width_top, c.border_color_top),
        (c.border_width_right, c.border_color_right),
        (c.border_width_bottom, c.border_color_bottom),
        (c.border_width_left, c.border_color_left),
    ];
    if !c.border_is_ring && border.iter().any(|&(w, color)| w > 0.0 && visible(color)) {
        kinds.push("border");
    }
    if c.border_is_ring
        || c.shadow.is_visible()
        || css.is_some_and(|s| s.fx.box_shadow.iter().any(|shadow| shadow.color.a > 0.0))
    {
        kinds.push("box-shadow");
    }
    if c.filter_blur > 0.0 || css.is_some_and(|s| s.fx.filter.iter().any(CssFilterOp::is_supported)) {
        kinds.push("filter");
    }
    if c.backdrop_blur > 0.0 || css.is_some_and(|s| s.fx.backdrop_filter.iter().any(CssFilterOp::is_supported)) {
        kinds.push("backdrop-filter");
    }
}

/// Text drawn in this box: its own, or that of its text runs (which the dump lists as nodes only
/// beside element children).
unsafe fn has_own_text(n: &Node) -> bool {
    let inked = |t: Option<&str>| t.is_some_and(|t| !t.trim().is_empty());
    inked(n.text.as_deref())
        || n.children.iter().any(|&c| !c.is_null() && !(*c).removed && is_text_run(&*c) && inked((*c).text.as_deref()))
}

/// The focus ring (`outline: auto 1px`) in CSS px: at 1x Chromium draws 1 white and 2 blue px, 2 of them outside the
/// box. Read from the `edge` lines of `paint_effects/focus_ring_chromium.txt`, printed by
/// `tests/e2e/parity5/focus-ring-probe.ts` with Chromium 159.0.8154.6 for a 32 px box. At 1x to 3x no line has the ring
/// more than 3 CSS px outside the box moved by its offset, so this width never takes too little.
const RING_WIDTH: f64 = 3.0;

impl DocCore {
    /// The width and the offset (CSS px) of the outline the hosts draw around `n`: the author's, else the
    /// `:focus-visible` ring.
    pub(super) unsafe fn dump_outline(&self, n: &Node) -> Option<(f64, f64)> {
        // `computed.outline_width` is CSS's initial `medium` on every styled node, whatever the outline style.
        let css = n.css_computed.as_deref();
        let offset = css.map_or(0.0, |s| s.fx.outline_offset);
        let author = css.filter(|s| s.used_outline_width() > 0.0 && s.fx.outline_color.is_none_or(|color| color.a > 0.0));
        if let Some(s) = author {
            return Some((s.used_outline_width(), offset));
        }
        let ring = self.input.focus_visible && std::ptr::eq(self.input.focused, n);
        ring.then_some((RING_WIDTH, offset))
    }

    /// What `n` draws; empty only when it paints nothing.
    pub(super) unsafe fn dump_paints(&self, n: &Node) -> Vec<&'static str> {
        let ptr: *const Node = n;
        let mut kinds = Vec::new();
        // Every other view kind is drawn by the host: an image, a field, a control, a custom view.
        if !matches!(
            n.effective_view_kind(),
            VIEW_KIND_VIEW | VIEW_KIND_TEXT | VIEW_KIND_SCROLL | VIEW_KIND_LIST | VIEW_KIND_MODAL
        ) {
            kinds.push("content");
        }
        style_paints(n, &mut kinds);
        if self.dump_outline(n).is_some() {
            kinds.push("outline");
        }
        if has_own_text(n) {
            let shadow = !crate::text_extras::inherited_text_shadow(n).is_empty();
            kinds.push(if shadow { "text-shadow" } else { "text" });
        }
        // Generated boxes are not dump nodes: their element answers for them.
        let generated = |c: &Node| matches!(c.generated, Some(GeneratedKind::Before | GeneratedKind::After));
        if n.children.iter().any(|&c| !c.is_null() && !(*c).removed && generated(&*c)) {
            kinds.push("pseudo-element");
        }
        // An explicit layer (`data-bake-level`) paints its own background only. The host puts a
        // scrim behind any other modal, and presents a sheet with the OS's.
        let explicit = self.overlays.entries.iter().any(|e| e.explicit && std::ptr::eq(e.node, ptr));
        if !explicit && (n.kind == Tag::Modal || self.overlays.is_modal(ptr)) {
            kinds.push("backdrop");
        }
        kinds
    }
}
