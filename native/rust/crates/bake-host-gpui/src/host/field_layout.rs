//! The box, the font and the lines of a text field, from its node. Painting, clicks, keys and the input method all
//! take the lines from [`kept_lines`], so they agree on where the text is.

use std::ops::Range;
use std::sync::Arc;

use bake_core::controls::{ControlKind, ControlState};
use bake_core::node::{DIRTY_CONTROL, Node};

use crate::element::FieldFont;
use crate::scene::{FieldFace, field_face};
use crate::text_field::lines::{edit_between, rewrap, wrap};
use crate::text_field::{FieldLine, FieldStyle, field_insets, field_line_height, wraps};

use super::DesktopDoc;

/// All that decides where the lines of a text break, besides the text.
#[derive(Clone, Debug, PartialEq)]
struct Fit {
    /// Counts the changes of the fonts of the window.
    fonts: u32,
    wraps: bool,
    width: f32,
    word_break: u8,
    families: Arc<Vec<String>>,
    italic: bool,
    font_size: f32,
    weight: u16,
    letter_spacing: f32,
    variant_numeric: u8,
    device_scale: f64,
}

/// The lines of the text that a field with several lines shows, kept from one change to the next.
#[derive(Debug, Default)]
pub(crate) struct KeptLines {
    found: Option<(Arc<[FieldLine]>, Fit)>,
    /// What changed in the text since then.
    edited: Option<(Range<usize>, usize)>,
}

impl KeptLines {
    /// The field shows `new` in place of `old`.
    pub(crate) fn text_changed(&mut self, old: &str, new: &str) {
        if self.edited.is_some() || self.found.is_none() {
            *self = Self::default();
        } else if old != new {
            self.edited = Some(edit_between(old, new));
        }
    }

    fn get(&mut self, text: &str, fit: Fit, measure: impl FnMut(&str) -> f32) -> Arc<[FieldLine]> {
        let width = if fit.wraps { fit.width } else { f32::INFINITY };
        let lines: Arc<[FieldLine]> = match (self.found.take(), self.edited.take()) {
            (Some((lines, old)), None) if old == fit => lines,
            (Some((lines, old)), Some((gone, now))) if old == fit => {
                rewrap(&lines, text, gone, now, width, fit.word_break, measure).into()
            }
            _ => wrap(text, width, fit.word_break, measure).into(),
        };
        self.found = Some((lines.clone(), fit));
        lines
    }
}

/// The box of the text in the field `n`, and the insets around it.
pub(super) fn field_style(doc: &DesktopDoc, n: &Node, control: &ControlState) -> (FieldStyle, [f32; 4]) {
    let frame = n.applied.frame.unwrap_or_default();
    let insets @ [top, right, bottom, left] = field_insets(doc.layout.content_insets(n.layout_id));
    let text = &n.computed.inherited;
    let multiline = control.kind == ControlKind::TextArea;
    let style = FieldStyle {
        width: (frame.w - left - right).max(0.0),
        height: (frame.h - top - bottom).max(0.0),
        line_height: field_line_height(text.line_height, field_font_size(n)),
        align: text.text_align,
        multiline,
        wraps: wraps(multiline, text.white_space),
        word_break: text.word_break,
    };
    (style, insets)
}

fn field_font_size(n: &Node) -> f32 {
    let size = n.computed.inherited.font_size;
    if size > 0.0 { size } else { 14.0 }
}

/// Calls `f` with the measure of the text in the field `n`.
pub(super) fn with_measure<R>(doc: &DesktopDoc, n: &Node, f: impl FnOnce(&dyn Fn(&str) -> f32) -> R) -> R {
    let fonts = doc.host.fonts();
    let text = &n.computed.inherited;
    let face: FieldFace = field_face(n, 0);
    match fonts.as_deref() {
        Some(fonts) => {
            let (ts, default_font, app_fonts) = fonts.parts();
            let font = FieldFont {
                face: &face,
                default_font,
                app_fonts,
                size: field_font_size(n),
                weight: text.font_weight,
                letter_spacing: text.letter_spacing,
                variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(n),
            };
            f(&|s| font.measure(ts, s))
        }
        None => f(&|s| super::estimate_text_width(s, field_font_size(n), text.font_weight)),
    }
}

/// The lines of the text that the field `n` shows, its value or its placeholder. `None` for a field with one line,
/// and while a new value waits for the next commit.
pub(crate) fn kept_lines(doc: &DesktopDoc, n: &Node) -> Option<Arc<[FieldLine]>> {
    let control = n.control.as_ref()?;
    if control.secure || control.kind != ControlKind::TextArea || n.dirty & DIRTY_CONTROL != 0 {
        return None;
    }
    let view = doc.host.retained(n)?;
    let (style, _) = field_style(doc, n, control);
    let text = &n.computed.inherited;
    let face = field_face(n, 0);
    let fit = Fit {
        fonts: doc.host.font_changes(),
        wraps: style.wraps,
        width: style.width,
        word_break: style.word_break,
        families: face.families,
        italic: face.italic,
        font_size: field_font_size(n),
        weight: text.font_weight,
        letter_spacing: text.letter_spacing,
        variant_numeric: bake_core::text_extras::inherited_font_variant_numeric(n),
        device_scale: bake_text::TextSystem::device_scale(),
    };
    let shown = view.shown_text()?;
    Some(with_measure(doc, n, |measure| view.field_lines.borrow_mut().get(shown, fit, measure)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn fit(width: f32) -> Fit {
        Fit {
            fonts: 0,
            wraps: true,
            width,
            word_break: 0,
            families: Arc::default(),
            italic: false,
            font_size: 10.0,
            weight: 400,
            letter_spacing: 0.0,
            variant_numeric: 0,
            device_scale: 1.0,
        }
    }

    #[test]
    fn lines_are_measured_again_only_for_another_text_or_another_fit() {
        let calls = Cell::new(0);
        let measure = |s: &str| {
            calls.set(calls.get() + 1);
            s.len() as f32 * 10.0
        };
        let took = || calls.replace(0);
        let mut kept = KeptLines::default();
        let first = kept.get("aaa bbb", fit(40.0), measure);
        assert_eq!(first.len(), 2);
        assert!(took() > 0);
        assert!(Arc::ptr_eq(&first, &kept.get("aaa bbb", fit(40.0), measure)));
        kept.text_changed("aaa bbb", "aaa bbb");
        assert!(Arc::ptr_eq(&first, &kept.get("aaa bbb", fit(40.0), measure)));
        assert_eq!(took(), 0);

        assert_eq!(kept.get("aaa bbb", fit(70.0), measure).len(), 1, "a wider field");
        kept.text_changed("aaa bbb", "aaa bbb ccc");
        assert_eq!(kept.get("aaa bbb ccc", fit(70.0), measure).len(), 2);
        kept.text_changed("aaa bbb ccc", "x");
        kept.text_changed("x", "aaa bbb ccc ddd");
        assert_eq!(kept.get("aaa bbb ccc ddd", fit(70.0), measure).len(), 2, "two changes at once");
        let pre = Fit { wraps: false, ..fit(40.0) };
        assert_eq!(kept.get("aaa bbb ccc ddd", pre, measure).len(), 1);
    }
}
