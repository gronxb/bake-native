//! How many lines a node's text takes, for the layout dump only. The numbers are the core's own line
//! breaking. A host that breaks lines itself can draw another number. Where it knows that number, it adds
//! it as `drawnLines`, and the parity judge compares the two.
use super::*;

pub(super) enum LineCount {
    Lines(u32),
    /// The node has no text of its own: decided from what the node is, never from a missing value.
    NotText,
    /// An inline box that a clamp left on no line of its paragraph.
    NoLine,
    /// The node has text and it could not be measured.
    Failed(&'static str),
}

/// What a text field shows, and which of the two it is: its value, else its placeholder.
pub(super) fn shown_field(n: &Node) -> Option<(&'static str, &str)> {
    if n.kind != Tag::TextInput || n.effective_view_kind() == VIEW_KIND_CONTROL {
        return None;
    }
    Some(match &n.control {
        Some(c) if !c.value.is_empty() => ("value", c.value.as_str()),
        Some(c) if !c.placeholder.is_empty() => ("placeholder", c.placeholder.as_str()),
        _ => ("none", ""),
    })
}

/// Text directly in `n`, not in an element inside it (`ownText` of the web dump).
unsafe fn has_own_text(n: &Node) -> bool {
    let shown = |t: &Option<Box<str>>| t.as_deref().is_some_and(|t| !t.trim().is_empty());
    shown(&n.text)
        || n.children.iter().any(|&c| {
            !c.is_null() && !(*c).removed && !(*c).is_generated() && is_text_run(&*c) && shown(&(*c).text)
        })
}

/// The text run that holds the whole text of `n`. It is an item in `n`, with a box and lines of its own.
unsafe fn only_run(n: &Node) -> Option<&Node> {
    let shown = |c: &&Node| !c.removed && is_text_run(c) && c.text.as_deref().is_some_and(|t| !t.trim().is_empty());
    let mut runs = n.children.iter().filter(|c| !c.is_null()).map(|&c| &*c).filter(shown);
    let run = runs.next()?;
    runs.next().is_none().then_some(run)
}

fn paragraph_lines(paragraph: &inline_text::ParagraphState, bottom: f64) -> LineCount {
    match paragraph.line_count(bottom) {
        Some(count) => LineCount::Lines(count as u32),
        None => LineCount::Failed("paragraph without layout"),
    }
}

/// The lowest line middle a clipping paragraph shows, from its content box top.
fn clip_bottom(p: &Node, inset_top: f32, h: f32) -> f64 {
    if p.computed.overflow_y == 0 { f64::INFINITY } else { f64::from(h - inset_top) }
}

impl DocCore {
    /// `text`: the node's folded text, empty for a node that has element children or is no text.
    pub(super) unsafe fn line_count(&self, ptr: *mut Node, text: &str, w: f32, h: f32) -> LineCount {
        let n = &*ptr;
        // An inline box: its lines are in the paragraph around it, whatever its own layout says.
        let mut up = n.parent;
        while !up.is_null() && (*up).kind == Tag::Text {
            let p = &*up;
            let bottom = clip_bottom(
                p,
                self.layout.content_insets(p.layout_id)[0],
                p.applied.frame.unwrap_or_default().h,
            );
            if let Some(count) = p.paragraph.as_ref().and_then(|s| s.child_line_count(ptr, bottom)) {
                return if has_own_text(n) { count } else { LineCount::NotText };
            }
            up = p.parent;
        }
        if let Some(paragraph) = &n.paragraph {
            if !has_own_text(n) {
                return LineCount::NotText;
            }
            let bottom = clip_bottom(n, self.layout.content_insets(n.layout_id)[0], h);
            return paragraph_lines(paragraph, bottom);
        }
        let run = if text.trim().is_empty() { None } else { only_run(n) };
        let Some(run) = run else {
            return self.text_line_count(n, text, w, h);
        };
        // The item can stick out of `n`, and its lines break at its own width.
        let item = run.applied.frame.unwrap_or_default();
        if let Some(paragraph) = &run.paragraph {
            let top = item.y + self.layout.content_insets(run.layout_id)[0];
            return paragraph_lines(paragraph, clip_bottom(n, top, h));
        }
        let [_, right, _, left] = self.layout.content_insets(n.layout_id);
        self.text_line_count(n, text, w.max(item.w + left + right), h)
    }

    /// The lines laid out for one text drawn on its own: a text run or generated content beside others.
    ///
    /// # Safety
    /// `text` must be a live node of this document.
    pub unsafe fn text_lines(&self, text: *mut Node) -> Option<u32> {
        let n = &*text;
        let frame = n.applied.frame?;
        match self.line_count(text, n.text.as_deref().unwrap_or(""), frame.w, frame.h) {
            LineCount::Lines(lines) => Some(lines),
            _ => None,
        }
    }

    /// The lines of a field's shown text at its content width. A single-line field has one. The
    /// empty line after a final line break is a line of a field, unlike in a paragraph.
    pub(super) unsafe fn field_line_count(&self, n: &Node, shown: &str, w: f32) -> LineCount {
        if shown.is_empty() {
            return LineCount::NotText;
        }
        if n.effective_view_kind() != VIEW_KIND_TEXTAREA {
            return LineCount::Lines(1);
        }
        let insets = self.layout.content_insets(n.layout_id);
        let content_w = w - insets[1] - insets[3];
        let wraps = !matches!(n.computed.inherited.white_space, 1 | 2);
        let normalized = shown.replace("\r\n", "\n").replace('\r', "\n");
        let mut lines = 0;
        for line in normalized.split('\n') {
            lines += if line.is_empty() {
                1
            } else {
                match self.measured_lines(n, line, content_w, wraps, 0) {
                    Ok(lines) => lines,
                    Err(why) => return LineCount::Failed(why),
                }
            };
        }
        LineCount::Lines(lines)
    }

    /// Lines of `text` at `content_w`: the host's text measure, in units of one line of the same font
    /// (not the box height, which padding, a fixed height or centering make taller than its text).
    unsafe fn measured_lines(
        &self,
        n: &Node,
        text: &str,
        content_w: f32,
        wraps: bool,
        max_lines: u8,
    ) -> Result<u32, &'static str> {
        let one = self.one_line_height(n);
        if one <= 0.0 {
            return Err("no line height");
        }
        // The box less its insets has noise in the last bits of its `f32`, far below half a layout unit.
        if content_w < -0.5 / (64.0 * self.dpr) {
            return Err("negative content width");
        }
        let content_w = content_w.max(0.0);
        let fs = n.computed.inherited.font_size;
        let weight = n.computed.inherited.font_weight;
        let italic = n.computed.inherited.font_style != 0;
        let families = super::text_measure::node_font_families(n);
        let letter_spacing = n.computed.inherited.letter_spacing;
        let room = if wraps { content_w } else { f32::INFINITY };
        let fvn = crate::text_extras::inherited_font_variant_numeric(n as *const Node);
        let measure_with = |s: &str, mw: f32| -> (f32, f32) {
            if let Some(sm) = self.styled_measure {
                if !families.is_empty() || fvn != 0 || n.computed.inherited.word_break != 0 {
                    if let Some(pair) = sm(
                        self.hooks.ctx,
                        families,
                        s,
                        fs,
                        weight,
                        italic,
                        max_lines,
                        mw,
                        n.computed.inherited.word_break,
                        fvn,
                    ) {
                        return pair;
                    }
                }
            }
            self.measure_text_readonly(s, fs, weight, max_lines, mw)
        };
        let (_, h) = super::letter_spacing::spaced_size(text, letter_spacing, max_lines, room, self.dpr, |room| {
            Some(measure_with(text, room))
        })
        .unwrap_or_default();
        Ok((h / one).round().max(1.0) as u32)
    }

    unsafe fn one_line_height(&self, n: &Node) -> f32 {
        let i = &n.computed.inherited;
        self.hooks
            .query_node_font_metrics(self.styled_font_metrics, n)
            .map(|m| m.normal_line_height)
            .unwrap_or_else(|| self.measure_text_readonly("Ag", i.font_size, i.font_weight, 1, f32::INFINITY).1)
    }

    /// A text node without inline children, at border-box size `w` x `h_box`.
    unsafe fn text_line_count(&self, n: &Node, raw: &str, w: f32, h_box: f32) -> LineCount {
        if raw.trim().is_empty() {
            return LineCount::NotText;
        }
        let transformed = apply_text_transform(raw, n.computed.inherited.text_transform);
        let text = flex_trimmed_text(n, transformed.as_ref());
        let insets = self.layout.content_insets(n.layout_id);
        let content_w = w - insets[1] - insets[3];
        let content_h = h_box - insets[0] - insets[2];
        // Match `drawn` in web.ts: when vertical overflow clips the box and even the first line's
        // midpoint lies at or below `box.bottom` (e.g. `.sr-only` 1x1px), 0 lines draw.
        if n.computed.overflow_y != 0 && content_h <= self.one_line_height(n) * 0.5 {
            return LineCount::Lines(0);
        }
        let ws = n.computed.inherited.white_space;
        let max_lines = if ws == 1 { 1 } else { n.computed.number_of_lines };
        let clamp = |lines: usize| if max_lines > 0 { lines.min(usize::from(max_lines)) as u32 } else { lines as u32 };
        let (text, trailing_breaks) = super::text_breaks::strip_trailing_hard_breaks_for_ws(text, ws);
        if text.is_empty() {
            return LineCount::Lines(clamp(trailing_breaks.max(1)));
        }
        match self.measured_lines(n, text, content_w, ws != 1, max_lines) {
            Ok(lines) if trailing_breaks > 1 => LineCount::Lines(clamp(lines as usize + trailing_breaks - 1)),
            Ok(lines) => LineCount::Lines(lines),
            Err(why) => LineCount::Failed(why),
        }
    }
}
