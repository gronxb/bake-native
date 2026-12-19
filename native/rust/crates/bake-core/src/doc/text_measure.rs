use super::*;
use std::cell::RefCell;

/// Splits text into hard-break paragraphs on `\r\n`, `\n`, or standalone `\r`,
/// honoring CSS Text 3 §4.1.3 trailing-break semantics (`"a\n"` -> 1 line, `"a\n\n"` -> 2 lines).
fn split_hard_breaks(s: &str) -> impl Iterator<Item = &str> {
    let mut rest = Some(s);
    std::iter::from_fn(move || {
        let cur = rest?;
        if let Some(pos) = cur.find(['\n', '\r']) {
            let line = &cur[..pos];
            let next_start =
                if cur.as_bytes()[pos] == b'\r' && cur.as_bytes().get(pos + 1) == Some(&b'\n') {
                    pos + 2
                } else {
                    pos + 1
                };
            rest = if next_start < cur.len() { Some(&cur[next_start..]) } else { None };
            Some(line)
        } else {
            rest = None;
            Some(cur)
        }
    })
}

/// Strips trailing hard line breaks (`\r\n`, `\n`, or `\r`) from `s`, returning
/// `(prefix_without_trailing_breaks, trailing_break_count)`.
///
/// CSS Text 3 §4.1.3 / Blink: a forced line break terminates its current line and opens a
/// pending next line that is NOT materialized at the end of a block unless followed by more
/// content or another break. Separating trailing breaks ensures every host text measurer
/// (`bake-text`, GPUI, Android `StaticLayout`, iOS `CoreText`, and the fallback) agrees on
/// `"Hello\n"` = 1 line, `"Hello\n\n"` = 2 lines, and `"\n"` = 1 line.
pub(crate) fn strip_trailing_hard_breaks(s: &str) -> (&str, usize) {
    let bytes = s.as_bytes();
    let mut end = bytes.len();
    let mut count = 0usize;
    while end > 0 {
        if bytes[end - 1] == b'\n' {
            end -= 1;
            if end > 0 && bytes[end - 1] == b'\r' {
                end -= 1;
            }
            count += 1;
        } else if bytes[end - 1] == b'\r' {
            end -= 1;
            count += 1;
        } else {
            break;
        }
    }
    (&s[..end], count)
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

// One cache per layout pass. The callback borrows only the measured items, leaving
// the document free to update the layout tree between passes.
pub(super) unsafe fn measurer(
    host: HostCallbacks,
    styled_measure: Option<StyledMeasureFn>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
    dpr: f32,
    text_items: &RefCell<Vec<*mut Node>>,
) -> impl FnMut(*mut Node, MeasureWidth) -> (f32, f32) + '_ {
    let mut single_line_cache: Vec<((u32, u16), f32)> = Vec::new();
    move |node_ptr, width_mode| {
        let n = &*node_ptr;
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
                let Some(measure_fn) = host.measure_text else {
                    let lh = if n.computed.inherited.line_height > 0.0 {
                        n.computed.inherited.line_height
                    } else {
                        (fs * 1.25).round().max(16.0)
                    };
                    let w = if n.computed.field_sizing_content {
                        let content = if !ctrl.value.is_empty() { ctrl.value.as_str() } else { ctrl.placeholder.as_str() };
                        content.chars().count() as f32 * fs * 0.6
                    } else {
                        0.0
                    };
                    return (w, lh);
                };
                let (mut _sw, mut one_h) = (0.0f32, 0.0f32);
                let sample = "Ag";
                measure_fn(host.ctx, sample.as_ptr(), sample.len(), fs, weight, 1, f32::INFINITY, &mut _sw, &mut one_h);
                let line_h = if n.computed.inherited.line_height > 0.0 {
                    n.computed.inherited.line_height
                } else {
                    one_h
                };
                if n.computed.field_sizing_content {
                    let content = if !ctrl.value.is_empty() { ctrl.value.as_str() } else { ctrl.placeholder.as_str() };
                    if content.is_empty() {
                        return (0.0, line_h);
                    }
                    let (mut cw, mut _ch) = (0.0f32, 0.0f32);
                    measure_fn(host.ctx, content.as_ptr(), content.len(), fs, weight, 1, f32::INFINITY, &mut cw, &mut _ch);
                    return ((cw * dpr).ceil() / dpr, line_h);
                }
                return (0.0, one_h);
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
                    MeasureWidth::Definite(w) => w.max(1.0),
                    MeasureWidth::MinContent => 1.0,
                    MeasureWidth::MaxContent => f32::INFINITY,
                };
                let Some(measure_fn) = host.measure_text else {
                    let line_h = if n.computed.inherited.line_height > 0.0 {
                        n.computed.inherited.line_height
                    } else {
                        (fs * 1.25).round().max(16.0)
                    };
                    let lines = content.split('\n').count().max(1) as f32;
                    return (0.0, lines * line_h);
                };
                let (mut _sw, mut one_h) = (0.0f32, 0.0f32);
                let sample = "Ag";
                measure_fn(host.ctx, sample.as_ptr(), sample.len(), fs, weight, 1, f32::INFINITY, &mut _sw, &mut one_h);
                let line_h = if n.computed.inherited.line_height > 0.0 {
                    n.computed.inherited.line_height
                } else {
                    one_h
                };
                if content.is_empty() {
                    return (0.0, line_h);
                }
                let (mut tw, mut th) = (0.0f32, 0.0f32);
                measure_fn(host.ctx, content.as_ptr(), content.len(), fs, weight, 0, max_w, &mut tw, &mut th);
                let lines = if one_h > 0.0 { (th / one_h).round().max(1.0) } else { 1.0 };
                return ((tw * dpr).ceil() / dpr, lines * line_h);
            }
        }
        if let Some(c) = &n.control {
            if let Some(size) = super::picker::measure(n, c.kind, host, dpr) {
                return size;
            }
        }
        let resolve_single_line_h = |node: &Node,
                                     ptr: *const Node,
                                     cache: &mut Vec<((u32, u16), f32)>|
         -> f32 {
            if node.computed.inherited.line_height > 0.0 {
                return node.computed.inherited.line_height;
            }
            if let Some(m) = host.query_node_font_metrics(styled_font_metrics, ptr) {
                return m.normal_line_height.max(1.0);
            }
            let fs = node.computed.inherited.font_size;
            let wt = node.computed.inherited.font_weight;
            if let Some(measure_fn) = host.measure_text {
                let key = (fs.to_bits(), wt);
                if let Some(&(_, cached)) = cache.iter().find(|&&(k, _)| k == key) {
                    return cached;
                }
                let (mut _sw, mut sh) = (0.0f32, 0.0f32);
                let sample = b"Ag";
                measure_fn(host.ctx, sample.as_ptr(), sample.len(), fs, wt, 1, f32::INFINITY, &mut _sw, &mut sh);
                let sh = sh.max(1.0);
                cache.push((key, sh));
                return sh;
            }
            (fs * 1.25).ceil()
        };
        if n.kind == Tag::Br {
            return (0.0, resolve_single_line_h(n, node_ptr, &mut single_line_cache));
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
        let max_lines = if nowrap { 1 } else { n.computed.number_of_lines };
        let (text, trailing_breaks) = if matches!(ws, 2 | 3 | 4) {
            strip_trailing_hard_breaks(text)
        } else {
            (text, 0)
        };
        if text.is_empty() && trailing_breaks > 0 {
            let line_h = resolve_single_line_h(n, node_ptr, &mut single_line_cache);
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
                    let host_max_w = if eff_max_w.is_finite() && eff_max_w > 0.0 && extra_w < 0.0 {
                        eff_max_w - extra_w
                    } else {
                        eff_max_w
                    };
                    if let Some((mut out_w, mut out_h)) = sm(
                        host.ctx,
                        families,
                        s,
                        font_size,
                        weight,
                        italic,
                        ml,
                        host_max_w,
                        n.computed.inherited.word_break,
                        font_variant_numeric,
                    ) {
                        if extra_w.abs() > 0.001 && out_w > 0.0 {
                            out_w = (out_w + extra_w).max(0.0);
                            if eff_max_w.is_finite() && eff_max_w > 0.0 {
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
            if let Some(measure_fn) = host.measure_text {
                let mut out_w = 0.0f32;
                let mut out_h = 0.0f32;
                let host_max_w = if eff_max_w.is_finite() && eff_max_w > 0.0 && extra_w < 0.0 {
                    eff_max_w - extra_w
                } else {
                    eff_max_w
                };
                measure_fn(
                    host.ctx,
                    s.as_ptr(),
                    s.len(),
                    font_size,
                    weight,
                    ml,
                    host_max_w,
                    &mut out_w,
                    &mut out_h,
                );
                if extra_w.abs() > 0.001 && out_w > 0.0 {
                    if eff_max_w.is_finite() && eff_max_w > 0.0 && extra_w > 0.0 && out_w + extra_w > eff_max_w {
                        // Re-measure with width scaled down so host wrapping accounts for kerning expansion.
                        let scaled_w = (eff_max_w * (out_w / (out_w + extra_w))).max(1.0);
                        let mut wrap_w = 0.0f32;
                        let mut wrap_h = 0.0f32;
                        measure_fn(
                            host.ctx,
                            s.as_ptr(),
                            s.len(),
                            font_size,
                            weight,
                            ml,
                            scaled_w,
                            &mut wrap_w,
                            &mut wrap_h,
                        );
                        out_w = (wrap_w + extra_w).min(eff_max_w);
                        out_h = wrap_h.max(out_h);
                    } else {
                        out_w = (out_w + extra_w).max(0.0);
                        if eff_max_w.is_finite() && eff_max_w > 0.0 {
                            out_w = out_w.min(eff_max_w);
                        }
                    }
                }
                if line_h_override > 0.0 && out_h > 0.0 {
                    let key = (font_size.to_bits(), weight);
                    let single_line_h = if let Some(&(_, cached)) =
                        single_line_cache.iter().find(|&&(k, _)| k == key)
                    {
                        cached
                    } else {
                        let mut sample_w = 0.0f32;
                        let mut sample_h = 0.0f32;
                        let sample = b"Ag";
                        measure_fn(
                            host.ctx,
                            sample.as_ptr(),
                            sample.len(),
                            font_size,
                            weight,
                            1,
                            f32::INFINITY,
                            &mut sample_w,
                            &mut sample_h,
                        );
                        let sh = sample_h.max(1.0);
                        single_line_cache.push((key, sh));
                        sh
                    };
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
                    if eff_max_w.is_finite() && eff_max_w > 0.0 && pw > eff_max_w {
                        total_lines += (pw / eff_max_w).ceil().max(1.0);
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

        let (w, mut h) = match width_mode {
            MeasureWidth::MaxContent => measure_slice(text, f32::INFINITY, max_lines),
            MeasureWidth::Definite(v) => {
                let eff_max_w = if nowrap { f32::INFINITY } else { v };
                measure_slice(text, eff_max_w, max_lines)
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
                        // Measure up to the 8 longest candidate words by approximate width weight to keep
                        // min-content O(1) even for large paragraphs.
                        let mut cands = tokens;
                        cands.sort_unstable_by(|a, b| {
                            min_content_token_weight(b)
                                .cmp(&min_content_token_weight(a))
                                .then_with(|| b.cmp(a))
                        });
                        cands.dedup();
                        let mut min_w = 0.0f32;
                        for tok in cands.iter().take(8) {
                            let (tw, _) = measure_slice(tok, f32::INFINITY, 1);
                            if tw > min_w {
                                min_w = tw;
                            }
                        }
                        let (_, mh) = measure_slice(text, min_w.max(1.0), max_lines);
                        (min_w, mh)
                    }
                }
            }
        };
        if trailing_breaks > 1 {
            let line_h = resolve_single_line_h(n, node_ptr, &mut single_line_cache);
            h += ((trailing_breaks - 1) as f32) * line_h;
            if max_lines > 0 {
                h = h.min((max_lines as f32) * line_h);
            }
        }
        (w, h)
    }
}

impl HostCallbacks {
    /// The host's metrics for the font at `font_size` / `weight` ([`HostCallbacks::font_metrics`]).
    pub(crate) fn query_font_metrics(&self, font_size: f32, weight: u16) -> Option<HostFontMetrics> {
        let f = self.font_metrics?;
        let (mut ascent, mut descent, mut normal) = (0.0f32, 0.0f32, 0.0f32);
        // SAFETY: the host callback writes three floats through valid pointers.
        let ok = unsafe { f(self.ctx, font_size, weight, &mut ascent, &mut descent, &mut normal) } != 0;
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
            .and_then(|fm| fm(self.ctx, families, i.font_size, i.font_weight, i.font_style != 0))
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
        let line_h = if i.line_height > 0.0 { i.line_height } else { m.normal_line_height };
        Some((m, line_h))
    }
}

impl Doc {
    /// Measure a text string using the installed host `measure_text` callback (with deterministic fallback).
    /// The host's metrics for the font at `font_size` / `weight` ([`HostCallbacks::font_metrics`]).
    pub fn font_metrics(&self, font_size: f32, weight: u16) -> Option<HostFontMetrics> {
        self.host.query_font_metrics(font_size, weight)
    }

    /// `node`'s font metrics and the height of its line boxes (its `line-height`, or the
    /// font's `normal`). Consults [`Doc::styled_font_metrics`] with the node's CSS `font-family`
    /// list before falling back to [`HostCallbacks::font_metrics`].
    ///
    /// # Safety
    /// `node` and its ancestors must be live.
    pub unsafe fn line_font(&self, node: *const Node) -> Option<(HostFontMetrics, f32)> {
        self.host.query_line_font(self.styled_font_metrics, node)
    }

    pub unsafe fn measure_text_raw(
        &self,
        text: &str,
        font_size: f32,
        weight: u16,
        max_lines: u8,
        max_w: f32,
    ) -> (f32, f32) {
        if let Some(measure_fn) = self.host.measure_text {
            let mut out_w = 0.0f32;
            let mut out_h = 0.0f32;
            measure_fn(
                self.host.ctx,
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
    pub unsafe fn measure_font_text(&self, families: &str, italic: bool, text: &str, font_size: f32, weight: u16) -> f32 {
        if let (Some(measure), Some(families)) = (self.styled_measure, bake_css::parse_font_family_list(families.trim())) {
            if let Some((w, _)) = measure(self.host.ctx, &families, text, font_size, weight, italic, 1, f32::INFINITY, 0, 0) {
                return w;
            }
        }
        self.measure_text_raw(text, font_size, weight, 1, f32::INFINITY).0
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
        &self,
        node: *mut Node,
        measure: &mut impl FnMut(*mut Node, MeasureWidth) -> (f32, f32),
    ) -> [f32; 4] {
        let c = &(*node).computed;
        let lid = (*node).layout_id;
        let f = self.layout.frame(lid);
        let pad = self.layout.content_insets(lid);
        let (cw, ch) = ((f.w - pad[1] - pad[3]).max(0.0), (f.h - pad[0] - pad[2]).max(0.0));
        let row = matches!(c.flex_direction, 0 | 2);
        let stretch = c.align_items == 0;
        let iw = if !row && stretch {
            cw
        } else {
            let max = measure(node, MeasureWidth::MaxContent).0;
            if max <= cw { max } else { measure(node, MeasureWidth::MinContent).0.max(cw) }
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
    pub(super) unsafe fn select_label_insets(&self, node: *mut Node) -> [f32; 4] {
        let mut insets = self.layout.content_insets((*node).layout_id);
        let h = self.layout.frame((*node).layout_id).h;
        let i = &(*node).computed.inherited;
        let line_h = match self.line_font(node) {
            Some((_, line_h)) => line_h,
            None if i.line_height > 0.0 => i.line_height,
            None => self.measure_text_raw("Ag", i.font_size, i.font_weight, 1, f32::INFINITY).1,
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
                let (_, area) = self.measure_text_raw("Ag", fs, c.inherited.font_weight, 1, f32::INFINITY);
                (area, if c.inherited.line_height > 0.0 { c.inherited.line_height } else { area })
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_trailing_hard_breaks_and_split_match_css_text_3() {
        assert_eq!(strip_trailing_hard_breaks(""), ("", 0));
        assert_eq!(strip_trailing_hard_breaks("Hello"), ("Hello", 0));
        assert_eq!(strip_trailing_hard_breaks("a\nb"), ("a\nb", 0));
        assert_eq!(strip_trailing_hard_breaks("Hello\n"), ("Hello", 1));
        assert_eq!(strip_trailing_hard_breaks("Hello\n\n"), ("Hello", 2));
        assert_eq!(strip_trailing_hard_breaks("Hello\r\n\r\n"), ("Hello", 2));
        assert_eq!(strip_trailing_hard_breaks("Hello\r"), ("Hello", 1));
        assert_eq!(strip_trailing_hard_breaks("\n"), ("", 1));
        assert_eq!(strip_trailing_hard_breaks("\n\n"), ("", 2));

        let split = |s| split_hard_breaks(s).collect::<Vec<_>>();
        assert_eq!(split("Hello"), vec!["Hello"]);
        assert_eq!(split("Hello\n"), vec!["Hello"]);
        assert_eq!(split("Hello\n\n"), vec!["Hello", ""]);
        assert_eq!(split("a\nb\nc"), vec!["a", "b", "c"]);
        assert_eq!(split("a\r\nb\rc"), vec!["a", "b", "c"]);
        assert_eq!(split("\n"), vec![""]);
        assert_eq!(split("\n\n"), vec!["", ""]);
    }
}
