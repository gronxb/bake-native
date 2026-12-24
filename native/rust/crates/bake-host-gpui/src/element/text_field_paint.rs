//! Painting a text field: selection, text, composition underline and caret. Where each of them is comes from
//! [`crate::text_field`], which clicks and the input method use too.

use std::borrow::Cow;
use std::cell::RefCell;
use std::rc::Rc;

use bake_core::controls::ControlKind;
use gpui::{
    App, BorderStyle, Bounds, ContentMask, Corners, Edges, Font, FontStyle, Hsla, Pixels,
    SharedString, TextRun, Window, WindowTextSystem, point, px, quad, rgba, size,
};

use crate::fonts::AppFontRegistry;
use crate::host::estimate_text_width;
use crate::images::SvgImageCache;
use crate::scene::FieldFace;
use crate::text_field::{
    FieldLines, FieldStyle, Longest, Rect, ShownText, field_insets, field_line_height, longest_piece, pieces, quarter_px,
};

use super::controls_paint::{ControlPaintParams, DISABLED_OPACITY, placeholder_color};
use super::geometry::{argb_to_hsla, inset_bounds};
use super::text_paint::{TextPaintParams, paint_text_content, spaced_width, uses_custom_faces};

/// The font of a field. It measures with the text engine that [`paint_text_content`] draws with, so a place in the
/// text is where the letter is.
pub(crate) struct FieldFont<'a> {
    pub face: &'a FieldFace,
    pub default_font: Option<&'a str>,
    pub app_fonts: &'a Rc<RefCell<AppFontRegistry>>,
    pub size: f32,
    pub weight: u16,
    pub letter_spacing: f32,
    pub variant_numeric: u8,
    /// The device px in a CSS px.
    pub scale: f32,
    /// Whether our own text engine measures and draws. One answer for the whole text, from [`FieldFont::choose`]:
    /// a part of it alone could get the other engine.
    pub own_engine: bool,
}

impl FieldFont<'_> {
    /// Chooses the engine for the shown text. Our own draws a piece as one picture, so it leaves a text to GPUI when
    /// a line has a piece that is too wide and cannot be cut.
    pub(crate) fn choose(mut self, text: &str) -> Self {
        self.own_engine = uses_custom_faces(&self.app_fonts.borrow(), &self.face.families, self.default_font, text, false);
        self.own_engine = self.own_engine && fits_in_pictures(text, self.longest_piece(), |piece| self.measure(None, piece));
        self
    }

    pub(crate) fn longest_piece(&self) -> Longest {
        longest_piece(self.size, self.letter_spacing, self.scale)
    }

    /// The width of a piece of one line. Without a window GPUI cannot measure, and the width is an estimate.
    pub(crate) fn measure(&self, ts: Option<&WindowTextSystem>, s: &str) -> f32 {
        if s.is_empty() {
            return 0.0;
        }
        let s = &*one_line(s);
        let width = if self.own_engine {
            let mut fonts = self.app_fonts.borrow_mut();
            fonts.measure_line_width_directed(
                s,
                &self.face.families,
                self.default_font,
                self.size,
                self.weight,
                self.face.italic,
                false,
                self.variant_numeric,
            )
        } else {
            None
        };
        let width = width.or_else(|| ts.map(|ts| self.gpui_width(ts, s))).unwrap_or_else(|| estimate_text_width(s, self.size, self.weight));
        spaced_width(s, width, self.letter_spacing)
    }

    fn gpui_width(&self, ts: &WindowTextSystem, s: &str) -> f32 {
        let family = self.default_font.unwrap_or(".SystemUIFont");
        let italic = self.face.italic;
        let run = TextRun {
            len: s.len(),
            font: Font {
                family: SharedString::from(family.to_owned()),
                features: crate::fonts::font_variant_numeric_to_gpui_features(self.variant_numeric),
                fallbacks: None,
                weight: self.app_fonts.borrow().gpui_weight(family, self.weight, italic),
                style: if italic { FontStyle::Italic } else { FontStyle::Normal },
            },
            color: gpui::black(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        let line = SharedString::from(s.to_owned());
        ts.shape_line(line, px(self.size), &[run], None).width.into()
    }
}

/// Whether each piece of the text can be drawn as one picture. A line of ASCII can be cut everywhere.
fn fits_in_pictures(text: &str, longest: Longest, width: impl Fn(&str) -> f32) -> bool {
    text.is_ascii()
        || text
            .split('\n')
            .all(|line| pieces(line, longest, &width).all(|piece| width(&line[piece.range]) <= longest.width))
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

/// Returns the lines of the text it drew with, also those that are scrolled out of the field.
pub(super) fn paint_text_control(
    p: &ControlPaintParams<'_>,
    ctrl_opacity: f32,
    svg_cache: &Rc<RefCell<SvgImageCache>>,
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
    let shown = ShownText::new(p.value, p.secure);
    let (text, kept, (text_argb, strength)) = if p.value.is_empty() {
        let color = placeholder_color(p.placeholder_color_argb, color_argb);
        (p.placeholder, None, color)
    } else {
        (shown.as_str(), p.lines, (color_argb, 1.0))
    };
    let font = FieldFont {
        face: p.face,
        default_font: p.default_font,
        app_fonts: p.app_fonts,
        size: font_size,
        weight: p.font_weight,
        letter_spacing: p.letter_spacing,
        variant_numeric: p.font_variant_numeric,
        scale: window.scale_factor(),
        own_engine: false,
    }
    .choose(text);
    let inner = inset_bounds(p.bounds, field_insets(p.insets));
    let style = FieldStyle {
        width: inner.size.width.into(),
        height: inner.size.height.into(),
        line_height: field_line_height(font_size),
        align: p.text_align,
        multiline: matches!(p.kind, ControlKind::TextArea),
        longest_piece: font.longest_piece(),
    };
    let ts = window.text_system().clone();
    let measure = |s: &str| font.measure(Some(&ts), s);
    let place = |r: Rect| Bounds {
        origin: inner.origin + point(px(r.x - p.scroll.x), px(r.y - p.scroll.y)),
        size: size(px(r.w), px(r.h)),
    };

    let draw_line = |line: &str, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App| {
        let params = TextPaintParams {
            rec: p.rec,
            bounds,
            text: &one_line(line),
            color_argb: text_argb,
            font_size,
            font_family: &p.face.families,
            font_weight: p.font_weight,
            font_synthesis_weight: p.face.synthesis_weight,
            font_synthesis_style: p.face.synthesis_style,
            smoothing: p.face.smoothing,
            italic: p.face.italic,
            line_height: style.line_height,
            // The line is in its place already.
            text_align: 0,
            max_lines: 1,
            ellipsis: false,
            inserted_ellipsis: false,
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
            own_engine: Some(font.own_engine),
            fade: strength * if p.disabled { DISABLED_OPACITY } else { 1.0 },
        };
        paint_text_content(&params, p.app_fonts, svg_cache, window, cx);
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
            for (piece, at) in lines.visible_pieces(index, p.scroll) {
                let start = lines.line_x(index);
                let x = start + quarter_px(at.x - start, window.scale_factor());
                draw_line(piece, place(Rect { x, ..at }), window, cx);
            }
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

#[cfg(test)]
#[path = "text_field_paint_tests.rs"]
mod tests;
