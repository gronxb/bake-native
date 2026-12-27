use super::letter_spacing::spaced_size;
use super::measurement::Measurement;
use super::text_breaks::{split_hard_breaks, strip_trailing_hard_breaks_for_ws};
use super::*;
use crate::layout::is_min_content_wide;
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
    if let Some(m) = metrics.font_metrics(styled_font_metrics, node) {
        return m.normal_line_height.max(1.0);
    }
    if metrics.available() {
        return metrics.measure(Some(node), "Ag", font.font_size, font.font_weight, 1, f32::INFINITY).1.max(1.0);
    }
    (font.font_size * 1.25).ceil()
}

/// What the host needs to measure text in the font of `n`. A layout and an update without one ask through it, so both get
/// the same width for a word.
struct HostText<'a> {
    n: &'a Node,
    families: &'a [String],
    numeric: u8,
    styled_measure: Option<StyledMeasureFn>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
}

impl<'a> HostText<'a> {
    unsafe fn new(
        n: &'a Node, styled_measure: Option<StyledMeasureFn>, styled_font_metrics: Option<StyledFontMetricsFn>,
    ) -> Self {
        let numeric = crate::text_extras::inherited_font_variant_numeric(n);
        Self { n, families: node_font_families(n), numeric, styled_measure, styled_font_metrics }
    }

    /// The size of `s` in a room of `eff_max_w`, on `ml` lines at most, with the letter spacing. Without a `line-height`
    /// (`line_h_override` is 0) no line is counted, so the host is not asked for the font.
    unsafe fn measure<H: NativeHostConfig>(
        &self, metrics: &mut Measurement<'_, H>, s: &str, eff_max_w: f32, ml: u8, line_h_override: f32,
    ) -> (f32, f32) {
        let (n, dpr) = (self.n, metrics.dpr);
        let font = &n.computed.inherited;
        let (font_size, weight, letter_spacing) = (font.font_size, font.font_weight, font.letter_spacing);
        if let Some(sm) = self.styled_measure {
            if !self.families.is_empty()
                || self.numeric != 0
                || n.computed.inherited.word_break != 0
            {
                let styled = spaced_size(s, letter_spacing, ml, eff_max_w, dpr, |room| {
                    metrics.styled(sm, n, s, ml, room, self.numeric)
                });
                if let Some((mut out_w, mut out_h)) = styled {
                    if line_h_override > 0.0 && out_h > 0.0 {
                        let single_line_h = metrics
                            .font_metrics(self.styled_font_metrics, n)
                            .map(|m| m.normal_line_height.max(1.0))
                            .unwrap_or(out_h.max(1.0));
                        let mut lines = (out_h / single_line_h).round().max(1.0);
                        if ml > 0 {
                            lines = lines.min(ml as f32);
                        }
                        out_h = lines * line_h_override;
                    }
                    if out_w < eff_max_w {
                        out_w = (bake_text::snapped_width(out_w.into(), dpr.into()) as f32).min(eff_max_w);
                    }
                    return (out_w, out_h);
                }
            }
        }
        if metrics.available() {
            let (mut out_w, mut out_h) = spaced_size(s, letter_spacing, ml, eff_max_w, dpr, |room| {
                Some(metrics.measure(Some(n), s, font_size, weight, ml, room))
            })
            .unwrap_or_default();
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
                out_w = (bake_text::snapped_width(out_w.into(), dpr.into()) as f32).min(eff_max_w);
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
    }
}

/// Whether a word of the text that `n` has now is wider than `width`, for a text that got no layout. It is the rule of a
/// layout, and asks only for the words that could be too wide.
pub(super) unsafe fn has_wide_word<H: NativeHostConfig>(
    n: &Node, width: f32, metrics: &mut Measurement<'_, H>, styled_measure: Option<StyledMeasureFn>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
) -> bool {
    let host_text = HostText::new(n, styled_measure, styled_font_metrics);
    let measure = |metrics: &mut Measurement<'_, H>, word: &str, room: f32, lines: u8| {
        host_text.measure(metrics, word, room, lines, 0.0)
    };
    narrow_text::settle(n, &text::laid_out_text(n), width, metrics, styled_measure, &measure)
}

pub(super) unsafe fn measurer<'a, H: NativeHostConfig + 'a>(
    metrics: &'a mut Measurement<'_, H>,
    styled_measure: Option<StyledMeasureFn>,
    styled_font_metrics: Option<StyledFontMetricsFn>,
    text_items: &'a RefCell<Vec<*mut Node>>,
) -> impl FnMut(*mut Node, MeasureWidth) -> (f32, f32) + 'a {
    let dpr = metrics.dpr;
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
                    // Chromium lays the text of a field out in at least 1px (`docs/design/narrow-text/widths.html`).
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
        let laid_out = text::laid_out_text(n);
        let text = laid_out.as_ref();
        if text.is_empty() {
            return (0.0, 0.0);
        }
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
        let word_break = bake_text::WordBreak::from_code(n.computed.inherited.word_break);
        let anywhere = n.computed.inherited.overflow_wrap == 2;
        let letter_spacing = n.computed.inherited.letter_spacing;

        let host_text = HostText::new(n, styled_measure, styled_font_metrics);
        let measure_lines = |metrics: &mut Measurement<'_, H>, s: &str, eff_max_w: f32, ml: u8, line_h_override: f32| {
            host_text.measure(metrics, s, eff_max_w, ml, line_h_override)
        };
        let line_height = n.computed.inherited.line_height;
        let measure_slice = |metrics: &mut Measurement<'_, H>, s: &str, eff_max_w: f32, ml: u8| {
            measure_lines(metrics, s, eff_max_w, ml, line_height)
        };
        // Only its width counts, so no line is counted.
        let measure_word = |metrics: &mut Measurement<'_, H>, s: &str, eff_max_w: f32, ml: u8| {
            measure_lines(metrics, s, eff_max_w, ml, 0.0)
        };

        let mut narrow = false;
        let (w, mut h) = match width_mode {
            MeasureWidth::MaxContent => {
                let size = measure_slice(metrics, text, f32::INFINITY, max_lines);
                narrow_text::fits(n, size.0);
                size
            }
            MeasureWidth::Definite(v) => {
                narrow_text::prepare(n, text, metrics, styled_measure);
                if !narrow_text::keeps_words_whole(n) {
                    measure_slice(metrics, text, if nowrap { f32::INFINITY } else { v }, max_lines)
                } else if v <= 0.0 {
                    if is_flex_text(n) {
                        let words = min_content_tokens(text, word_break);
                        n.narrow_below.set(widest_token(words, &mut |s, w, l| measure_slice(metrics, s, w, l)));
                    }
                    narrow = true;
                    (0.0, 0.0)
                } else if max_lines == 1 {
                    // One line is as high cut as whole, so its full width tells. The cut is the core's too: a
                    // host may first break the line where Chromium does not, as Core Text does after a slash.
                    let (whole, line_h) = measure_slice(metrics, text, f32::INFINITY, 1);
                    if narrow_text::is_narrow(v, whole, dpr) {
                        narrow = narrow_text::settle(n, text, v, metrics, styled_measure, &measure_word);
                    } else {
                        narrow_text::fits(n, v);
                    }
                    (whole.min(v), line_h)
                } else {
                    let size = measure_slice(metrics, text, v, max_lines);
                    let one_line = if line_height > 0.0 {
                        line_height
                    } else {
                        metrics.widest_letter(n, styled_measure).1
                    };
                    // One line that is not cut holds the whole text, so every word fits.
                    if size.1 > one_line * 1.5 {
                        narrow = narrow_text::settle(n, text, v, metrics, styled_measure, &measure_word);
                    } else {
                        narrow_text::fits(n, v);
                    }
                    size
                }
            }
            MeasureWidth::MinContent => {
                if nowrap || pre {
                    measure_slice(metrics, text, f32::INFINITY, max_lines)
                } else {
                    let tokens = if anywhere { each_character(text) } else { min_content_tokens(text, word_break) };
                    if tokens.is_empty() {
                        measure_slice(metrics, text, f32::INFINITY, max_lines)
                    } else if tokens.len() == 1 {
                        measure_slice(metrics, tokens[0], f32::INFINITY, max_lines)
                    } else {
                        let min_w = widest_token(tokens, &mut |s, w, l| measure_slice(metrics, s, w, l));
                        let (_, mh) = measure_slice(metrics, text, min_w.max(1.0), max_lines);
                        (min_w, mh)
                    }
                }
            }
        };
        // Without spacing the host measured the letters that it draws, and finds these lines by itself. With it, the
        // whole lines were measured first, so this is an answer of the cache. In a box without width nothing was measured.
        if H::BREAKS_LINES && width_mode != MeasureWidth::MinContent {
            let spaced = letter_spacing.abs() > 0.001 && !matches!(width_mode, MeasureWidth::Definite(v) if v <= 0.0);
            let whole = if spaced { measure_lines(metrics, text, f32::INFINITY, max_lines, 0.0).0 } else { f32::INFINITY };
            n.unbroken_from.set(whole);
        }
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

/// The width of the widest token, for `min-content` only: an estimate. Whether a word sticks out of its box is not one, see
/// `narrow_text::settle`. Measures up to the 8 longest ones by approximate width weight, so min-content stays
/// O(1) even for large paragraphs. `measure` takes a text, a width and a line limit.
pub(super) fn widest_token(mut tokens: Vec<&str>, measure: &mut impl FnMut(&str, f32, u8) -> (f32, f32)) -> f32 {
    tokens.sort_unstable_by(|a, b| {
        min_content_token_weight(b).cmp(&min_content_token_weight(a)).then_with(|| b.cmp(a))
    });
    tokens.dedup();
    tokens.iter().take(8).map(|token| measure(token, f32::INFINITY, 1).0).fold(0.0, f32::max)
}

impl<H: NativeHostConfig> Doc<H> {
    // A left/top positioned leaf that fits inside its containing block cannot
    // move siblings or grow scroll overflow. Only its shrink-to-fit width changes,
    // which is the one of its whole text and not that of `min-content`.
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
            || is_min_content_wide(n.css_computed.as_deref())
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
