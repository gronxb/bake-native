//! Whether a baked first screen shows anything before JavaScript runs (`bake build`, rule `first-screen-empty`).

use bake_core::tags::Tag;
use bake_svg::{Size, SvgElement, SvgRgba, Transform};
use serde_json::Value;

use crate::dto::{FrameDto, GradientDto, PaintContentDto, PaintRecordDto};
use crate::picture::{in_rounded, Picture, Place};
use crate::session::StudioSession;

/// The screen a first screen is laid out on.
#[derive(Clone, Copy, Debug)]
pub struct Screen {
    pub width: f32,
    pub height: f32,
    pub dpr: f32,
    /// top, right, bottom, left
    pub insets: [f32; 4],
}

impl StudioSession {
    /// True when the loaded first screen is one color everywhere, also while its CSS animations run. Text, fields and
    /// native views count as visible. An image does not: it is decoded later.
    pub fn is_first_screen_empty(&mut self, screen: Screen, dark: bool) -> bool {
        self.assume_native_sizes();
        self.commit(screen.width, screen.height, screen.dpr, dark, false, screen.insets);
        // A screen that fades in is transparent at first. The last time is after every animation that ends.
        for now in [0.0, 100.0, 200.0, 400.0, 800.0, 1600.0, 3200.0, 1e7] {
            if !self.is_plain(screen) {
                return false;
            }
            if self.doc.motion.is_empty() {
                break;
            }
            // SAFETY: the document owns its tree.
            unsafe { self.doc.tick_motion_and_flush(now) };
        }
        self.is_plain(screen)
    }

    fn is_plain(&self, screen: Screen) -> bool {
        // SAFETY: the document was committed, and a new one frees no node.
        let (scene, behind) = unsafe { (self.scene(), self.doc.canvas_argb()) };
        let mut picture = Picture::new(screen.width, screen.height, behind);
        for record in &scene.paint {
            draw(&mut picture, record);
        }
        picture.is_plain()
    }

    /// A native view without a size in its style gets one from the host, which the build does not know.
    fn assume_native_sizes(&mut self) {
        let mut stack = vec![self.doc.root];
        while let Some(node) = stack.pop() {
            if node.is_null() {
                continue;
            }
            // SAFETY: the document owns its tree, and a size changes no children.
            unsafe {
                stack.extend_from_slice(&(*node).children);
                if (*node).kind == Tag::Custom && (*node).custom.as_ref().is_none_or(|c| c.intrinsic_size.is_none()) {
                    self.doc.set_intrinsic_size(node, 1.0, 1.0);
                }
            }
        }
    }
}

fn rect(f: &FrameDto) -> [f32; 4] {
    [f.x, f.y, f.w, f.h]
}

fn visible(argb: u32) -> bool {
    argb >> 24 != 0
}

fn draw(picture: &mut Picture, r: &PaintRecordDto) {
    let clip = r.clip_rect.as_ref().map_or([0.0, 0.0, f32::MAX, f32::MAX], rect);
    // `bounds` has the scale of a straight transform in it.
    let straight = r.transform.b == 0.0 && r.transform.c == 0.0 && r.transform.a > 0.0 && r.transform.d > 0.0;
    let matrix = if straight {
        [1.0, 0.0, 0.0, 1.0, r.bounds.x, r.bounds.y]
    } else {
        let t = &r.transform;
        [t.a, t.b, t.c, t.d, t.tx, t.ty]
    };
    let place = Place { w: r.bounds.w, h: r.bounds.h, matrix, clip };
    draw_box(picture, r, &place);

    let inner = Place { clip: r.content_clip.as_ref().map_or(clip, rect), ..place };
    match &r.content {
        PaintContentDto::Box | PaintContentDto::Image { .. } => {}
        PaintContentDto::Text { text, color_argb, font_size, line_height, .. } => {
            if visible(*color_argb) && *font_size > 0.0 && !text.trim().is_empty() {
                // Text sticks out of a box that is too small for it.
                picture.mark(&Place { w: inner.w.max(1.0), h: inner.h.max(line_height.max(*font_size)), ..inner });
            }
        }
        PaintContentDto::Svg { xml, color_argb } => draw_svg(picture, &inner, r.opacity, xml, *color_argb),
        PaintContentDto::Header { payload } => {
            if header_shows(payload) {
                picture.mark(&inner);
            }
        }
        PaintContentDto::TabBar { payload } => {
            if has_items(&parse(payload), "items") {
                picture.mark(&inner);
            }
        }
        // JavaScript draws a canvas.
        PaintContentDto::Custom { type_id, .. } if *type_id == bake_core::custom_view::CUSTOM_TYPE_CANVAS => {}
        PaintContentDto::Control { .. }
        | PaintContentDto::Chart { .. }
        | PaintContentDto::SwiftUi { .. }
        | PaintContentDto::Video { .. }
        | PaintContentDto::Custom { .. } => picture.mark(&inner),
    }
}

/// The shadow, background, border and outline.
fn draw_box(picture: &mut Picture, r: &PaintRecordDto, place: &Place) {
    let (w, h) = (place.w, place.h);
    if let Some(s) = &r.shadow {
        let [alpha, red, green, blue] = s.color_argb.to_be_bytes();
        // The middle of a blurred edge has half of the color.
        let alpha = (f32::from(alpha) * s.opacity * if s.radius > 0.0 { 0.5 } else { 1.0 }).round() as u8;
        let color = u32::from_be_bytes([alpha, red, green, blue]);
        picture.paint(&place.grown(s.radius.max(0.0), s.offset_x, s.offset_y), r.opacity, |_, _| color);
    }
    if visible(r.bg_argb) || r.gradient.is_some() {
        picture.paint(place, r.opacity, |x, y| if in_rounded(x, y, w, h, r.radius) { r.bg_argb } else { 0 });
        if let Some(g) = &r.gradient {
            picture.paint(place, r.opacity, |x, y| if in_rounded(x, y, w, h, r.radius) { gradient_at(g, x, y, w, h) } else { 0 });
        }
    }
    let [top, right, bottom, left] = r.border_widths.map(|v| if v > 0.0 { v.max(1.0) } else { 0.0 });
    if r.border_widths.iter().zip(r.border_colors).any(|(&v, c)| v > 0.0 && visible(c)) {
        picture.paint(place, r.opacity, |x, y| {
            let side = [(y, top), (w - x, right), (h - y, bottom), (x, left)]
                .iter()
                .position(|&(distance, width)| width > 0.0 && distance <= width);
            match side {
                Some(i) if in_rounded(x, y, w, h, r.radius) => r.border_colors[i],
                _ => 0,
            }
        });
    }
    let (width, color, offset) = r.outline;
    if width > 0.0 && visible(color) {
        let width = width.max(1.0);
        let outer = place.grown(width + offset, 0.0, 0.0);
        picture.paint(&outer, r.opacity, |x, y| {
            let edge = x.min(y).min(outer.w - x).min(outer.h - y);
            if edge <= width { color } else { 0 }
        });
    }
}

/// CSS Images 3: the line goes through the middle and ends where the corners project to.
fn gradient_at(g: &GradientDto, x: f32, y: f32, w: f32, h: f32) -> u32 {
    let (sin, cos) = g.angle_deg.to_radians().sin_cos();
    let length = (w * sin).abs() + (h * cos).abs();
    let t = if length > 0.0 { ((x - w / 2.0) * sin - (y - h / 2.0) * cos) / length + 0.5 } else { 0.5 };
    let stops = || g.stops.iter().copied().zip(g.colors.iter().copied());
    let before = stops().take_while(|&(at, _)| at <= t).last();
    let after = stops().find(|&(at, _)| at > t);
    match (before, after) {
        (Some((p, a)), Some((q, b))) => {
            let k = (t - p) / (q - p);
            let (a, b) = (a.to_be_bytes(), b.to_be_bytes());
            u32::from_be_bytes(std::array::from_fn(|i| (f32::from(a[i]) * (1.0 - k) + f32::from(b[i]) * k).round() as u8))
        }
        (Some((_, c)), None) | (None, Some((_, c))) => c,
        (None, None) => 0,
    }
}

fn draw_svg(picture: &mut Picture, place: &Place, opacity: f32, xml: &str, current_color: u32) {
    let (w, h) = (place.w.ceil(), place.h.ceil());
    if !(1.0..=4096.0).contains(&w) || !(1.0..=4096.0).contains(&h) {
        return;
    }
    let Some(svg) = SvgElement::parse(xml) else { return };
    let [a, r, g, b] = current_color.to_be_bytes().map(|v| f64::from(v) / 255.0);
    let size = Size::new(place.w.into(), place.h.into());
    let Some(image) = bake_svg::rasterize(&svg, size, w as u32, h as u32, Transform::IDENTITY, SvgRgba { r, g, b, a }) else {
        return;
    };
    picture.paint(place, opacity, |x, y| {
        let (x, y) = ((x as usize).min(w as usize - 1), (y as usize).min(h as usize - 1));
        let i = (y * w as usize + x) * 4;
        let [r, g, b, a] = [image.data[i], image.data[i + 1], image.data[i + 2], image.data[i + 3]];
        // The raster has its colors premultiplied.
        let plain = |v: u8| if a == 0 { 0 } else { ((u32::from(v) * 255 + u32::from(a) / 2) / u32::from(a)).min(255) as u8 };
        u32::from_be_bytes([a, plain(r), plain(g), plain(b)])
    });
}

fn parse(payload: &str) -> Value {
    serde_json::from_str(payload).unwrap_or(Value::Null)
}

fn has_items(data: &Value, key: &str) -> bool {
    data[key].as_array().is_some_and(|items| !items.is_empty())
}

/// A title, a subtitle or an item. The bar itself can have the color of the page.
fn header_shows(payload: &str) -> bool {
    let data = parse(payload);
    ["title", "subtitle"].iter().any(|key| data[key].as_str().is_some_and(|s| !s.trim().is_empty()))
        || has_items(&data, "leftItems")
        || has_items(&data, "rightItems")
}
