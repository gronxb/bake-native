//! Painting a text field: selection, text, composition underline and caret. Where each of them is comes from
//! [`crate::text_field`], which clicks and the input method use too.

use std::borrow::Cow;
use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;

use bake_core::controls::ControlKind;
use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, Font, FontStyle, Hsla, Pixels, ShapedLine,
    SharedString, TextRun, Window, WindowTextSystem, point, px, quad, rgba, size,
};

use crate::fonts::{AnotherFont, AppFontRegistry};
use crate::host::estimate_text_width;
use crate::images::SvgImageCache;
use crate::text_field::{
    FieldLine, FieldLines, FieldStyle, KeptPieces, Longest, PieceFont, Rect, ShownText, TextPieces, line_on_device,
    longest_piece, quarter_px, text_in_line,
};
use crate::text_lines::spaced_width;

use super::controls_paint::ControlPaintParams;
use super::geometry::{argb_to_hsla, blink_aligned_paint_y, inset_bounds};
use super::text_paint::{TextPaintParams, paint_text_content, uses_custom_faces};

/// The font of a field. It measures with the text engine that draws it, so a place in the text is where the letter is.
pub(crate) struct FieldFont<'a> {
    pub families: &'a Arc<Vec<String>>,
    pub italic: bool,
    pub default_font: Option<&'a str>,
    pub app_fonts: &'a Rc<RefCell<AppFontRegistry>>,
    pub size: f32,
    pub weight: u16,
    pub letter_spacing: f32,
    pub variant_numeric: u8,
    /// The device px in a CSS px.
    pub scale: f32,
    /// The font that GPUI measures and draws the whole text with, from [`FieldFont::choose`]. `None`: our own text
    /// engine does. A part of the text alone could get the other engine.
    pub gpui: Option<Font>,
    /// The pieces of the whole text, for our own engine.
    pub pieces: Option<Rc<TextPieces>>,
}

impl FieldFont<'_> {
    /// Chooses the engine for the shown text. Our own draws a piece as one picture, so it leaves a text to GPUI when
    /// a line has a piece that is too wide and cannot be cut.
    pub(crate) fn choose(mut self, text: &str, multiline: bool, kept: Option<&KeptPieces>) -> Self {
        let own = self.another_font(kept).is_needed(Some(text), false) && self.keep(text, multiline, kept);
        self.gpui = (!own).then(|| self.default_gpui_font());
        self
    }

    fn another_font(&self, kept: Option<&KeptPieces>) -> AnotherFont {
        let fonts = self.app_fonts.borrow();
        let find = || uses_custom_faces(&fonts, self.families, self.default_font, true);
        match kept {
            Some(kept) => kept.another_font(self.families, self.default_font, fonts.registered(), find),
            None => find(),
        }
    }

    /// Takes the pieces of the text from the field, when it has any. Returns whether our engine can draw them. A line of
    /// ASCII can be cut everywhere.
    fn keep(&mut self, text: &str, multiline: bool, kept: Option<&KeptPieces>) -> bool {
        if text.is_empty() {
            return true;
        }
        let font = PieceFont {
            families: self.families,
            default_font: self.default_font,
            size: self.size,
            weight: self.weight,
            italic: self.italic,
            letter_spacing: self.letter_spacing,
            variant_numeric: self.variant_numeric,
            scale: (self.scale, bake_text::TextSystem::device_scale()),
            registered: self.app_fonts.borrow().registered(),
        };
        let pieces = match kept {
            Some(kept) => kept.of(text, multiline, font),
            None => KeptPieces::default().of(text, multiline, font),
        };
        let longest = longest_piece(self.size, self.letter_spacing, self.scale);
        let fits = text.is_ascii() || pieces.fits(longest, |piece| self.measure(None, piece));
        self.pieces = fits.then_some(pieces);
        fits
    }

    /// GPUI draws a line of any length.
    pub(crate) fn longest_piece(&self) -> Option<Longest> {
        self.gpui.is_none().then(|| longest_piece(self.size, self.letter_spacing, self.scale))
    }

    /// The metrics of the font for our own engine. No font and no scale changes while a frame is painted, so one
    /// question is enough for all lines of the field in that frame. Nothing is kept for the next.
    fn line_metrics(&self) -> Option<(f32, f32, f32)> {
        self.app_fonts.borrow_mut().line_metrics(
            self.families,
            self.default_font,
            self.size,
            self.weight,
            self.italic,
        )
    }

    /// The width of a piece of one line. Without a window GPUI cannot measure, and the width is an estimate.
    pub(crate) fn measure(&self, ts: Option<&WindowTextSystem>, s: &str) -> f32 {
        if s.is_empty() {
            return 0.0;
        }
        if let Some(font) = &self.gpui {
            return self.gpui_width(font, ts, s);
        }
        let line = &*one_line(s);
        let width = self.app_fonts.borrow_mut().measure_line_width_directed(
            line,
            self.families,
            self.default_font,
            self.size,
            self.weight,
            self.italic,
            false,
            self.variant_numeric,
        );
        match width {
            Some(width) => spaced_width(line, width, self.letter_spacing),
            None => self.gpui_width(&self.default_gpui_font(), ts, s),
        }
    }

    fn gpui_width(&self, font: &Font, ts: Option<&WindowTextSystem>, s: &str) -> f32 {
        let Some(ts) = ts else {
            return spaced_width(s, estimate_text_width(s, self.size, self.weight), self.letter_spacing);
        };
        self.shaped_alone(s)
            .map(|part| f32::from(self.shape(font, ts, part, gpui::black()).width) + self.after_part())
            .sum::<f32>()
            .max(0.0)
    }

    fn default_gpui_font(&self) -> Font {
        let family = self.default_font.unwrap_or(".SystemUIFont");
        let italic = self.italic;
        Font {
            family: SharedString::from(family.to_owned()),
            features: crate::fonts::font_variant_numeric_to_gpui_features(self.variant_numeric),
            fallbacks: None,
            weight: self.app_fonts.borrow().gpui_weight(family, self.weight, italic),
            style: if italic { FontStyle::Italic } else { FontStyle::Normal },
        }
    }

    fn shape(&self, font: &Font, ts: &WindowTextSystem, s: &str, color: Hsla) -> ShapedLine {
        let run = TextRun {
            len: s.len(),
            font: font.clone(),
            color,
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        // As [`one_line`], but in one pass: a search before the copy would read a long text twice in each frame.
        let line = SharedString::from(s.replace('\n', " "));
        ts.shape_line(line, px(self.size), &[run], None)
    }

    /// The parts that GPUI shapes alone: the whole text, or each character when they are spaced.
    fn shaped_alone<'s>(&self, s: &'s str) -> impl Iterator<Item = &'s str> + use<'s> {
        let spaced = self.is_spaced();
        let whole = (!spaced && !s.is_empty()).then_some(s);
        let each = if spaced { s } else { "" };
        whole.into_iter().chain(each.split_inclusive(|_: char| true))
    }

    fn is_spaced(&self) -> bool {
        self.letter_spacing.abs() > 0.01
    }

    fn after_part(&self) -> f32 {
        if self.is_spaced() { self.letter_spacing } else { 0.0 }
    }

    fn paint_with_gpui(&self, font: &Font, s: &str, line: Bounds<Pixels>, color: Hsla, window: &mut Window, cx: &mut App) {
        let mut x = line.origin.x;
        let (top, height, scale) = (line.origin.y.into(), line.size.height, window.scale_factor());
        let id = window.text_system().resolve_font(font);
        let ascent = window.text_system().ascent(id, px(self.size)).into();
        let descent = window.text_system().descent(id, px(self.size)).into();
        for part in self.shaped_alone(s) {
            let shaped = self.shape(font, window.text_system(), part, color);
            // The baseline of the field's own font, where our engine puts it too. GPUI alone would centre each part.
            let (up, down) = (shaped.ascent.into(), shaped.descent.into());
            let y = blink_aligned_paint_y(top, height.into(), ascent, descent, up, down, scale);
            let _ = shaped.paint(point(x, px(y)), height, window, cx);
            x += shaped.width + px(self.after_part());
        }
    }
}

/// A line of a field as it is drawn. A field with one line can hold a line feed, and shows it as a space.
fn one_line(s: &str) -> Cow<'_, str> {
    if s.contains('\n') {
        Cow::Owned(s.replace('\n', " "))
    } else {
        Cow::Borrowed(s)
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

fn font_size(p: &ControlPaintParams<'_>) -> f32 {
    if p.font_size > 0.0 { p.font_size } else { 14.0 }
}

/// The text of a field, its lines when they are kept, and its color: the value, or the placeholder of an empty field.
fn text_and_color<'a>(
    p: &ControlPaintParams<'a>,
    shown: &'a ShownText<'a>,
    color_argb: u32,
) -> (&'a str, Option<&'a [FieldLine]>, u32) {
    if p.value.is_empty() {
        (p.placeholder, None, p.placeholder_color_argb)
    } else {
        (shown.as_str(), p.lines, color_argb)
    }
}

/// The font of the field with the engine chosen for `text`.
fn field_font<'a>(p: &ControlPaintParams<'a>, text: &str, scale: f32) -> FieldFont<'a> {
    FieldFont {
        families: &p.face.families,
        italic: p.face.italic,
        default_font: p.default_font,
        app_fonts: p.app_fonts,
        size: font_size(p),
        weight: p.font_weight,
        letter_spacing: p.letter_spacing,
        variant_numeric: p.font_variant_numeric,
        scale,
        gpui: None,
        pieces: None,
    }
    .choose(text, matches!(p.kind, ControlKind::TextArea), p.pieces)
}

/// What our own engine gets to draw a piece of a field's text from the left edge of `bounds`.
fn piece_params<'a>(
    p: &ControlPaintParams<'a>,
    piece: &'a str,
    bounds: Bounds<Pixels>,
    argb: u32,
    line_metrics: Option<(f32, f32, f32)>,
) -> TextPaintParams<'a> {
    TextPaintParams {
        rec: p.rec,
        bounds,
        text: piece,
        color_argb: argb,
        font_size: font_size(p),
        font_family: &p.face.families,
        font_weight: p.font_weight,
        font_synthesis_weight: p.face.synthesis_weight,
        font_synthesis_style: p.face.synthesis_style,
        smoothing: p.face.smoothing,
        italic: p.face.italic,
        line_height: p.line.height,
        // The piece is in its place already, also in a field that is centered or from right to left.
        text_align: 0,
        max_lines: 1,
        ellipsis: false,
        inserted_ellipsis: false,
        placed: true,
        preserve_spaces: true,
        nowrap: true,
        word_break: 0,
        rtl: false,
        bg_argb: p.face.bg_argb,
        text_decoration: 0,
        font_variant_numeric: p.font_variant_numeric,
        underline_offset: None,
        letter_spacing: p.letter_spacing,
        insets: [0.0; 4],
        default_font: p.default_font,
        ellipsis_cmap_glyph: None,
        own_engine: Some(true),
        line_metrics,
    }
}

/// Where the places of the lines count from in the window. The line of a one-line field starts on a whole device px;
/// its letters, caret and selection move there together.
fn text_origin(inner: Bounds<Pixels>, style: FieldStyle, scale: f32) -> gpui::Point<Pixels> {
    if style.multiline {
        return inner.origin;
    }
    let line = (style.height - style.line_height) * 0.5;
    point(inner.origin.x, px(line_on_device(f32::from(inner.origin.y) + line, scale) - line))
}

/// Returns the lines of the text it drew with, also those that are scrolled out of the field.
pub(super) fn paint_text_control(
    p: &ControlPaintParams<'_>,
    ctrl_opacity: f32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
    window: &mut Window,
    cx: &mut App,
) -> u32 {
    let window_scale = window.scale_factor();
    let color_argb = if ((p.color_argb >> 24) & 0xFF) > 0 {
        p.color_argb
    } else if p.dark_mode {
        0xFFF4F4F5
    } else {
        0xFF111111
    };
    let color = argb_to_hsla(color_argb, ctrl_opacity);
    let shown = ShownText::new(p.value, p.secure);
    let (text, kept, text_argb) = text_and_color(p, &shown, color_argb);
    let font = field_font(p, text, window_scale);
    let inner = inset_bounds(p.bounds, p.insets);
    let style = FieldStyle {
        width: inner.size.width.into(),
        height: inner.size.height.into(),
        line_height: p.line.height,
        align: p.text_align,
        multiline: matches!(p.kind, ControlKind::TextArea),
        longest_piece: font.longest_piece(),
    };
    let in_line = |line: Rect| text_in_line(line, p.line.text, window_scale);
    let ts = window.text_system().clone();
    let measure = |s: &str| font.measure(Some(&ts), s);
    let origin = text_origin(inner, style, window_scale);
    let place = |r: Rect| Bounds {
        origin: origin + point(px(r.x - p.scroll.x), px(r.y - p.scroll.y)),
        size: size(px(r.w), px(r.h)),
    };

    let line_metrics = if font.gpui.is_none() { font.line_metrics() } else { None };
    let text_color = argb_to_hsla(text_argb, ctrl_opacity);
    let draw_piece = |piece: &str, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App| {
        let piece = one_line(piece);
        let params = piece_params(p, &piece, bounds, text_argb, line_metrics);
        paint_text_content(&params, p.app_fonts, svg_cache, window, cx);
    };
    let lines = FieldLines::kept(text, kept, style, measure).with_pieces(font.pieces.clone());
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
            if let Some(gpui) = &font.gpui {
                // GPUI draws a line of any length, so no pieces are collected.
                let bounds = place(lines.line_box(index));
                font.paint_with_gpui(gpui, lines.line_text(index), bounds, text_color, window, cx);
            } else {
                let start = lines.line_x(index);
                for (piece, at) in lines.visible_pieces(index, p.scroll) {
                    let x = start + quarter_px(at.x - start, window.scale_factor());
                    draw_piece(piece, place(Rect { x, ..at }), window, cx);
                }
            }
            if let Some(r) = composed.as_ref().and_then(|range| lines.span(index, range)) {
                let r = in_line(r);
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
            let caret = in_line(caret);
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

#[cfg(test)]
#[path = "text_field_paint_tests.rs"]
mod tests;
