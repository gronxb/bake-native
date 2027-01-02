//! Leaf node measurement (native chrome, form controls, replaced media, text) and baseline output.

use taffy::prelude::{AvailableSpace, LengthPercentage, LengthPercentageAuto, Size, Style};
use std::cell::RefCell;
use std::rc::Rc;
use taffy::LayoutOutput;

use super::{device_grid::DeviceGrid, flex_text_offset};
use crate::doc::{DocHooks, FontCache, StyledFontMetricsFn};
use crate::node::Node;
use crate::tags::{Tag, VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW};

/// Width constraint passed to the text measure callback so `MinContent` measures
/// the widest unbreakable word rather than clamping to 0px on native hosts.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum MeasureWidth {
    Definite(f32),
    MinContent,
    MaxContent,
}

/// Snapshot of document state read during layout, copied in before layout runs so Taffy
/// callbacks never dereference `Node::doc` while `&mut Doc` is active.
#[derive(Clone)]
pub(crate) struct LayoutEnv {
    pub hooks: DocHooks,
    pub styled_font_metrics: Option<StyledFontMetricsFn>,
    pub dpr: f32,
    pub external_header: bool,
    pub external_tabbar: bool,
    /// The size that the host draws a switch in.
    pub switch_size: Option<(f32, f32)>,
    /// The document's own, shared because layout asks for fonts while the measurer is borrowed.
    pub fonts: Rc<RefCell<FontCache>>,
}

impl Default for LayoutEnv {
    fn default() -> Self {
        Self {
            hooks: DocHooks::default(),
            styled_font_metrics: None,
            dpr: 1.0,
            external_header: false,
            external_tabbar: false,
            switch_size: None,
            fonts: Rc::default(),
        }
    }
}

/// The height of a header the core lays out (`packages/core/src/header-heights.json`, which the web
/// header reads).
pub const HEADER_HEIGHT: f32 = 44.0;
/// The same with a large title.
pub const LARGE_HEADER_HEIGHT: f32 = 56.0;

fn native_header_height(payload: &str, external_header: bool) -> f32 {
    let hidden = payload.contains("\"hidden\":true");
    let transparent = payload.contains("\"transparent\":true");
    let large = payload.contains("\"largeTitle\":true");
    if hidden || transparent || external_header {
        0.0
    } else if large {
        LARGE_HEADER_HEIGHT
    } else {
        HEADER_HEIGHT
    }
}

fn native_tab_bar_height(payload: &str, external_tabbar: bool) -> f32 {
    let hidden = payload.contains("\"hidden\":true");
    if hidden || external_tabbar {
        0.0
    } else {
        50.0
    }
}

/// The content box of a picture, in device pixels. The side that follows from the other is cut.
#[allow(clippy::too_many_arguments)]
fn resolve_replaced_media_size(
    iw: f32,
    ih: f32,
    known_dims: Size<Option<f32>>,
    avail_space: Size<AvailableSpace>,
    style_aspect_ratio: Option<f32>,
    style_max_width: LengthPercentageAuto,
    is_replaced_media: bool,
    grid: DeviceGrid,
) -> Size<f32> {
    let ratio = style_aspect_ratio.filter(|r| *r > 0.0);
    let (w, h) = match (known_dims.width, known_dims.height) {
        (Some(kw), Some(kh)) => (kw, kh),
        (Some(kw), None) => {
            if let Some(r) = ratio {
                (kw, grid.cut_device(kw / r))
            } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                (kw, grid.cut_device(kw * (ih / iw)))
            } else {
                (kw, ih)
            }
        }
        (None, Some(kh)) => {
            if let Some(r) = ratio {
                (grid.cut_device(kh * r), kh)
            } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                (grid.cut_device(kh * (iw / ih)), kh)
            } else {
                (iw, kh)
            }
        }
        (None, None) => {
            // Blink takes the height from the width, and then the width from that height.
            let natural = || {
                if iw > 0.0 && ih > 0.0 && (is_replaced_media || ratio.is_some()) {
                    let r = ratio.unwrap_or(iw / ih);
                    let h = grid.cut_device(iw / r);
                    (grid.cut_device(h * r), h)
                } else {
                    (iw, ih)
                }
            };
            let max_w = match (style_max_width.into_raw().tag(), avail_space.width) {
                (taffy::CompactLength::LENGTH_TAG, _) => Some(style_max_width.into_raw().value()),
                (taffy::CompactLength::PERCENT_TAG, AvailableSpace::Definite(aw)) => {
                    Some(grid.cut_device(aw * style_max_width.into_raw().value()))
                }
                _ => None,
            };
            if let Some(mw) = max_w {
                if mw > 0.0 && iw > mw && iw > 0.0 && ih > 0.0 {
                    if is_replaced_media || ratio.is_some() {
                        let r = ratio.unwrap_or(iw / ih);
                        (mw, grid.cut_device(mw / r))
                    } else {
                        (mw, ih)
                    }
                } else {
                    natural()
                }
            } else {
                natural()
            }
        }
    };
    Size { width: w, height: h }
}

fn measure_width_mode(avail: AvailableSpace, grid: DeviceGrid) -> MeasureWidth {
    match avail {
        AvailableSpace::Definite(v) => MeasureWidth::Definite(grid.css(v.max(0.0))),
        AvailableSpace::MinContent => MeasureWidth::MinContent,
        AvailableSpace::MaxContent => MeasureWidth::MaxContent,
    }
}

/// Measures a leaf node's content box for Taffy's `compute_leaf_layout`: device pixels in and out, and
/// CSS pixels for `measure`, converted once each way.
pub(super) fn measure_leaf_node<F>(
    node_ctx: Option<&mut *mut Node>,
    style: &Style,
    known_dims: Size<Option<f32>>,
    avail_space: Size<AvailableSpace>,
    env: &LayoutEnv,
    grid: DeviceGrid,
    measure: &mut F,
) -> Size<f32>
where
    F: FnMut(*mut Node, MeasureWidth) -> (f32, f32),
{
    let Some(node_ptr_ref) = node_ctx else {
        return Size::ZERO;
    };
    let node_ptr = *node_ptr_ref;
    if node_ptr.is_null() {
        return Size::ZERO;
    }
    // SAFETY: node_ptr is alive for the duration of compute() on the main thread.
    let node = unsafe { &*node_ptr };

    if let (Some(kw), Some(kh)) = (known_dims.width, known_dims.height) {
        return Size { width: kw, height: kh };
    }

    if node.is_custom(crate::custom_view::CUSTOM_TYPE_HEADER) {
        let payload = node.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
        let h = native_header_height(payload, env.external_header);
        let avail_w = match avail_space.width {
            AvailableSpace::Definite(v) => v,
            _ => 0.0,
        };
        return Size {
            width: known_dims.width.unwrap_or(avail_w),
            height: known_dims.height.unwrap_or(grid.measured(h)),
        };
    }

    if node.is_custom(crate::custom_view::CUSTOM_TYPE_TABBAR) {
        let payload = node.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
        let h = native_tab_bar_height(payload, env.external_tabbar);
        let avail_w = match avail_space.width {
            AvailableSpace::Definite(v) => v,
            _ => 0.0,
        };
        return Size {
            width: known_dims.width.unwrap_or(avail_w),
            height: known_dims.height.unwrap_or(grid.measured(h)),
        };
    }

    use crate::controls::ControlKind;
    if let Some(ctrl) = node.control.as_ref() {
        let textarea = ctrl.kind == ControlKind::TextArea;
        if (ctrl.kind == ControlKind::TextInput || (textarea && !node.computed.field_sizing_content))
            && ctrl.measured_size.is_none()
        {
            if node.computed.field_sizing_content {
                let (w, h) = measure(node_ptr, MeasureWidth::MaxContent);
                return Size {
                    width: known_dims.width.unwrap_or(grid.measured(w)),
                    height: known_dims.height.unwrap_or(grid.measured(h)),
                };
            }
            if textarea {
                let lh = if node.computed.inherited.line_height > 0.0 {
                    node.computed.inherited.line_height
                } else {
                    measure(node_ptr, MeasureWidth::MaxContent).1
                };
                let rows = crate::controls::textarea_rows(node.get_attr("rows"));
                return Size {
                    width: known_dims.width.unwrap_or(grid.cut(220.0)),
                    height: known_dims.height.unwrap_or(grid.measured(lh * rows as f32)),
                };
            }
            let need_h = known_dims.height.is_none() && node.computed.inherited.line_height <= 0.0;
            let (measured_w, measured_h) = if known_dims.width.is_none() || need_h {
                let width_mode = match known_dims.width {
                    Some(w) => MeasureWidth::Definite(grid.css(w)),
                    None => MeasureWidth::MaxContent,
                };
                measure(node_ptr, width_mode)
            } else {
                (0.0, 0.0)
            };
            let lh = if node.computed.inherited.line_height > 0.0 {
                node.computed.inherited.line_height
            } else {
                measured_h
            };
            // `measure` already estimates the width when the host measures no text, so 0 is a
            // real answer here (a `letter-spacing` that cancels the width of '0').
            return Size {
                width: known_dims.width.unwrap_or(grid.measured(measured_w)),
                height: known_dims.height.unwrap_or(grid.measured(lh)),
            };
        }
        if ctrl.kind == ControlKind::TextArea && node.computed.field_sizing_content {
            let width_mode = measure_width_mode(avail_space.width, grid);
            let (w, h) = measure(node_ptr, width_mode);
            return Size {
                width: known_dims.width.unwrap_or(grid.measured(w)),
                height: known_dims.height.unwrap_or(grid.measured(h)),
            };
        }
        if let Some((iw, ih)) = ctrl.intrinsic_size(node.computed.inherited.font_size, env.switch_size) {
            // The host measured this control, or the switch that it draws.
            let by_host = ctrl.measured_size.is_some() || (ctrl.kind == ControlKind::Toggle && env.switch_size.is_some());
            return Size {
                width: known_dims.width.unwrap_or(grid.natural(iw, by_host)),
                height: known_dims.height.unwrap_or(grid.natural(ih, by_host)),
            };
        }
    }

    if let Some((iw, ih)) = node
        .image_natural_size
        .or_else(|| node.custom.as_ref().and_then(|c| c.intrinsic_size))
    {
        let is_replaced_media = node.image_natural_size.is_some()
            || matches!(node.kind, Tag::Image | Tag::Svg)
            || node.is_custom(crate::custom_view::CUSTOM_TYPE_VIDEO);
        let size = |v| match node.image_natural_size {
            Some(_) => grid.picture(v),
            None => grid.natural(v, !is_replaced_media),
        };
        return resolve_replaced_media_size(
            size(iw),
            size(ih),
            known_dims,
            avail_space,
            style.aspect_ratio,
            style.max_size.width,
            is_replaced_media,
            grid,
        );
    }

    if node.is_custom(crate::custom_view::CUSTOM_TYPE_VIDEO) {
        return Size {
            width: known_dims.width.unwrap_or(grid.cut(300.0)),
            height: known_dims.height.unwrap_or(grid.cut(150.0)),
        };
    }

    // Leaf container elements with direct own text (e.g. `Tag::View` populated via `doc.set_text`)
    // must measure that text so shrink-to-fit inline-block/inline-flex boxes do not collapse to 0px.
    let has_own_text = matches!(node.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
        && node.children.is_empty()
        && node.text.as_deref().is_some_and(|s| !s.is_empty());
    if node.effective_view_kind() != VIEW_KIND_TEXT && !has_own_text {
        return Size::ZERO;
    }

    // Available width already excludes horizontal padding and borders.
    let width_mode = measure_width_mode(avail_space.width, grid);
    let (mw, mh) = measure(node_ptr, width_mode);
    let width = match avail_space.width {
        // A text that fills its line has the width it got, also where that is no whole unit.
        AvailableSpace::Definite(v) if mw == grid.css(v) => v,
        _ => grid.measured(mw),
    };
    Size {
        width,
        height: known_dims.height.unwrap_or(grid.measured(mh)),
    }
}

/// Whether a grid without children shows nothing of its own, so that only its tracks say how large it is.
pub(super) fn is_empty_grid(node: Option<&*mut Node>) -> bool {
    // SAFETY: the node is alive for the duration of compute() on the main thread. The boxes of the page have none.
    let Some(node) = node.and_then(|&node| unsafe { node.as_ref() }) else { return true };
    matches!(node.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
        && node.control.is_none()
        && node.custom.is_none()
        && node.image_natural_size.is_none()
        && node.text.as_deref().is_none_or(str::is_empty)
}

/// Populates intrinsic first/last baselines on a laid-out leaf box.
pub(super) fn apply_leaf_baselines(
    text_ptr: *mut Node,
    parent_w: Option<f32>,
    style: &Style,
    env: &LayoutEnv,
    grid: DeviceGrid,
    out: &mut LayoutOutput,
) {
    if text_ptr.is_null() {
        return;
    }
    // SAFETY: the node is alive for the duration of compute() on the main thread.
    let node_ref = unsafe { &*text_ptr };
    if node_ref.effective_view_kind() != VIEW_KIND_TEXT || node_ref.control.is_some() {
        return;
    }
    let lp = |v: LengthPercentage| {
        let raw = v.into_raw();
        match raw.tag() {
            taffy::CompactLength::LENGTH_TAG => raw.value(),
            taffy::CompactLength::PERCENT_TAG => parent_w.map_or(0.0, |w| grid.cut_device(w * raw.value())),
            _ => 0.0,
        }
    };
    let top = lp(style.padding.top) + lp(style.border.top);
    if let Some(p) = &node_ref.paragraph {
        out.baselines.first = p.layout.first_baseline().map(|y| top + grid.measured(y as f32));
        out.baselines.last = p.layout.last_baseline().map(|y| top + grid.measured(y as f32));
        return;
    }
    if let Some((metrics, line_h)) =
        unsafe { env.hooks.query_line_font(env.styled_font_metrics, text_ptr, &env.fonts, env.dpr) }
    {
        let b = metrics.baseline_in(line_h, env.dpr);
        let bottom = lp(style.padding.bottom) + lp(style.border.bottom);
        let content_h = grid.css(out.size.height - top - bottom);
        let lines = (content_h / line_h).round().max(1.0);
        let offset = if crate::doc::is_flex_text(node_ref) {
            flex_text_offset(&node_ref.computed, 0.0, content_h - lines * line_h).1
        } else {
            0.0
        };
        out.baselines.first = Some(top + grid.measured(offset + b));
        out.baselines.last = Some(top + grid.measured(offset + b + (lines - 1.0) * line_h));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_chrome_heights_respect_flags_and_external_hosts() {
        assert_eq!(native_header_height("", false), 44.0);
        assert_eq!(native_header_height(r#"{"largeTitle":true}"#, false), 56.0);
        assert_eq!(native_header_height(r#"{"hidden":true}"#, false), 0.0);
        assert_eq!(native_header_height(r#"{"transparent":true}"#, false), 0.0);
        assert_eq!(native_header_height("", true), 0.0);

        assert_eq!(native_tab_bar_height("", false), 50.0);
        assert_eq!(native_tab_bar_height(r#"{"hidden":true}"#, false), 0.0);
        assert_eq!(native_tab_bar_height("", true), 0.0);
    }

    #[test]
    fn header_heights_are_the_ones_the_web_header_reads() {
        const SHARED: &str = include_str!("../../../../../../packages/core/src/header-heights.json");
        let shared: serde_json::Value = serde_json::from_str(SHARED).unwrap();
        let core = serde_json::json!({ "standard": HEADER_HEIGHT as u32, "large": LARGE_HEADER_HEIGHT as u32 });
        assert_eq!(shared, core);
        assert_eq!((HEADER_HEIGHT.fract(), LARGE_HEADER_HEIGHT.fract()), (0.0, 0.0));
    }

    #[test]
    fn resolve_replaced_media_size_preserves_aspect_ratio_and_max_width() {
        let avail = Size {
            width: AvailableSpace::Definite(200.0),
            height: AvailableSpace::MaxContent,
        };
        // Known width scales height by intrinsic ratio for replaced media
        let s1 = resolve_replaced_media_size(
            400.0,
            200.0,
            Size { width: Some(100.0), height: None },
            avail,
            None,
            LengthPercentageAuto::auto(),
            true,
            DeviceGrid::ONE,
        );
        assert_eq!(s1, Size { width: 100.0, height: 50.0 });

        // Explicit aspect-ratio wins over intrinsic ratio
        let s2 = resolve_replaced_media_size(
            400.0,
            200.0,
            Size { width: None, height: Some(80.0) },
            avail,
            Some(1.5),
            LengthPercentageAuto::auto(),
            true,
            DeviceGrid::ONE,
        );
        assert_eq!(s2, Size { width: 120.0, height: 80.0 });

        // Percent max-width clamps replaced media proportionally
        let s3 = resolve_replaced_media_size(
            400.0,
            200.0,
            Size { width: None, height: None },
            avail,
            None,
            LengthPercentageAuto::percent(0.5),
            true,
            DeviceGrid::ONE,
        );
        assert_eq!(s3, Size { width: 100.0, height: 50.0 });
    }

    #[test]
    fn measure_width_mode_distinguishes_available_space() {
        assert_eq!(
            measure_width_mode(AvailableSpace::Definite(120.0), DeviceGrid::ONE),
            MeasureWidth::Definite(120.0)
        );
        assert_eq!(
            measure_width_mode(AvailableSpace::MinContent, DeviceGrid::ONE),
            MeasureWidth::MinContent
        );
        assert_eq!(
            measure_width_mode(AvailableSpace::MaxContent, DeviceGrid::ONE),
            MeasureWidth::MaxContent
        );
    }
}
