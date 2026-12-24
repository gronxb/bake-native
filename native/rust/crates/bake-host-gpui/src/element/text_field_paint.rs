//! Painting a text field: selection, text, composition underline and caret. Where each of them is comes from
//! [`crate::text_field`], which clicks and the input method use too.

use bake_core::controls::ControlKind;
use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, Font, FontStyle, Hsla,
    Pixels, ShapedLine, SharedString, TextRun, Window, WindowTextSystem, point, px, quad, rgba,
    size,
};

use crate::fonts::AppFontRegistry;
use crate::text_field::{FieldLines, FieldStyle, Rect, ShownText, field_insets, field_line_height};

use super::controls_paint::{ControlPaintParams, resolve_placeholder_hsla};
use super::geometry::{argb_to_hsla, inset_bounds};

/// The font of a field. Painting and finding a place in the text use the same one.
pub(crate) struct FieldFont {
    font: Font,
    size: f32,
    letter_spacing: f32,
}

impl FieldFont {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(
        families: &[String],
        default_font: Option<&str>,
        app_fonts: &AppFontRegistry,
        ts: Option<&WindowTextSystem>,
        weight: u16,
        italic: bool,
        variant_numeric: u8,
        size: f32,
        letter_spacing: f32,
    ) -> Self {
        let family = ts
            .and_then(|ts| app_fonts.gpui_family(families, ts))
            .unwrap_or_else(|| SharedString::from(default_font.unwrap_or(".SystemUIFont").to_owned()));
        let weight = app_fonts.gpui_weight(family.as_ref(), weight, italic);
        let font = Font {
            family,
            features: crate::fonts::font_variant_numeric_to_gpui_features(variant_numeric),
            fallbacks: None,
            weight,
            style: if italic { FontStyle::Italic } else { FontStyle::Normal },
        };
        Self {
            font,
            size,
            letter_spacing,
        }
    }

    fn shape(&self, ts: &WindowTextSystem, s: &str, color: Hsla) -> ShapedLine {
        let run = TextRun {
            len: s.len(),
            font: self.font.clone(),
            color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        // GPUI shapes no line feed. A field with one line can hold one, and shows it as a space.
        let line = SharedString::from(s.replace('\n', " "));
        ts.shape_line(line, px(self.size), &[run], None)
    }

    /// The pieces that are shaped alone: the whole text, or each character when they are spaced.
    fn pieces<'s>(&self, s: &'s str) -> impl Iterator<Item = &'s str> + use<'s> {
        let spaced = self.is_spaced();
        let whole = (!spaced && !s.is_empty()).then_some(s);
        let each = if spaced { s } else { "" };
        whole
            .into_iter()
            .chain(each.split_inclusive(|_: char| true))
    }

    fn is_spaced(&self) -> bool {
        self.letter_spacing.abs() > 0.01
    }

    fn after_piece(&self) -> f32 {
        if self.is_spaced() {
            self.letter_spacing
        } else {
            0.0
        }
    }

    pub(crate) fn measure(&self, ts: &WindowTextSystem, s: &str) -> f32 {
        self.pieces(s)
            .map(|piece| f32::from(self.shape(ts, piece, gpui::black()).width) + self.after_piece())
            .sum::<f32>()
            .max(0.0)
    }

    fn paint(&self, s: &str, line: Bounds<Pixels>, color: Hsla, window: &mut Window, cx: &mut App) {
        let mut x = line.origin.x;
        for piece in self.pieces(s) {
            let shaped = self.shape(window.text_system(), piece, color);
            let _ = shaped.paint(point(x, line.origin.y), line.size.height, window, cx);
            x += shaped.width + px(self.after_piece());
        }
    }
}

fn fill(window: &mut Window, bounds: Bounds<Pixels>, radius: f32, color: Hsla) {
    window.paint_quad(quad(
        bounds,
        Corners::all(px(radius)),
        color,
        Edges::all(px(0.0)),
        gpui::transparent_black(),
        BorderStyle::Solid,
    ));
}

/// Returns the lines of the text it drew with, also those that are scrolled out of the field.
pub(super) fn paint_text_control(
    p: &ControlPaintParams<'_>,
    ctrl_opacity: f32,
    window: &mut Window,
    cx: &mut App,
) -> u32 {
    let font_size = if p.font_size > 0.0 { p.font_size } else { 14.0 };
    let color_argb = if ((p.color_argb >> 24) & 0xFF) > 0 {
        p.color_argb
    } else if p.dark_mode {
        0xFFF4F4F5
    } else {
        0xFF111111
    };
    let color = argb_to_hsla(color_argb, ctrl_opacity);
    let font = FieldFont::new(
        p.font_family,
        p.default_font,
        &p.app_fonts.borrow(),
        Some(window.text_system()),
        p.font_weight,
        p.italic,
        p.font_variant_numeric,
        font_size,
        p.letter_spacing,
    );
    let inner = inset_bounds(p.bounds, field_insets(p.insets));
    let style = FieldStyle {
        width: inner.size.width.into(),
        height: inner.size.height.into(),
        line_height: field_line_height(font_size),
        align: p.text_align,
        multiline: matches!(p.kind, ControlKind::TextArea),
    };
    let ts = window.text_system().clone();
    let measure = |s: &str| font.measure(&ts, s);
    let place = |r: Rect| Bounds {
        origin: inner.origin + point(px(r.x - p.scroll.x), px(r.y - p.scroll.y)),
        size: size(px(r.w), px(r.h)),
    };

    let shown = ShownText::new(p.value, p.secure);
    let (text, kept, text_color) = if p.value.is_empty() {
        let color = resolve_placeholder_hsla(p.placeholder_color_argb, color_argb, ctrl_opacity);
        (p.placeholder, None, color)
    } else {
        (shown.as_str(), p.lines, color)
    };
    let lines = FieldLines::kept(text, kept, style, measure);
    let in_text = |(from, to): (usize, usize)| shown.of_value(from)..shown.of_value(to);
    let selection = in_text(p.selection_utf8);
    let composed = p.marked_utf8.map(in_text);

    window.with_content_mask(Some(ContentMask { bounds: inner }), |window| {
        for index in lines.visible(p.scroll) {
            if p.focused
                && let Some(r) = lines.span(index, &selection)
            {
                fill(window, place(r), 2.0, rgba(0x3B82F64D).into());
            }
            font.paint(
                lines.line_text(index),
                place(lines.line_box(index)),
                text_color,
                window,
                cx,
            );
            if let Some(r) = composed.as_ref().and_then(|range| lines.span(index, range)) {
                let under = Rect {
                    y: r.y + r.h - 2.0,
                    h: 2.0,
                    ..r
                };
                fill(
                    window,
                    place(under),
                    0.0,
                    argb_to_hsla(0xFF3B82F6, ctrl_opacity),
                );
            }
        }
        if p.focused && !p.disabled {
            let caret = if p.value.is_empty() {
                FieldLines::of("", style, measure).caret(0)
            } else {
                lines.caret(shown.of_value(p.cursor_utf8))
            };
            let caret = Rect {
                y: caret.y + 1.0,
                h: (caret.h - 2.0).max(8.0),
                ..caret
            };
            fill(window, place(caret), 0.5, color);
        }
    });
    lines.count() as u32
}
