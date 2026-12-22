//! Does a baked first screen show anything? The build asks this for every `.baked` file
//! (`bake-css-lint --first-screen`), so an app cannot start on an empty screen unnoticed.
//!
//! Build tool only: the `first-screen` feature keeps it out of the app's library.
//!
//! What a device shows later does not count ([`Later`]): the answer names it, so the build can say
//! what is missing.
mod ink;

pub use self::ink::{FirstScreen, Later};
use self::ink::{bounds, intersect, Page};
use super::*;
use crate::baked::{load_baked, BakedError};
use crate::custom_view::{
    custom_view_type_id, CUSTOM_TYPE_CANVAS, CUSTOM_TYPE_CHART, CUSTOM_TYPE_FIRST_USER, CUSTOM_TYPE_SWIFTUI,
};
use crate::paint_order::{lifted_parent_offset, paint_children};
use crate::style::AppliedVisual;
use crate::tags::{VIEW_KIND_HEADER, VIEW_KIND_TABBAR, VIEW_KIND_VIDEO};
use bake_host::MockHostConfig;
use bake_svg::{Size, SvgElement, SvgRgba};

/// What the screen in `baked` shows at `w` x `h` (px) in one color scheme.
pub fn judge_first_screen(baked: &[u8], (w, h): (f32, f32), dark: bool) -> Result<FirstScreen, BakedError> {
    let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
    load_baked(&mut doc, baked, None)?;
    // SAFETY: this function owns the document, and no other thread sees it.
    unsafe {
        doc.set_environment(dark, 1.0, false, "en");
        doc.commit(w, h);
        Ok(judge(&doc))
    }
}

/// What a view hands to its children.
#[derive(Clone, Copy)]
struct Layer {
    to_screen: Transform2D,
    /// `None`: everything is clipped away.
    clip: Option<Frame>,
    opacity: f32,
    /// The size of the scroll container a sticky child sticks to.
    scrollport: (f32, f32),
}

unsafe fn judge(doc: &DocCore) -> FirstScreen {
    if doc.root.is_null() {
        return FirstScreen::default();
    }
    let screen = Frame { x: 0.0, y: 0.0, w: doc.viewport_w, h: doc.viewport_h };
    let mut page = Page::new(screen, doc.root_bg_argb());
    let top = Layer {
        to_screen: Transform2D::IDENTITY,
        clip: Some(screen),
        opacity: 1.0,
        scrollport: (screen.w, screen.h),
    };
    // A header or tab bar is native chrome over the page: nothing in the page can cover it.
    let mut chrome = false;
    visit(doc, doc.root, std::ptr::null(), top, &mut page, &mut chrome);
    FirstScreen { visible: chrome || page.seen.visible, later: page.seen.later }
}

/// Paints `node` and then its children, back to front. `host`: the node it is painted in, which
/// is not its parent when a positioned node is lifted.
unsafe fn visit(
    doc: &DocCore,
    node: *mut Node,
    host: *const Node,
    parent: Layer,
    page: &mut Page,
    chrome: &mut bool,
) {
    let n = &*node;
    let kind = n.effective_view_kind();
    let hidden = n.computed.inherited.visibility == 1;
    if n.removed
        || n.computed.display == DISPLAY_NONE
        || crate::node::is_list_slot_unbound(node)
        || (n.kind == Tag::Modal && !is_presented(doc, node))
    {
        return;
    }
    if matches!(kind, VIEW_KIND_HEADER | VIEW_KIND_TABBAR) {
        *chrome |= !hidden && parent.opacity > 0.0 && chrome_has_content(kind, payload(n));
        return;
    }

    let visual = build_applied_visual(n);
    let frame = n.applied.frame.unwrap_or_default();
    let to_screen = Transform2D::multiply(parent.to_screen, local_transform(node, host, frame, parent.scrollport));
    let opacity = parent.opacity * n.direct_opacity.unwrap_or(visual.opacity);
    let shown = bounds(frame.w, frame.h, to_screen).and_then(|b| intersect(b, parent.clip?));
    let clips = visual.overflow_clip || kind == VIEW_KIND_LIST;
    if opacity > 0.0 && let Some(shown) = shown {
        paint(n, kind, hidden, &visual, frame, to_screen, shown, opacity, page);
    }

    // A paragraph draws its descendants' text itself.
    if n.paragraph.is_some() {
        return;
    }
    let layer = Layer {
        to_screen,
        clip: if clips { shown.filter(|r| r.w > 0.0 && r.h > 0.0) } else { parent.clip },
        opacity,
        scrollport: if matches!(kind, VIEW_KIND_SCROLL | VIEW_KIND_LIST) { (frame.w, frame.h) } else { parent.scrollport },
    };
    for child in paint_children(node, &doc.overlays) {
        visit(doc, child, node, layer, page, chrome);
    }
}

/// An open `<Modal>`, or an open sheet, which has no overlay level and is not in the overlay stack.
unsafe fn is_presented(doc: &DocCore, node: *const Node) -> bool {
    let n = &*node;
    doc.overlays.is_open(node) || (n.get_attr("open").is_some() && n.get_attr("data-bake-level").is_none())
}

/// From the node's box to the box it is painted in, with everything scrolled to the start.
unsafe fn local_transform(node: *const Node, host: *const Node, frame: Frame, scrollport: (f32, f32)) -> Transform2D {
    let n = &*node;
    let (mut x, mut y) = crate::node::list_slot_offset(node);
    if !host.is_null() && n.parent as *const Node != host {
        let (dx, dy) = lifted_parent_offset(node, host);
        x += dx;
        y += dy;
    }
    if let Some(sticky) = n.applied.sticky {
        let (dx, dy) = sticky.offset_for_scroll(0.0, 0.0, scrollport.0, scrollport.1);
        x += dx;
        y += dy;
    }
    let t = n.direct_transform.unwrap_or(n.computed.transform);
    let (px, py) = n.computed.transform_origin_pct(frame.w, frame.h);
    let (ox, oy) = (frame.w * px * 0.01, frame.h * py * 0.01);
    Transform2D {
        tx: frame.x + x + t.tx + ox - (t.a * ox + t.c * oy),
        ty: frame.y + y + t.ty + oy - (t.b * ox + t.d * oy),
        ..t
    }
}

#[allow(clippy::too_many_arguments)]
unsafe fn paint(
    n: &Node,
    kind: u32,
    hidden: bool,
    visual: &AppliedVisual,
    frame: Frame,
    to_screen: Transform2D,
    shown: Frame,
    opacity: f32,
    page: &mut Page,
) {
    // The platform draws these, and may give them a size of its own on the device.
    if matches!(kind, VIEW_KIND_CONTROL | VIEW_KIND_INPUT | VIEW_KIND_TEXTAREA)
        || (n.is_custom(CUSTOM_TYPE_SWIFTUI) && swift_ui_has_content(payload(n)))
    {
        page.seen.visible |= !hidden;
        return;
    }
    let sized = shown.w > 0.0 && shown.h > 0.0;
    let is_page = page.is_covered_by(shown, to_screen);
    if sized {
        paint_box(n, hidden, visual, opacity, is_page, page);
    }
    // After the box's own background, which would clear it, and also without a size: an image or a
    // native view may get one on the device.
    if !hidden && let Some(later) = shown_later(n, kind) {
        page.found_later(later);
    }
    if hidden || !sized {
        return;
    }

    match kind {
        VIEW_KIND_TEXT => paint_text(n, page),
        VIEW_KIND_SVG => paint_svg(n, frame, to_screen, shown, page),
        VIEW_KIND_CUSTOM if n.is_custom(CUSTOM_TYPE_CHART) => {
            let has_points = n.custom.as_ref().and_then(|c| c.floats.as_deref()).is_some_and(|f| !f.is_empty());
            if has_points {
                page.ink(n.computed.line_color);
            }
        }
        _ => {}
    }
}

/// The background, border, ring and shadow. A box that fills the root is the page: nothing of these
/// is content then, also with rounded corners.
fn paint_box(n: &Node, hidden: bool, visual: &AppliedVisual, opacity: f32, is_page: bool, page: &mut Page) {
    page.fill(visual.bg_argb, opacity, is_page);
    if visual.gradient.is_active() {
        let stops = (visual.gradient.stop_count as usize).min(visual.gradient.colors.len());
        page.gradient(&visual.gradient.colors[..stops], opacity, is_page);
    }
    if hidden || is_page {
        return;
    }
    let s = &n.computed;
    let colors = [s.border_color_top, s.border_color_right, s.border_color_bottom, s.border_color_left];
    for (width, color) in visual.border_widths.into_iter().zip(colors) {
        if width > 0.0 {
            page.ink(color);
        }
    }
    if s.ring_width > 0.0 {
        page.ink(s.ring_color);
    }
    if visual.shadow.is_visible() {
        page.ink(visual.shadow.color_argb);
    }
}

/// What `n` shows only after the first frame.
fn shown_later(n: &Node, kind: u32) -> Option<Later> {
    match kind {
        VIEW_KIND_IMAGE => Some(Later::Image),
        VIEW_KIND_VIDEO => Some(Later::Video),
        VIEW_KIND_SVG if payload(n).contains("<text") => Some(Later::SvgText),
        VIEW_KIND_CUSTOM => match n.custom_type_id() {
            _ if n.kind == Tag::WebView => Some(Later::WebView),
            id if id == custom_view_type_id("WebView") => Some(Later::WebView),
            CUSTOM_TYPE_CANVAS => Some(Later::Canvas),
            CUSTOM_TYPE_FIRST_USER.. => Some(Later::NativeView),
            _ => None,
        },
        _ if n.computed.background_image.as_deref().is_some_and(|v| v.contains("url(")) => Some(Later::Image),
        _ => None,
    }
}

unsafe fn paint_text(n: &Node, page: &mut Page) {
    if let Some(paragraph) = &n.paragraph {
        for run in paragraph.resolved_runs() {
            if !run.text_str().trim().is_empty() && run.font_size > 0.0 {
                page.ink(run.argb);
            }
        }
        return;
    }
    let meta = build_applied_text_meta(n, [0.0; 4]);
    if meta.font_size > 0.0 && n.text.as_deref().is_some_and(|t| !t.trim().is_empty()) {
        page.ink(meta.argb);
    }
}

/// Draws the SVG as the hosts do and looks at the pixels, which leaves out what has no visible
/// fill or stroke.
fn paint_svg(n: &Node, frame: Frame, to_screen: Transform2D, shown: Frame, page: &mut Page) {
    let Some(svg) = SvgElement::parse(payload(n)) else { return };
    let (left, top) = (shown.x.floor(), shown.y.floor());
    let [a, r, g, b] = n.computed.inherited.color.to_be_bytes().map(|v| f64::from(v) / 255.0);
    let raster = bake_svg::rasterize(
        &svg,
        Size::new(frame.w.into(), frame.h.into()),
        ((shown.x + shown.w).ceil() - left) as u32,
        ((shown.y + shown.h).ceil() - top) as u32,
        bake_svg::Transform::new(
            to_screen.a.into(),
            to_screen.b.into(),
            to_screen.c.into(),
            to_screen.d.into(),
            (to_screen.tx - left).into(),
            (to_screen.ty - top).into(),
        ),
        SvgRgba::new(r, g, b, a),
    );
    if let Some(raster) = raster {
        page.pixels(&raster.data);
    }
}

fn payload(n: &Node) -> &str {
    let custom = n.custom.as_ref();
    custom.and_then(|c| c.styled_svg.as_deref().or(c.payload.as_deref())).unwrap_or_default()
}

/// The payloads `packages/core/src/signal/properties.js` writes for `<Header>` and `<TabBar>`.
fn chrome_has_content(kind: u32, payload: &str) -> bool {
    let Ok(bar) = serde_json::from_str::<serde_json::Value>(payload) else { return false };
    let text = |key: &str| bar[key].as_str().is_some_and(|s| !s.trim().is_empty());
    let items = |key: &str| bar[key].as_array().is_some_and(|a| !a.is_empty());
    bar["hidden"] != true
        && if kind == VIEW_KIND_HEADER {
            text("title") || text("subtitle") || items("leftItems") || items("rightItems")
        } else {
            items("items")
        }
}

fn swift_ui_has_content(payload: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(payload)
        .is_ok_and(|v| v["children"].as_array().is_some_and(|c| !c.is_empty()))
}

#[cfg(test)]
mod tests;
