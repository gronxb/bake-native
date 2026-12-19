//! Leaf node measurement (native chrome, form controls, replaced media, text) and baseline output.

use taffy::prelude::{AvailableSpace, LengthPercentage, LengthPercentageAuto, Size, Style};
use taffy::LayoutOutput;

use super::inline::{
    atomic_inline_label, flex_text_offset, inline_role, is_block_container_for_inline,
    is_inline_level_child, text_first_baseline, InlineRole,
};
use super::vertical_align::{vertical_align_baseline_shift, vertical_align_delta};
use crate::doc::{HostCallbacks, StyledFontMetricsFn};
use crate::node::Node;
use crate::tags::{
    Tag, DISPLAY_CONTENTS, DISPLAY_INLINE, DISPLAY_INLINE_BLOCK, DISPLAY_INLINE_FLEX,
    VIEW_KIND_SCROLL, VIEW_KIND_TEXT, VIEW_KIND_VIEW,
};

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
#[derive(Clone, Copy)]
pub(crate) struct LayoutEnv {
    pub host: HostCallbacks,
    pub styled_font_metrics: Option<StyledFontMetricsFn>,
    pub dpr: f32,
    pub external_header: bool,
    pub external_tabbar: bool,
}

impl Default for LayoutEnv {
    fn default() -> Self {
        Self {
            host: HostCallbacks::default(),
            styled_font_metrics: None,
            dpr: 1.0,
            external_header: false,
            external_tabbar: false,
        }
    }
}

fn native_header_height(payload: &str, external_header: bool) -> f32 {
    let hidden = payload.contains("\"hidden\":true");
    let transparent = payload.contains("\"transparent\":true");
    let large = payload.contains("\"largeTitle\":true");
    if hidden || transparent || external_header {
        0.0
    } else if large {
        56.0
    } else {
        44.0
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

fn resolve_replaced_media_size(
    iw: f32,
    ih: f32,
    known_dims: Size<Option<f32>>,
    avail_space: Size<AvailableSpace>,
    style_aspect_ratio: Option<f32>,
    style_max_width: LengthPercentageAuto,
    is_replaced_media: bool,
) -> Size<f32> {
    let ratio = style_aspect_ratio.filter(|r| *r > 0.0);
    let (w, h) = match (known_dims.width, known_dims.height) {
        (Some(kw), Some(kh)) => (kw, kh),
        (Some(kw), None) => {
            if let Some(r) = ratio {
                (kw, kw / r)
            } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                (kw, kw * (ih / iw))
            } else {
                (kw, ih)
            }
        }
        (None, Some(kh)) => {
            if let Some(r) = ratio {
                (kh * r, kh)
            } else if is_replaced_media && iw > 0.0 && ih > 0.0 {
                (kh * (iw / ih), kh)
            } else {
                (iw, kh)
            }
        }
        (None, None) => {
            let max_w = match (style_max_width.into_raw().tag(), avail_space.width) {
                (taffy::CompactLength::LENGTH_TAG, _) => Some(style_max_width.into_raw().value()),
                (taffy::CompactLength::PERCENT_TAG, AvailableSpace::Definite(aw)) => {
                    Some(aw * style_max_width.into_raw().value())
                }
                _ => None,
            };
            if let Some(mw) = max_w {
                if mw > 0.0 && iw > mw && iw > 0.0 && ih > 0.0 {
                    if is_replaced_media || ratio.is_some() {
                        let r = ratio.unwrap_or(iw / ih);
                        (mw, mw / r)
                    } else {
                        (mw, ih)
                    }
                } else {
                    (iw, ih)
                }
            } else {
                (iw, ih)
            }
        }
    };
    Size { width: w, height: h }
}

fn measure_width_mode(
    avail: AvailableSpace,
    known_w: Option<f32>,
    line_box: bool,
) -> MeasureWidth {
    if line_box {
        if let Some(kw) = known_w {
            return MeasureWidth::Definite(kw);
        }
    }
    match avail {
        AvailableSpace::Definite(v) => MeasureWidth::Definite(v.max(0.0)),
        AvailableSpace::MinContent => MeasureWidth::MinContent,
        AvailableSpace::MaxContent => MeasureWidth::MaxContent,
    }
}

/// Measures a leaf node's content box for Taffy's `compute_leaf_layout`.
pub(super) fn measure_leaf_node<F>(
    node_ctx: Option<&mut *mut Node>,
    style: &Style,
    known_dims: Size<Option<f32>>,
    avail_space: Size<AvailableSpace>,
    env: LayoutEnv,
    html_pickers: bool,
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

    if node.kind == Tag::NativeHeader {
        let payload = node.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
        let h = native_header_height(payload, env.external_header);
        let avail_w = match avail_space.width {
            AvailableSpace::Definite(v) => v,
            _ => 0.0,
        };
        return Size {
            width: known_dims.width.unwrap_or(avail_w),
            height: known_dims.height.unwrap_or(h),
        };
    }

    if node.kind == Tag::NativeTabBar {
        let payload = node.custom.as_ref().and_then(|c| c.payload.as_deref()).unwrap_or("");
        let h = native_tab_bar_height(payload, env.external_tabbar);
        let avail_w = match avail_space.width {
            AvailableSpace::Definite(v) => v,
            _ => 0.0,
        };
        return Size {
            width: known_dims.width.unwrap_or(avail_w),
            height: known_dims.height.unwrap_or(h),
        };
    }

    use crate::controls::ControlKind;
    let picker = html_pickers
        && node.control.as_ref().is_some_and(|c| {
            c.measured_size.is_none()
                && matches!(
                    c.kind,
                    ControlKind::Select
                        | ControlKind::Date
                        | ControlKind::Time
                        | ControlKind::DateTime
                )
        });
    if picker || crate::doc::author_select_options(node).is_some() {
        let (w, h) = measure(node_ptr, MeasureWidth::MaxContent);
        return Size {
            width: known_dims.width.unwrap_or(w),
            height: known_dims.height.unwrap_or(h),
        };
    }
    if let Some(ctrl) = node.control.as_ref() {
        let textarea = ctrl.kind == ControlKind::TextArea;
        if (ctrl.kind == ControlKind::TextInput || (textarea && !node.computed.field_sizing_content))
            && ctrl.measured_size.is_none()
        {
            if node.computed.field_sizing_content {
                let (w, h) = measure(node_ptr, MeasureWidth::MaxContent);
                return Size {
                    width: known_dims.width.unwrap_or(w),
                    height: known_dims.height.unwrap_or(h),
                };
            }
            let lh = if node.computed.inherited.line_height > 0.0 {
                node.computed.inherited.line_height
            } else {
                measure(node_ptr, MeasureWidth::MaxContent).1
            };
            if textarea {
                let rows = crate::controls::textarea_rows(node.get_attr("rows"));
                return Size {
                    width: known_dims.width.unwrap_or(220.0),
                    height: known_dims.height.unwrap_or(lh * rows as f32),
                };
            }
            return Size {
                width: known_dims.width.unwrap_or(180.0),
                height: known_dims.height.unwrap_or(lh),
            };
        }
        if ctrl.kind == ControlKind::TextArea && node.computed.field_sizing_content {
            let width_mode = measure_width_mode(avail_space.width, None, false);
            let (w, h) = measure(node_ptr, width_mode);
            return Size {
                width: known_dims.width.unwrap_or(w),
                height: known_dims.height.unwrap_or(h),
            };
        }
        if let Some((iw, ih)) = ctrl.intrinsic_size(node.computed.inherited.font_size) {
            return Size {
                width: known_dims.width.unwrap_or(iw),
                height: known_dims.height.unwrap_or(ih),
            };
        }
    }

    if let Some((iw, ih)) = node
        .image_natural_size
        .or_else(|| node.custom.as_ref().and_then(|c| c.intrinsic_size))
    {
        let is_replaced_media = node.image_natural_size.is_some()
            || matches!(node.kind, Tag::Img | Tag::Image | Tag::Svg | Tag::Video);
        return resolve_replaced_media_size(
            iw,
            ih,
            known_dims,
            avail_space,
            style.aspect_ratio,
            style.max_size.width,
            is_replaced_media,
        );
    }

    if node.kind == Tag::Video {
        return Size {
            width: known_dims.width.unwrap_or(300.0),
            height: known_dims.height.unwrap_or(150.0),
        };
    }

    // Leaf container elements with direct own text (e.g. `Tag::Div` populated via `doc.set_text`)
    // must measure that text so shrink-to-fit inline-block/inline-flex boxes do not collapse to 0px.
    let has_own_text = matches!(node.effective_view_kind(), VIEW_KIND_VIEW | VIEW_KIND_SCROLL)
        && node.children.is_empty()
        && node.text.as_deref().is_some_and(|s| !s.is_empty());
    if node.effective_view_kind() != VIEW_KIND_TEXT && !has_own_text {
        return Size::ZERO;
    }

    // Block/flex/button text leaves wrap inside their content box
    // (`avail_space.width`, which already subtracts horizontal padding
    // and border). Inline `line_box` spans only apply start/end borders
    // at the first/last fragment, not to every wrapped line.
    let width_mode = measure_width_mode(avail_space.width, known_dims.width, node.line_box);
    let (mw, mh) = measure(node_ptr, width_mode);
    Size {
        width: if node.line_box { known_dims.width.unwrap_or(mw) } else { mw },
        height: known_dims.height.unwrap_or(mh),
    }
}

/// Populates intrinsic first/last baselines on a laid-out leaf box.
/// CSS `vertical-align` shifts run afterward via [`apply_node_vertical_align`] for both leaf and
/// container nodes.
pub(super) fn apply_leaf_baselines(
    text_ptr: *mut Node,
    parent_w: Option<f32>,
    style: &Style,
    env: LayoutEnv,
    out: &mut LayoutOutput,
) {
    if text_ptr.is_null() {
        return;
    }
    // SAFETY: the node is alive for the duration of compute() on the main thread.
    let node_ref = unsafe { &*text_ptr };
    let has_text = node_ref.text.as_deref().is_some_and(|s| !s.is_empty());
    let is_empty_atomic = !has_text
        && (matches!(node_ref.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
            || super::inline::is_inline_replaced(node_ref))
        && node_ref.children.is_empty();
    if is_empty_atomic {
        // CSS 2.2 §10.8.1: an inline-block with no in-flow line boxes uses its
        // bottom margin edge as its baseline.
        out.baselines.first = Some(out.size.height);
        out.baselines.last = Some(out.size.height);
    } else if let Some((b, line_h)) =
        unsafe { text_first_baseline(text_ptr, env.host, env.styled_font_metrics, env.dpr) }
    {
        let lp = |v: LengthPercentage| {
            let raw = v.into_raw();
            match raw.tag() {
                taffy::CompactLength::LENGTH_TAG => raw.value(),
                taffy::CompactLength::PERCENT_TAG => parent_w.map_or(0.0, |w| w * raw.value()),
                _ => 0.0,
            }
        };
        let top = lp(style.padding.top) + lp(style.border.top);
        let bottom = lp(style.padding.bottom) + lp(style.border.bottom);
        let lines = ((out.size.height - top - bottom) / line_h).round().max(1.0);
        let offset =
            if node_ref.computed.display == DISPLAY_INLINE_FLEX && atomic_inline_label(node_ref) {
                flex_text_offset(
                    &node_ref.computed,
                    0.0,
                    out.size.height - top - bottom - lines * line_h,
                )
                .1
            } else {
                0.0
            };
        out.baselines.first = Some(top + offset + b);
        out.baselines.last = Some(top + offset + b + (lines - 1.0) * line_h);
    }
}

/// Applies CSS 2.2 §10.8.1 inline-block baseline synthesis and CSS `vertical-align` shifts on
/// **every** laid-out node (both leaves and non-leaf containers such as `inline-block` /
/// `inline-flex` wrappers containing an `<svg>` or nested inline elements).
pub(super) fn apply_node_vertical_align(
    node_ptr: *mut Node,
    parent_w: Option<f32>,
    style: &Style,
    env: LayoutEnv,
    out: &mut LayoutOutput,
) {
    if node_ptr.is_null() {
        return;
    }
    // SAFETY: node_ptr and its ancestors are alive for the duration of compute() on the main thread.
    let node_ref = unsafe { &*node_ptr };
    let mut layout_parent = node_ref.parent;
    unsafe {
        while !layout_parent.is_null() && (*layout_parent).computed.display == DISPLAY_CONTENTS {
            layout_parent = (*layout_parent).parent;
        }
    }
    if layout_parent.is_null() {
        return;
    }
    let in_para = unsafe {
        inline_role(layout_parent) == InlineRole::Paragraph
            || (is_block_container_for_inline(&*layout_parent) && is_inline_level_child(node_ptr))
    };
    if !in_para {
        return;
    }

    let resolve_lpa = |v: LengthPercentageAuto| {
        let raw = v.into_raw();
        if raw.is_plain_calc() {
            taffy::resolve_length_percentage_calc(raw.calc_value(), parent_w.unwrap_or(0.0))
        } else {
            match raw.tag() {
                taffy::CompactLength::LENGTH_TAG => raw.value(),
                taffy::CompactLength::PERCENT_TAG => parent_w.map_or(0.0, |w| w * raw.value()),
                _ => 0.0,
            }
        }
    };
    let mt = resolve_lpa(style.margin.top);
    let mb = resolve_lpa(style.margin.bottom);

    let is_iblk = node_ref.computed.display == DISPLAY_INLINE_BLOCK;
    let is_overflow_clipped =
        node_ref.computed.overflow_x != 0 || node_ref.computed.overflow_y != 0;
    let is_replaced = super::inline::is_inline_replaced(node_ref);
    let is_empty_atomic = node_ref.text.as_deref().map_or(true, str::is_empty)
        && (matches!(node_ref.computed.display, DISPLAY_INLINE_BLOCK | DISPLAY_INLINE_FLEX)
            || is_replaced)
        && node_ref.children.is_empty();

    let base_b = if is_replaced || is_empty_atomic || (is_iblk && is_overflow_clipped) {
        out.size.height + mb
    } else if is_iblk {
        out.baselines
            .last
            .or(out.baselines.first)
            .unwrap_or(out.size.height + mb)
    } else {
        out.baselines.first.unwrap_or(out.size.height + mb)
    };

    let (va, va_length) = node_ref
        .css_computed
        .as_deref()
        .map_or((bake_css::CssVerticalAlign::Baseline, bake_css::Length::Auto), |c| {
            (c.vertical_align, c.vertical_align_length)
        });

    use bake_css::CssVerticalAlign;
    match va {
        CssVerticalAlign::Top | CssVerticalAlign::Bottom => {}
        CssVerticalAlign::Baseline => {
            // CSS 2.2 §10.8.1: `inline-block` uses its last line box's baseline, or bottom margin
            // edge when `overflow != visible` or empty; inline replaced boxes also use bottom margin edge.
            if (is_iblk
                && (is_overflow_clipped
                    || out.baselines.last.is_some()
                    || (is_empty_atomic && mb != 0.0)))
                || (is_replaced && mb != 0.0)
            {
                out.baselines.first = Some(base_b);
            }
        }
        CssVerticalAlign::Middle
        | CssVerticalAlign::Sub
        | CssVerticalAlign::Super
        | CssVerticalAlign::TextTop
        | CssVerticalAlign::TextBottom
        | CssVerticalAlign::Length => {
            let p_inh = unsafe { (*layout_parent).computed.inherited };
            let p_metrics = unsafe {
                env.host
                    .query_node_font_metrics(env.styled_font_metrics, layout_parent)
            }
            .map(|pm| (pm.ascent, pm.descent));
            let shifted = if node_ref.computed.display == DISPLAY_INLINE && !is_replaced {
                // Non-atomic `display: inline` box (leaf text or inline container): CSS 2.2 §10.8.1
                // aligns by the element's own font line-box bounds (ignoring vertical margins and
                // children's bounding height), matching `inline_ifc` line-box alignment.
                let own_font = unsafe { env.host.query_line_font(env.styled_font_metrics, node_ptr) };
                let (own_above, own_below, own_lh) = match own_font {
                    Some((m, lh)) => {
                        let ab = m.baseline_in(lh, env.dpr);
                        (ab, lh - ab, lh)
                    }
                    None => {
                        let lh = if node_ref.computed.inherited.line_height > 0.0 {
                            node_ref.computed.inherited.line_height
                        } else {
                            out.size.height
                        };
                        (base_b, lh - base_b, lh)
                    }
                };
                if matches!(va, CssVerticalAlign::TextTop | CssVerticalAlign::TextBottom)
                    && p_metrics.is_none()
                {
                    base_b
                } else {
                    let delta = vertical_align_delta(
                        va,
                        va_length,
                        own_above,
                        own_below,
                        own_lh,
                        p_inh.font_size,
                        p_metrics.unwrap_or((0.0, 0.0)),
                        env.dpr,
                    );
                    base_b - delta
                }
            } else {
                let own_line_h =
                    unsafe { env.host.query_line_font(env.styled_font_metrics, node_ptr) }
                        .map_or(node_ref.computed.inherited.line_height, |(_, lh)| lh);
                vertical_align_baseline_shift(
                    va,
                    va_length,
                    base_b,
                    out.size.height,
                    mt,
                    mb,
                    own_line_h,
                    p_inh.font_size,
                    p_metrics,
                    env.dpr,
                )
            };
            out.baselines.first = Some(shifted);
        }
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
        );
        assert_eq!(s3, Size { width: 100.0, height: 50.0 });
    }

    #[test]
    fn measure_width_mode_distinguishes_line_box_and_available_space() {
        assert_eq!(
            measure_width_mode(AvailableSpace::Definite(120.0), Some(80.0), true),
            MeasureWidth::Definite(80.0)
        );
        assert_eq!(
            measure_width_mode(AvailableSpace::Definite(120.0), Some(80.0), false),
            MeasureWidth::Definite(120.0)
        );
        assert_eq!(
            measure_width_mode(AvailableSpace::MinContent, None, false),
            MeasureWidth::MinContent
        );
        assert_eq!(
            measure_width_mode(AvailableSpace::MaxContent, None, false),
            MeasureWidth::MaxContent
        );
    }
}
