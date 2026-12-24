use super::measurement::Measurement;
use super::text_breaks::{split_hard_breaks, strip_trailing_hard_breaks_for_ws};
use super::*;
use crate::text_extras::inherited_font_synthesis;
use std::cell::RefCell;

pub(super) fn family(n: &Node) -> &str {
    node_font_families(n).first().map_or("", String::as_str)
}

/// The family and the `font-synthesis` of a text that the host gets as one run.
pub(super) fn run_font(n: &Node) -> (&str, u8) {
    (family(n), unsafe { inherited_font_synthesis(n) })
}

pub(super) fn node_font_families(n: &Node) -> &[String] {
    if let Some(cs) = &n.css_computed {
        if !cs.font_family.is_empty() {
            return cs.font_family.as_slice();
        }
    }
    let mut anc = n.parent;
    while !anc.is_null() {
        let an = unsafe { &*anc };
        if let Some(cs) = &an.css_computed {
            if !cs.font_family.is_empty() {
                return cs.font_family.as_slice();
            }
        }
        anc = an.parent;
    }
    &[]
}

pub(super) unsafe fn single_line_height(
    metrics: &mut Measurement<impl NativeHostConfig>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
    node: &Node,
) -> f32 {
    let font = &node.computed.inherited;
    if font.line_height > 0.0 {
        return font.line_height;
    }
    if let Some(m) = metrics.hooks.query_node_font_metrics(styled_font_metrics, node) {
        return m.normal_line_height.max(1.0);
    }
    if metrics.available() {
        return metrics.measure(Some(node), "Ag", font.font_size, font.font_weight, 1, f32::INFINITY).1.max(1.0);
    }
    (font.font_size * 1.25).ceil()
}

pub(super) unsafe fn measurer<'a, H: NativeHostConfig + 'a>(
    metrics: &'a mut Measurement<'_, H>,
    styled_measure: Option<StyledMeasureFn>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
    text_items: &'a RefCell<Vec<*mut Node>>,
) -> impl FnMut(*mut Node, MeasureWidth) -> (f32, f32) + 'a {
    let dpr = metrics.dpr;
    let host = metrics.hooks;
    move |node_ptr, width_mode| {
        let n = &*node_ptr;
        if n.shared_line_limit == Some(0) {
            return (0.0, 0.0);
        }
        if n.paragraph.as_ref().is_some_and(|p| !p.plain) {
            return inline_text::layout(node_ptr, width_mode, metrics, styled_measure, styled_font_metrics);
        }
        if is_flex_text(n) {
            text_items.borrow_mut().push(node_ptr);
        }
        // A text input asks for its line with `line-height: normal`: one line of its font, as
        // a text's (Chromium's input content box is the font's line, not 1.25em). With
        // `field-sizing: content`, `<input>` also measures its value/placeholder width and
        // `<textarea>` measures its wrapped lines.
        if let Some(ctrl) = n.control.as_ref() {
            if ctrl.kind == crate::controls::ControlKind::TextInput
                || (ctrl.kind == crate::controls::ControlKind::TextArea && !n.computed.field_sizing_content)
            {
                let fs = n.computed.inherited.font_size;
                let weight = n.computed.inherited.font_weight;
                let is_input = ctrl.kind == crate::controls::ControlKind::TextInput;
                if !metrics.available() {
                    let lh = if n.computed.inherited.line_height > 0.0 {
                        n.computed.inherited.line_height
                    } else {
                        (fs * 1.25).round().max(16.0)
                    };
                    let w = if n.computed.field_sizing_content {
                        let content = if !ctrl.value.is_empty() { ctrl.value.as_str() } else { ctrl.placeholder.as_str() };
                        content.chars().count() as f32 * fs * 0.6
                    } else if is_input {
                        metrics.default_width(n, styled_measure, styled_font_metrics)
                    } else {
                        0.0
                    };
                    return (w, lh);
                };
                let line_h = if n.computed.inherited.line_height > 0.0 {
                    n.computed.inherited.line_height
                } else {
                    metrics.measure(Some(n), "Ag", fs, weight, 1, f32::INFINITY).1
                };
                if n.computed.field_sizing_content {
                    let content = if !ctrl.value.is_empty() { ctrl.value.as_str() } else { ctrl.placeholder.as_str() };
                    if content.is_empty() {
                        return (0.0, line_h);
                    }
                    let (cw, _) = metrics.measure(Some(n), content, fs, weight, 1, f32::INFINITY);
                    return ((cw * dpr).ceil() / dpr, line_h);
                }
                let default_w = if is_input && !matches!(width_mode, MeasureWidth::Definite(_)) {
                    metrics.default_width(n, styled_measure, styled_font_metrics)
                } else {
                    0.0
                };
                return (default_w, line_h);
            }
            if ctrl.kind == crate::controls::ControlKind::TextArea && n.computed.field_sizing_content {
                let fs = n.computed.inherited.font_size;
                let weight = n.computed.inherited.font_weight;
                let content = if !ctrl.value.is_empty() {
                    ctrl.value.as_str()
                } else if let Some(t) = n.text.as_deref().filter(|s| !s.is_empty()) {
                    t
                } else {
                    ctrl.placeholder.as_str()
                };
                let max_w = match width_mode {
                    // Chromium lays the text of a field out in at least 1px (`probes/532/widths.html`).
                    MeasureWidth::Definite(w) => w.max(1.0),
                    MeasureWidth::MinContent => 1.0,
                    MeasureWidth::MaxContent => f32::INFINITY,
                };
                if !metrics.available() {
                    let line_h = if n.computed.inherited.line_height > 0.0 {
                        n.computed.inherited.line_height
                    } else {
                        (fs * 1.25).round().max(16.0)
                    };
                    let lines = content.split('\n').count().max(1) as f32;
                    return (0.0, lines * line_h);
                };
                let (_, one_h) = metrics.measure(Some(n), "Ag", fs, weight, 1, f32::INFINITY);
                let line_h = if n.computed.inherited.line_height > 0.0 {
                    n.computed.inherited.line_height
                } else {
                    one_h
                };
                if content.is_empty() {
                    return (0.0, line_h);
                }
                let (tw, th) = metrics.measure(Some(n), content, fs, weight, 0, max_w);
                let lines = if one_h > 0.0 { (th / one_h).round().max(1.0) } else { 1.0 };
                return ((tw * dpr).ceil() / dpr, lines * line_h);
            }
        }
        let raw_text = n.text.as_deref().unwrap_or("");
        let transformed =
            apply_text_transform(raw_text, n.computed.inherited.text_transform);
        let tabbed = expand_tabs(
            transformed.as_ref(),
            n.computed.inherited.white_space,
            n.computed.inherited.tab_size,
        );
        let trimmed = flex_trimmed_text(n, tabbed.as_ref());
        let broken = apply_word_break_opportunities(trimmed, n.computed.inherited.word_break);
        let text = broken.as_ref();
        if text.is_empty() {
            return (0.0, 0.0);
        }
        let font_size = n.computed.inherited.font_size;
        let weight = n.computed.inherited.font_weight;
        let italic = n.computed.inherited.font_style != 0;
        let families = node_font_families(n);
        let font_variant_numeric = crate::text_extras::inherited_font_variant_numeric(node_ptr);
        let ws = n.computed.inherited.white_space;
        let nowrap = ws == 1;
        let pre = ws == 2;
        let max_lines = if nowrap { 1 } else { n.shared_line_limit.unwrap_or(n.computed.number_of_lines) };
        let (text, trailing_breaks) = strip_trailing_hard_breaks_for_ws(text, ws);
        if text.is_empty() && trailing_breaks > 0 {
            let line_h = single_line_height(metrics, styled_font_metrics, n);
            let lines = if max_lines > 0 {
                trailing_breaks.min(max_lines as usize)
            } else {
                trailing_breaks
            };
            return (0.0, (lines as f32) * line_h);
        }
        let break_all =
            n.computed.inherited.word_break == 1 || n.computed.inherited.overflow_wrap == 2;
        let keep_all = n.computed.inherited.word_break == 2;
        let line_h_override = n.computed.inherited.line_height;
        let letter_spacing = n.computed.inherited.letter_spacing;

        let mut measure_slice = |s: &str, eff_max_w: f32, ml: u8| -> (f32, f32) {
            let char_count = s.chars().count();
            let extra_w = if letter_spacing.abs() > 0.001 && char_count > 0 {
                (char_count as f32) * letter_spacing
            } else {
                0.0
            };
            if let Some(sm) = styled_measure {
                if !families.is_empty()
                    || font_variant_numeric != 0
                    || n.computed.inherited.word_break != 0
                {
                    let host_max_w = if eff_max_w.is_finite() && extra_w < 0.0 {
                        eff_max_w - extra_w
                    } else {
                        eff_max_w
                    };
                    if let Some((mut out_w, mut out_h)) = metrics.styled(sm, n, s, ml, host_max_w, font_variant_numeric) {
                        if extra_w.abs() > 0.001 && out_w > 0.0 {
                            out_w = (out_w + extra_w).max(0.0);
                            if eff_max_w.is_finite() {
                                out_w = out_w.min(eff_max_w);
                            }
                        }
                        if line_h_override > 0.0 && out_h > 0.0 {
                            let single_line_h = styled_font_metrics
                                .and_then(|fm| fm(host.ctx, families, font_size, weight, italic))
                                .or_else(|| host.query_font_metrics(font_size, weight))
                                .map(|m| m.normal_line_height.max(1.0))
                                .unwrap_or(out_h.max(1.0));
                            let mut lines = (out_h / single_line_h).round().max(1.0);
                            if ml > 0 {
                                lines = lines.min(ml as f32);
                            }
                            out_h = lines * line_h_override;
                        }
                        if out_w < eff_max_w {
                            let units = dpr * 64.0;
                            out_w = ((out_w * units).ceil() / units).min(eff_max_w);
                        }
                        return (out_w, out_h);
                    }
                }
            }
            if metrics.available() {
                let host_max_w = if eff_max_w.is_finite() && extra_w < 0.0 {
                    eff_max_w - extra_w
                } else {
                    eff_max_w
                };
                let (mut out_w, mut out_h) = metrics.measure(Some(n), s, font_size, weight, ml, host_max_w);
                if extra_w.abs() > 0.001 && out_w > 0.0 {
                    if eff_max_w.is_finite() && extra_w > 0.0 && out_w + extra_w > eff_max_w {
                        // Re-measure with width scaled down so host wrapping accounts for kerning expansion.
                        let scaled_w = eff_max_w * (out_w / (out_w + extra_w));
                        let (wrap_w, wrap_h) = metrics.measure(Some(n), s, font_size, weight, ml, scaled_w);
                        out_w = (wrap_w + extra_w).min(eff_max_w);
                        out_h = wrap_h.max(out_h);
                    } else {
                        out_w = (out_w + extra_w).max(0.0);
                        if eff_max_w.is_finite() {
                            out_w = out_w.min(eff_max_w);
                        }
                    }
                }
                if line_h_override > 0.0 && out_h > 0.0 {
                    let single_line_h = metrics.measure(Some(n), "Ag", font_size, weight, 1, f32::INFINITY).1.max(1.0);
                    let mut lines = (out_h / single_line_h).round().max(1.0);
                    if ml > 0 {
                        lines = lines.min(ml as f32);
                    }
                    out_h = lines * line_h_override;
                }
                // Blink rounds each shaped advance up to 1/64 of a device pixel
                // before the next flex or inline item starts. Keep constrained
                // widths intact when the host has filled the entire line.
                if out_w < eff_max_w {
                    let units = dpr * 64.0;
                    out_w = ((out_w * units).ceil() / units).min(eff_max_w);
                }
                (out_w, out_h)
            } else {
                // Deterministic fallback matching bake-text FixedBackend metrics
                let char_w = font_size * 0.6;
                let line_h = if line_h_override > 0.0 {
                    line_h_override
                } else {
                    (font_size * 1.25).ceil()
                };
                let mut total_lines = 0.0f32;
                let mut max_line_w = 0.0f32;
                for para in split_hard_breaks(s) {
                    let pc = para.chars().count();
                    let p_extra = if letter_spacing.abs() > 0.001 && pc > 0 {
                        (pc as f32) * letter_spacing
                    } else {
                        0.0
                    };
                    let pw = ((pc as f32) * char_w + p_extra).max(0.0);
                    if eff_max_w.is_finite() && pw > eff_max_w {
                        total_lines += (pw / eff_max_w).ceil().clamp(1.0, pc as f32);
                        max_line_w = max_line_w.max(eff_max_w);
                    } else {
                        total_lines += 1.0;
                        max_line_w = max_line_w.max(pw);
                    }
                }
                let lines = if ml > 0 {
                    total_lines.max(1.0).min(ml as f32)
                } else {
                    total_lines.max(1.0)
                };
                (max_line_w, lines * line_h)
            }
        };

        let mut narrow = false;
        let (w, mut h) = match width_mode {
            MeasureWidth::MaxContent => {
                let size = measure_slice(text, f32::INFINITY, max_lines);
                narrow_text::fits(n, size.0);
                size
            }
            MeasureWidth::Definite(v) => {
                if !narrow_text::keeps_words_whole(n) {
                    measure_slice(text, if nowrap { f32::INFINITY } else { v }, max_lines)
                } else if v <= 0.0 {
                    if is_flex_text(n) {
                        n.narrow_below.set(min_content_width(text, false, keep_all, &mut measure_slice));
                    }
                    narrow = true;
                    (0.0, 0.0)
                } else if max_lines == 1 {
                    // One line is as high cut as whole, so its full width tells. The cut is the core's too: a
                    // host may first break the line where Chromium does not, as Core Text does after a slash.
                    let (whole, line_h) = measure_slice(text, f32::INFINITY, 1);
                    if narrow_text::is_narrow(v, whole, dpr) {
                        let widest = min_content_width(text, false, keep_all, &mut measure_slice);
                        n.narrow_below.set(widest);
                        narrow = narrow_text::is_narrow(v, widest, dpr);
                    } else {
                        narrow_text::fits(n, v);
                    }
                    (whole.min(v), line_h)
                } else {
                    let size = measure_slice(text, v, max_lines);
                    let one_line = if line_h_override > 0.0 {
                        line_h_override
                    } else {
                        measure_slice("Ag", f32::INFINITY, 1).1
                    };
                    // One line that is not cut holds the whole text, so every word fits.
                    if size.1 > one_line * 1.5 {
                        let widest = min_content_width(text, false, keep_all, &mut measure_slice);
                        n.narrow_below.set(widest);
                        narrow = narrow_text::is_narrow(v, widest, dpr);
                    } else {
                        narrow_text::fits(n, v);
                    }
                    size
                }
            }
            MeasureWidth::MinContent => {
                if nowrap || pre {
                    measure_slice(text, f32::INFINITY, max_lines)
                } else {
                    let tokens = min_content_tokens(text, break_all, keep_all);
                    if tokens.is_empty() {
                        measure_slice(text, f32::INFINITY, max_lines)
                    } else if tokens.len() == 1 {
                        measure_slice(tokens[0], f32::INFINITY, max_lines)
                    } else {
                        let min_w = widest_token(tokens, &mut measure_slice);
                        let (_, mh) = measure_slice(text, min_w.max(1.0), max_lines);
                        (min_w, mh)
                    }
                }
            }
        };
        if narrow && let MeasureWidth::Definite(v) = width_mode {
            let width = MeasureWidth::Definite(narrow_text::line_width(n, v.max(0.0)));
            return narrow_text::layout(node_ptr, width, metrics, styled_measure, styled_font_metrics);
        }
        if trailing_breaks > 1 {
            let line_h = single_line_height(metrics, styled_font_metrics, n);
            h += ((trailing_breaks - 1) as f32) * line_h;
            if max_lines > 0 {
                h = h.min((max_lines as f32) * line_h);
            }
        }
        (w, h)
    }
}

/// The width of the widest piece of `text` that no line breaks: its min-content width. `measure` takes a text,
/// a width and a line limit.
fn min_content_width(
    text: &str, break_all: bool, keep_all: bool, measure: &mut impl FnMut(&str, f32, u8) -> (f32, f32),
) -> f32 {
    widest_token(min_content_tokens(text, break_all, keep_all), measure)
}

/// Measures up to the 8 longest tokens by approximate width weight, so min-content stays O(1) even for large
/// paragraphs.
fn widest_token(mut tokens: Vec<&str>, measure: &mut impl FnMut(&str, f32, u8) -> (f32, f32)) -> f32 {
    tokens.sort_unstable_by(|a, b| {
        min_content_token_weight(b).cmp(&min_content_token_weight(a)).then_with(|| b.cmp(a))
    });
    tokens.dedup();
    tokens.iter().take(8).map(|token| measure(token, f32::INFINITY, 1).0).fold(0.0, f32::max)
}

impl<H: NativeHostConfig> Doc<H> {
    // A left/top positioned leaf that fits inside its containing block cannot
    // move siblings or grow scroll overflow. Only its shrink-to-fit width changes.
    pub(super) unsafe fn absolute_text_width(&mut self, node: *mut Node) -> Option<f32> {
        let n = &*node;
        let c = &n.computed;
        if c.position != POSITION_ABSOLUTE || n.kind != Tag::Text || !n.view_attached
            || n.dirty != 0 || self.layout_dirty() || !n.children.is_empty()
            || n.applied.view_kind != Some(VIEW_KIND_TEXT) || n.text.as_deref()?.is_empty()
            || !matches!(c.left, Dim::Point(_)) || !matches!(c.top, Dim::Point(_))
            || c.right != Dim::Auto || n.paragraph.is_some() || c.bottom != Dim::Auto || c.width != Dim::Auto
            || c.min_width != Dim::Auto || c.max_width != Dim::Auto || c.aspect_ratio != AspectRatio::Auto
            || c.height != Dim::Auto || c.min_height != Dim::Auto || c.max_height != Dim::Auto
            || c.margin_right != Dim::Point(0.) || !c.transform.is_identity() || is_flex_text(n)
            || c.number_of_lines != 0 || c.inherited.letter_spacing != 0. || c.inherited.direction != 0
            || n.shared_line_limit.is_some() || self.overlays.is_open(node)
            || n.css_computed.as_ref().is_some_and(|s| !s.c1.anchor_name.is_empty() || s.c1.anchors.is_some())
        {
            return None;
        }
        let parent = n.parent.as_ref()?;
        if containing_block_of(node, c.position) != n.parent || parent.computed.display == DISPLAY_GRID {
            return None;
        }
        let frame = n.applied.frame?;
        let limit = parent.applied.frame?.w - parent.computed.border_width_right - frame.x;
        let (styled, fonts) = (self.styled_measure, self.styled_font_metrics);
        let content = measurer(&mut self.measurement(), styled, fonts, &RefCell::default())(
            node, MeasureWidth::MaxContent,
        );
        let (width, height) = self.layout.border_box(n.layout_id, content);
        (frame.x >= 0. && frame.w.max(width) <= limit && height == frame.h).then_some(width)
    }
}
