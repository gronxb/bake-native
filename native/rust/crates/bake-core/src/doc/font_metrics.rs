//! Font metrics, baseline and inset resolution.
use super::text_breaks::split_hard_breaks;
use super::text_measure::node_font_families;
use super::*;

/// A font's vertical metrics as the host lays it out ([`HostCallbacks::font_metrics`]), in px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HostFontMetrics {
    pub ascent: f32,
    pub descent: f32,
    pub normal_line_height: f32,
}

/// Half-leading above a line box's content area: Blink's `CalculateLeadingSpace` floors it to a
/// whole device px at `dpr` (rounded to 1/64 device-px LayoutUnits first so thirds of a CSS px at
/// 3x do not lose a pixel to float rounding).
#[inline]
pub fn half_leading_above(leading: f32, dpr: f32) -> f32 {
    let s = if dpr > 0.0 && dpr.is_finite() {
        dpr as f64
    } else {
        1.0
    };
    let device = ((leading as f64) * s * 64.0).round() / 64.0;
    ((device / 2.0).floor() / s) as f32
}

/// Blink's `SnapBorderWidth` (`StyleBuilderConverter::ConvertLineWidth`): positive border widths
/// floor to whole device pixels, clamping sub-1px values up to 1 device pixel (`1 / dpr`).
/// Thus `StyleSheet.hairlineWidth` baked at 2x (`0.5px`) snaps to `1 / dpr` at 1x (`1px`),
/// 2x (`0.5px`), 2.625x (`0.38095px`), and 3x (`0.33333px`), matching Chromium and eliminating
/// snapshot-vs-hydrated flicker across every DPI.
#[inline]
pub fn snap_border_width(w: f32, dpr: f32) -> f32 {
    if w <= 0.0 || !w.is_finite() {
        return 0.0;
    }
    let s = if dpr > 0.0 && dpr.is_finite() {
        dpr as f64
    } else {
        1.0
    };
    let device = ((w as f64) * s + 1e-6).floor().max(1.0);
    (device / s) as f32
}

impl HostFontMetrics {
    /// The content area of an inline box in this font: ascent + descent.
    pub fn content_area(&self) -> f32 {
        self.ascent + self.descent
    }

    /// The baseline's distance below the top of a line box `line_h` tall: Blink floors the
    /// half-leading above the content area to a whole device px at `dpr`.
    pub fn baseline_in(&self, line_h: f32, dpr: f32) -> f32 {
        self.ascent + half_leading_above(line_h - self.content_area(), dpr)
    }
}

impl HostCallbacks {
    /// The host's metrics for the font at `font_size` / `weight` ([`HostCallbacks::font_metrics`]).
    pub(crate) fn query_font_metrics(
        &self,
        font_size: f32,
        weight: u16,
    ) -> Option<HostFontMetrics> {
        let f = self.font_metrics?;
        let (mut ascent, mut descent, mut normal) = (0.0f32, 0.0f32, 0.0f32);
        // SAFETY: the host callback writes three floats through valid pointers.
        let ok = unsafe {
            f(
                self.ctx,
                font_size,
                weight,
                &mut ascent,
                &mut descent,
                &mut normal,
            )
        } != 0;
        (ok && ascent.is_finite() && descent.is_finite() && normal.is_finite() && normal > 0.0)
            .then_some(HostFontMetrics {
                ascent,
                descent,
                normal_line_height: normal,
            })
    }

    /// `node`'s font metrics, consulting `styled_font_metrics` with the node's inherited CSS
    /// `font-family` list before falling back to [`HostCallbacks::query_font_metrics`].
    ///
    /// # Safety
    /// `node` and its ancestors must be live.
    pub(crate) unsafe fn query_node_font_metrics(
        &self,
        styled_font_metrics: Option<StyledFontMetricsFn>,
        node: *const Node,
    ) -> Option<HostFontMetrics> {
        let i = &(*node).computed.inherited;
        let families = node_font_families(&*node);
        styled_font_metrics
            .and_then(|fm| {
                fm(
                    self.ctx,
                    families,
                    i.font_size,
                    i.font_weight,
                    i.font_style != 0,
                )
            })
            .filter(|m| {
                m.ascent.is_finite()
                    && m.descent.is_finite()
                    && m.normal_line_height.is_finite()
                    && m.normal_line_height > 0.0
            })
            .or_else(|| self.query_font_metrics(i.font_size, i.font_weight))
    }

    /// `node`'s font metrics and the height of its line boxes (its `line-height`, or the
    /// font's `normal`). None without font metrics.
    ///
    /// # Safety
    /// `node` and its ancestors must be live.
    pub(crate) unsafe fn query_line_font(
        &self,
        styled_font_metrics: Option<StyledFontMetricsFn>,
        node: *const Node,
    ) -> Option<(HostFontMetrics, f32)> {
        let i = &(*node).computed.inherited;
        let m = self.query_node_font_metrics(styled_font_metrics, node)?;
        let line_h = if i.line_height > 0.0 {
            i.line_height
        } else {
            m.normal_line_height
        };
        Some((m, line_h))
    }
}

impl<H: NativeHostConfig> Doc<H> {
    /// The host's metrics for the font at `font_size` / `weight` ([`HostCallbacks::font_metrics`]).
    pub fn font_metrics(&self, font_size: f32, weight: u16) -> Option<HostFontMetrics> {
        self.host.callbacks().query_font_metrics(font_size, weight)
    }

    /// `node`'s font metrics and the height of its line boxes (its `line-height`, or the
    /// font's `normal`). Consults [`Doc::styled_font_metrics`] with the node's CSS `font-family`
    /// list before falling back to [`HostCallbacks::font_metrics`].
    ///
    /// # Safety
    /// `node` and its ancestors must be live.
    pub unsafe fn line_font(&self, node: *const Node) -> Option<(HostFontMetrics, f32)> {
        self.host
            .callbacks()
            .query_line_font(self.styled_font_metrics, node)
    }

    /// Shared access for the const C API and read-only layout diagnostics.
    /// Neither may borrow the document's host or LRU mutably.
    pub(crate) unsafe fn measure_text_readonly(
        &self,
        text: &str,
        font_size: f32,
        weight: u16,
        max_lines: u8,
        max_w: f32,
    ) -> (f32, f32) {
        if let Some(measure_fn) = self.host.callbacks().measure_text {
            let mut out_w = 0.0f32;
            let mut out_h = 0.0f32;
            measure_fn(
                self.host.callbacks().ctx,
                text.as_ptr(),
                text.len(),
                font_size,
                weight,
                max_lines,
                max_w,
                &mut out_w,
                &mut out_h,
            );
            return (out_w, out_h);
        }
        let char_w = font_size * 0.6;
        let line_h = (font_size * 1.25).ceil();
        let mut total_lines = 0.0f32;
        let mut max_line_w = 0.0f32;
        for para in split_hard_breaks(text) {
            let pw = (para.chars().count() as f32) * char_w;
            if max_w.is_finite() && max_w > 0.0 && pw > max_w {
                total_lines += (pw / max_w).ceil().max(1.0);
                max_line_w = max_line_w.max(max_w);
            } else {
                total_lines += 1.0;
                max_line_w = max_line_w.max(pw);
            }
        }
        let lines = if max_lines > 0 {
            total_lines.max(1.0).min(max_lines as f32)
        } else {
            total_lines.max(1.0)
        };
        (max_line_w, lines * line_h)
    }

    /// One line of `text` in the CSS family list `families` (as the `font` shorthand writes it)
    /// at `font_size` / `weight` / `italic`: its width, measured as the core lays text in that
    /// font out (the host's styled measure, which inline layout uses). Canvas `measureText` and
    /// Pretext rely on it: a width taken in another font breaks lines where the page does not.
    /// Without a styled measure, or with no family list, the host's default font.
    pub unsafe fn measure_font_text(
        &self,
        families: &str,
        italic: bool,
        text: &str,
        font_size: f32,
        weight: u16,
    ) -> f32 {
        if let (Some(measure), Some(families)) = (
            self.styled_measure,
            bake_css::parse_font_family_list(families.trim()),
        ) {
            if let Some((w, _)) = measure(
                self.host.callbacks().ctx,
                &families,
                text,
                font_size,
                weight,
                italic,
                1,
                f32::INFINITY,
                0,
                0,
            ) {
                return w;
            }
        }
        self.measure_text_readonly(text, font_size, weight, 1, f32::INFINITY)
            .0
    }

    /// The content insets of `node`'s text (or image) from its frame: its padding + border, and
    /// for an inline box of text in a line, the distance to its line boxes ([`Self::line_box_frame`]).
    pub(super) unsafe fn text_insets(&self, node: *mut Node) -> [f32; 4] {
        let mut insets = self.layout.content_insets((*node).layout_id);
        if (*node).line_box {
            insets[0] = (*node).line_box_insets[0];
            insets[2] = (*node).line_box_insets[1];
        } else if is_flex_text(&*node) {
            for (i, item) in insets.iter_mut().zip((*node).text_item_insets) {
                *i += item;
            }
        }
        insets
    }

    /// The box of a flex container's text, its one anonymous flex item, in the content box
    /// (CSS Flexbox §4, §8, §9.4): as wide as its text (at most the content box, at least its
    /// longest word) or the content box's width when a column stretches it; as tall as its lines,
    /// on the line's top when a row stretches it. `justify-content` places it on the main axis
    /// (with one item, `space-between` is `flex-start` and `space-around` / `space-evenly` are
    /// `center`), `align-items` on the cross axis. An item larger than the content box starts at
    /// its start (safe alignment; Chromium centres the overflow).
    pub(super) unsafe fn text_item_insets(
        layout: &TaffyLayout,
        node: *mut Node,
        measure: &mut impl FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    ) -> [f32; 4] {
        let c = &(*node).computed;
        let lid = (*node).layout_id;
        let f = layout.frame(lid);
        let pad = layout.content_insets(lid);
        let (cw, ch) = (
            (f.w - pad[1] - pad[3]).max(0.0),
            (f.h - pad[0] - pad[2]).max(0.0),
        );
        let row = matches!(c.flex_direction, 0 | 2);
        let stretch = c.align_items == 0;
        let iw = if !row && stretch {
            cw
        } else {
            let max = measure(node, MeasureWidth::MaxContent).0;
            if max <= cw {
                max
            } else {
                measure(node, MeasureWidth::MinContent).0.max(cw)
            }
        };
        let ih = measure(node, MeasureWidth::Definite(iw)).1;
        // Free space on the main axis and on the cross axis, and the item's offset in each from
        // the start of its axis. CSS Flexbox §8.3: `center` / `flex-end` are unsafe alignment —
        // when the text overflows the content box (e.g. shadcn `<Badge>` `h-5 py-0.5 border`
        // where ch=14 < ih=16), Chromium centers it into the padding/border box (`pad + offset`).
        // Clamp only against the border box edge (`>= -pad[side]`) so host insets stay >= 0.
        let (x, y) = crate::layout::flex_text_offset(c, cw - iw, ch - ih);
        [
            y.max(-pad[0]),
            (cw - iw - x).max(-pad[1]),
            (ch - ih - y).max(-pad[2]),
            x.max(-pad[3]),
        ]
    }

    /// Where a select draws its label, as Chromium does: one line (its line height) centered in
    /// the content box.
    pub(super) unsafe fn select_label_insets(&mut self, node: *mut Node) -> [f32; 4] {
        let mut insets = self.layout.content_insets((*node).layout_id);
        let h = self.layout.frame((*node).layout_id).h;
        let i = &(*node).computed.inherited;
        let line_h = match self.line_font(node) {
            Some((_, line_h)) => line_h,
            None if i.line_height > 0.0 => i.line_height,
            None => {
                self.measure_text_raw("Ag", i.font_size, i.font_weight, 1, f32::INFINITY)
                    .1
            }
        };
        let content_h = h - insets[0] - insets[2];
        let extra = ((content_h - line_h) / 2.0).max(0.0);
        insets[0] += extra;
        insets[2] = (h - insets[0] - line_h).max(0.0);
        insets
    }

    /// An inline box of text in a line (crate::layout::line_inline_box), as Chromium draws it:
    /// Taffy laid it out as its line boxes (`lines × line-height`, the vertical padding and border
    /// left out); its rect is its content area (`(lines - 1) × line-height + ascent + descent`) plus
    /// them, from `floor(half-leading) - padding-top - border-top` below the first line's top.
    /// Its text insets are set so the hosts still draw each line in its line box.
    pub(super) unsafe fn line_box_frame(&mut self, node: *mut Node, f: Frame) -> Frame {
        let c = (*node).computed;
        // Percentages of padding resolve against the containing block's width (the parent's
        // content box).
        let parent = (*node).parent;
        let pi = self.layout.content_insets((*parent).layout_id);
        let cb_w = (self.layout.frame((*parent).layout_id).w - pi[1] - pi[3]).max(0.0);
        let px = |d: Dim| match d {
            Dim::Point(v) => v,
            Dim::Percent(p) => cb_w * p / 100.0,
            Dim::Calc(v, p) => v + cb_w * p / 100.0,
            Dim::Math(id) => id.eval(f64::from(cb_w)) as f32,
            Dim::Auto => 0.0,
        };
        let ring = c.border_is_ring;
        let top = px(c.padding_top) + if ring { 0.0 } else { c.border_width_top };
        let bottom = px(c.padding_bottom) + if ring { 0.0 } else { c.border_width_bottom };
        let (content_area, line_h) = match self.line_font(node) {
            Some((m, line_h)) => (m.content_area(), line_h),
            None => {
                let fs = c.inherited.font_size;
                let (_, area) =
                    self.measure_text_raw("Ag", fs, c.inherited.font_weight, 1, f32::INFINITY);
                (
                    area,
                    if c.inherited.line_height > 0.0 {
                        c.inherited.line_height
                    } else {
                        area
                    },
                )
            }
        };
        let lines = (f.h / line_h).round().max(1.0);
        // Blink floors the leading above the content area to a whole device pixel.
        let above = half_leading_above(line_h - content_area, self.dpr);
        (*node).line_box_insets = [top - above, bottom + above - (line_h - content_area)];
        Frame {
            x: f.x,
            y: f.y + above - top,
            w: f.w,
            h: (lines - 1.0) * line_h + content_area + top + bottom,
        }
    }
}
