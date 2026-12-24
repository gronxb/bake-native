//! CSS box decorations on the shared rasterizer (feature `raster`): rounded backgrounds, borders
//! and outlines, box shadows and blurred text-shadow masks, drawn the way Blink records them and
//! Skia's CPU backend rasterizes them (`SkRRect` paths filled with the analytic AA of
//! `skia::aaa`, Blink's stroked-rrect fast path for even borders, `SkBlurMask::BlurRect` for
//! blurred rects and `SkMaskBlurFilter` for every other blurred mask). A host that draws boxes
//! with its own 2D API (Direct2D) gets other edge coverage; drawing them here gives Chromium's.
//!
//! Coordinates are CSS px of the box; [`BoxCanvas::new`] maps them to the bitmap like
//! [`crate::rasterize_at`] (device scale, pixel phase, whole-pixel device origin).

mod ring;
pub use ring::{RingHole, RingPart};

use crate::skia::{Dir, FillType, Matrix, SkPath};
use crate::{Raster, SvgRgba, Transform};

/// A rounded rectangle: `rect` (left, top, right, bottom) and the (x, y) radii of the top-left,
/// top-right, bottom-right and bottom-left corners, normalized as `SkRRect::setRectRadii`.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct RoundedRect {
    pub rect: (f32, f32, f32, f32),
    pub radii: [(f32, f32); 4],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Empty,
    Rect,
    Oval,
    Rounded,
}

impl RoundedRect {
    /// `SkRRect::setRectRadii`: a corner with a non-positive radius is square, radii that
    /// overflow a side are scaled down (`scaleRadii`, `SkScaleToSides::AdjustRadii`).
    pub fn new(x: f32, y: f32, w: f32, h: f32, radii: [(f32, f32); 4]) -> Self {
        let rect = (x, y, x + w, y + h);
        let mut r = radii.map(|(rx, ry)| if rx > 0.0 && ry > 0.0 && rx.is_finite() && ry.is_finite() { (rx, ry) } else { (0.0, 0.0) });
        if !(w > 0.0 && h > 0.0) {
            return Self { rect, radii: [(0.0, 0.0); 4] };
        }
        let (wd, hd) = (rect.2 as f64 - rect.0 as f64, rect.3 as f64 - rect.1 as f64);
        let min_scale = |a: f32, b: f32, limit: f64, cur: f64| if a as f64 + b as f64 > limit { cur.min(limit / (a as f64 + b as f64)) } else { cur };
        let mut scale = 1.0f64;
        scale = min_scale(r[0].0, r[1].0, wd, scale);
        scale = min_scale(r[1].1, r[2].1, hd, scale);
        scale = min_scale(r[2].0, r[3].0, wd, scale);
        scale = min_scale(r[3].1, r[0].1, hd, scale);
        if scale < 1.0 {
            let adjust = |limit: f64, a: &mut f32, b: &mut f32| {
                *a = (*a as f64 * scale) as f32;
                *b = (*b as f64 * scale) as f32;
                if (*a + *b) as f64 > limit {
                    let (min, max) = if *a > *b { (b, a) } else { (a, b) };
                    let mut new_max = (limit - *min as f64) as f32;
                    while (new_max + *min) as f64 > limit {
                        new_max = next_toward_zero(new_max);
                    }
                    *max = new_max;
                }
            };
            let (mut a, mut b) = (r[0].0, r[1].0);
            adjust(wd, &mut a, &mut b);
            (r[0].0, r[1].0) = (a, b);
            let (mut a, mut b) = (r[1].1, r[2].1);
            adjust(hd, &mut a, &mut b);
            (r[1].1, r[2].1) = (a, b);
            let (mut a, mut b) = (r[2].0, r[3].0);
            adjust(wd, &mut a, &mut b);
            (r[2].0, r[3].0) = (a, b);
            let (mut a, mut b) = (r[3].1, r[0].1);
            adjust(hd, &mut a, &mut b);
            (r[3].1, r[0].1) = (a, b);
        }
        for c in &mut r {
            if c.0 <= 0.0 || c.1 <= 0.0 {
                *c = (0.0, 0.0);
            }
        }
        Self { rect, radii: r }
    }

    /// A rectangle (square corners).
    pub fn rect(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self::new(x, y, w, h, [(0.0, 0.0); 4])
    }

    fn width(&self) -> f32 {
        self.rect.2 - self.rect.0
    }

    fn height(&self) -> f32 {
        self.rect.3 - self.rect.1
    }

    pub fn is_empty(&self) -> bool {
        !(self.width() > 0.0 && self.height() > 0.0)
    }

    /// `SkRRect::computeType`, reduced to what decides how it is drawn.
    fn kind(&self) -> Kind {
        if self.is_empty() {
            return Kind::Empty;
        }
        let r = &self.radii;
        if r.iter().all(|c| c.0 == 0.0 || c.1 == 0.0) {
            return Kind::Rect;
        }
        if r.iter().all(|c| *c == r[0]) && r[0].0 >= self.width() * 0.5 && r[0].1 >= self.height() * 0.5 {
            return Kind::Oval;
        }
        Kind::Rounded
    }

    /// `SkRRect::inset` (radii of rounded corners shrink, a degenerate rect is empty).
    pub fn inset(&self, dx: f32, dy: f32) -> Self {
        let (l, t, r, b) = (self.rect.0 + dx, self.rect.1 + dy, self.rect.2 - dx, self.rect.3 - dy);
        if r <= l || b <= t {
            return Self { rect: (l, t, l, t), radii: [(0.0, 0.0); 4] };
        }
        let radii = self.radii.map(|(x, y)| (if x != 0.0 { x - dx } else { x }, if y != 0.0 { y - dy } else { y }));
        Self::new(l, t, r - l, b - t, radii)
    }

    /// `SkPath::addRRect(rrect)` (clockwise, legacy start index 6) into `path`.
    fn add_to(&self, path: &mut SkPath) {
        match self.kind() {
            Kind::Empty => {}
            Kind::Rect => path.add_rect(self.rect, Dir::Cw, 3),
            Kind::Oval => path.add_oval(self.rect, Dir::Cw, 3),
            Kind::Rounded => path.add_rrect_radii(self.rect, self.radii, Dir::Cw, 6),
        }
    }

    /// The path `SkCanvas::drawRRect` fills (a rect or oval is drawn as one).
    fn draw_path(&self) -> SkPath {
        let mut p = SkPath::new();
        match self.kind() {
            Kind::Empty => {}
            Kind::Rect => p.add_rect(self.rect, Dir::Cw, 0),
            Kind::Oval => p.add_oval(self.rect, Dir::Cw, 1),
            Kind::Rounded => p.add_rrect_radii(self.rect, self.radii, Dir::Cw, 6),
        }
        p
    }
}

fn next_toward_zero(v: f32) -> f32 {
    if v == 0.0 {
        return v;
    }
    f32::from_bits(v.to_bits() - 1)
}

/// Premultiplied 8-bit color (`SkColor4f` premultiplied, then to bytes).
fn premul(c: SvgRgba) -> [u16; 4] {
    let f = |v: f64| if v.is_nan() { 0.0 } else { v.clamp(0.0, 1.0) as f32 };
    let a = f(c.a);
    let b = |v: f32| (v * 255.0 + 0.5) as u16;
    [b(f(c.r) * a), b(f(c.g) * a), b(f(c.b) * a), b(a)]
}

/// Skia lowp's `div255` approximation.
#[inline]
fn div255(v: u32) -> u32 {
    (v + 255) >> 8
}

/// `SkMulDiv255Round`.
#[inline]
fn mul_div255_round(a: u32, b: u32) -> u32 {
    let p = a * b + 128;
    (p + (p >> 8)) >> 8
}

/// A coverage mask over device pixels `left .. left + width`, `top .. top + height` (bitmap
/// pixels, not absolute device pixels).
struct Coverage {
    left: i32,
    top: i32,
    width: i32,
    height: i32,
    data: Vec<u8>,
}

impl Coverage {
    fn at(&self, x: i32, y: i32) -> u8 {
        if x < self.left || y < self.top || x >= self.left + self.width || y >= self.top + self.height {
            return 0;
        }
        self.data[((y - self.top) * self.width + (x - self.left)) as usize]
    }
}

/// How a shadow is clipped: Blink clips an outer shadow out of the border box and an inset
/// shadow into the padding box.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ShadowClip {
    Outside(RoundedRect),
    Inside(RoundedRect),
}

/// A premultiplied RGBA bitmap CSS box decorations are drawn into (see the module docs).
pub struct BoxCanvas {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
    /// Box px to absolute device px (the bitmap's origin added).
    matrix: Matrix,
    origin: (i32, i32),
    res_scale: f32,
    /// Open clip layers: the pixels under them and the clip coverage.
    layers: Vec<(Vec<u8>, Coverage)>,
}

impl BoxCanvas {
    /// A `width` × `height` bitmap; `transform` maps box px to bitmap px and `device_origin` is
    /// the bitmap's top-left pixel in device space (as [`crate::rasterize_at`]).
    pub fn new(width: u32, height: u32, transform: Transform, device_origin: (i32, i32)) -> Option<Self> {
        if width == 0 || height == 0 || width > 16384 || height > 16384 {
            return None;
        }
        let (ox, oy) = (device_origin.0 as f32, device_origin.1 as f32);
        let matrix = Matrix {
            sx: transform.a as f32,
            kx: transform.c as f32,
            tx: transform.tx as f32 + ox,
            ky: transform.b as f32,
            sy: transform.d as f32,
            ty: transform.ty as f32 + oy,
        };
        let sx = (matrix.sx * matrix.sx + matrix.ky * matrix.ky).sqrt();
        let sy = (matrix.kx * matrix.kx + matrix.sy * matrix.sy).sqrt();
        let s = sx.max(sy);
        Some(Self {
            width,
            height,
            pixels: vec![0; width as usize * height as usize * 4],
            matrix,
            origin: device_origin,
            res_scale: if s.is_finite() && s > 0.0 { s } else { 1.0 },
            layers: Vec::new(),
        })
    }

    /// The pixels drawn (clip layers still open are dropped).
    pub fn finish(mut self) -> Raster {
        while let Some((under, _)) = self.layers.pop() {
            self.pixels = under;
        }
        Raster { width: self.width, height: self.height, data: self.pixels }
    }

    /// The bitmap size and its top-left pixel in device space.
    pub fn size_and_origin(&self) -> (u32, u32, (i32, i32)) {
        (self.width, self.height, self.origin)
    }

    /// Nothing drawn yet (or only transparent pixels).
    pub fn is_blank(&self) -> bool {
        self.pixels.iter().skip(3).step_by(4).all(|&a| a == 0)
    }

    /// Coverage of a box-space path, in the bitmap, grown by `margin` px on every side.
    fn coverage(&self, path: &SkPath, margin: i32) -> Option<Coverage> {
        let mut device = path.clone();
        device.transform(&self.matrix);
        self.device_coverage(&device, margin)
    }

    fn device_coverage(&self, device: &SkPath, margin: i32) -> Option<Coverage> {
        let (l, t, r, b) = device.bounds()?;
        let (ox, oy) = self.origin;
        let lim = 1 << 20;
        let x0 = ((l.floor() as i32).clamp(-lim, lim) - ox - 1 - margin).max(-margin);
        let y0 = ((t.floor() as i32).clamp(-lim, lim) - oy - 1 - margin).max(-margin);
        let x1 = ((r.ceil() as i32).clamp(-lim, lim) - ox + 1 + margin).min(self.width as i32 + margin);
        let y1 = ((b.ceil() as i32).clamp(-lim, lim) - oy + 1 + margin).min(self.height as i32 + margin);
        if x0 >= x1 || y0 >= y1 {
            return None;
        }
        let (width, height) = (x1 - x0, y1 - y0);
        let mut data = vec![0u8; width as usize * height as usize];
        {
            let o = (ox + x0, oy + y0);
            let mut target = crate::skia::aaa::Target { data: &mut data, width, origin: o, clip: (o.0, o.1, o.0 + width, o.1 + height), touched: None };
            crate::skia::aaa::fill_path(device, &mut target);
        }
        Some(Coverage { left: x0, top: y0, width, height, data })
    }

    /// Paints `color` through `coverage` (times the open clip layer's clip): Skia lowp's
    /// `scale_u8` + `srcover`.
    fn blend(&mut self, coverage: &Coverage, color: SvgRgba, clip: Option<&Coverage>) {
        let src = premul(color);
        if src[3] == 0 {
            return;
        }
        let (w, h) = (self.width as i32, self.height as i32);
        let x0 = coverage.left.max(0);
        let y0 = coverage.top.max(0);
        let x1 = (coverage.left + coverage.width).min(w);
        let y1 = (coverage.top + coverage.height).min(h);
        for y in y0..y1 {
            let row = ((y - coverage.top) * coverage.width) as usize;
            for x in x0..x1 {
                let mut c = coverage.data[row + (x - coverage.left) as usize] as u32;
                if let Some(clip) = clip {
                    c = mul_div255_round(c, clip.at(x, y) as u32);
                }
                if c == 0 {
                    continue;
                }
                let i = (y as usize * self.width as usize + x as usize) * 4;
                let s = src.map(|v| if c == 255 { v as u32 } else { div255(v as u32 * c) });
                let inv = 255 - s[3];
                for k in 0..4 {
                    let d = self.pixels[i + k] as u32;
                    self.pixels[i + k] = (s[k] + div255(d * inv)).min(255) as u8;
                }
            }
        }
    }

    fn fill_path(&mut self, path: &SkPath, color: SvgRgba) {
        if let Some(c) = self.coverage(path, 0) {
            self.blend(&c, color, None);
        }
    }

    /// `drawRRect` filled with `color`.
    pub fn fill_rrect(&mut self, shape: &RoundedRect, color: SvgRgba) {
        if shape.is_empty() {
            return;
        }
        self.fill_path(&shape.draw_path(), color);
    }

    /// Skia's `SkDrawTreatAsHairline`: under a scale / translate matrix, a stroke no wider
    /// than a device pixel is drawn as an anti-aliased hairline (`SkScan::AntiHairPath`, the
    /// device path's conics as quadratics within 1/4 px) with the color's alpha times the
    /// mapped width. A 1px border at 1x is one. tiny-skia ports that scan converter. False when
    /// the stroke is not a hairline (nothing drawn).
    fn hairline(&mut self, path: &SkPath, width: f32, color: SvgRgba) -> bool {
        let m = self.matrix;
        if m.kx != 0.0 || m.ky != 0.0 {
            return false;
        }
        let (l0, l1) = ((width * m.sx).abs(), (width * m.sy).abs());
        if !(l0 <= 1.0 && l1 <= 1.0) {
            return false;
        }
        let coverage = (l0 + l1) / 2.0;
        let mut device = path.clone();
        device.transform(&Matrix { tx: m.tx - self.origin.0 as f32, ty: m.ty - self.origin.1 as f32, ..m });
        let mut b = tiny_skia::PathBuilder::new();
        let pt = |p: crate::skia::Pt| crate::Point::new(p.x as f64, p.y as f64);
        for seg in device.segments() {
            use crate::skia::Seg;
            match seg {
                Seg::Move(p) => b.move_to(p.x, p.y),
                Seg::Line(_, p) => b.line_to(p.x, p.y),
                Seg::Quad([_, c, p]) => b.quad_to(c.x, c.y, p.x, p.y),
                Seg::Conic([p0, c, p1], w) => {
                    for (q, e) in crate::path::conic_quads(pt(p0), pt(c), pt(p1), w as f64, 0.25) {
                        b.quad_to(q.x as f32, q.y as f32, e.x as f32, e.y as f32);
                    }
                }
                Seg::Cubic([_, c1, c2, p]) => b.cubic_to(c1.x, c1.y, c2.x, c2.y, p.x, p.y),
                Seg::Close => b.close(),
            }
        }
        let Some(path) = b.finish() else { return true };
        let f = |v: f64| if v.is_nan() { 0.0 } else { v.clamp(0.0, 1.0) as f32 };
        let Some(c) = tiny_skia::Color::from_rgba(f(color.r), f(color.g), f(color.b), f(color.a) * coverage) else { return true };
        let paint = tiny_skia::Paint { shader: tiny_skia::Shader::SolidColor(c), anti_alias: true, ..tiny_skia::Paint::default() };
        let stroke = tiny_skia::Stroke { width: 0.0, ..tiny_skia::Stroke::default() };
        if let Some(mut pixmap) = tiny_skia::PixmapMut::from_bytes(&mut self.pixels, self.width, self.height) {
            pixmap.stroke_path(&path, &paint, &stroke, tiny_skia::Transform::identity(), None);
        }
        true
    }

    /// A rectangle filled with `color` (a background under a rounded clip layer).
    pub fn fill_rect(&mut self, x: f32, y: f32, w: f32, h: f32, color: SvgRgba) {
        if w > 0.0 && h > 0.0 {
            let mut p = SkPath::new();
            p.add_rect((x, y, x + w, y + h), Dir::Cw, 0);
            self.fill_path(&p, color);
        }
    }

    /// Starts a layer clipped (with anti-aliasing) to `clip` when it ends: Blink's background
    /// bleed avoidance by a clip layer.
    pub fn begin_clip_layer(&mut self, clip: &RoundedRect) {
        let coverage = self.coverage(&clip.draw_path(), 0).unwrap_or(Coverage { left: 0, top: 0, width: 0, height: 0, data: Vec::new() });
        let under = std::mem::replace(&mut self.pixels, vec![0; self.width as usize * self.height as usize * 4]);
        self.layers.push((under, coverage));
    }

    /// Composites the layer [`Self::begin_clip_layer`] started through its clip.
    pub fn end_clip_layer(&mut self) {
        let Some((under, clip)) = self.layers.pop() else { return };
        let layer = std::mem::replace(&mut self.pixels, under);
        let w = self.width as i32;
        for y in 0..self.height as i32 {
            for x in 0..w {
                let c = clip.at(x, y) as u32;
                if c == 0 {
                    continue;
                }
                let i = (y as usize * self.width as usize + x as usize) * 4;
                let s: [u32; 4] = core::array::from_fn(|k| if c == 255 { layer[i + k] as u32 } else { div255(layer[i + k] as u32 * c) });
                if s[3] == 0 {
                    continue;
                }
                let inv = 255 - s[3];
                for k in 0..4 {
                    let d = self.pixels[i + k] as u32;
                    self.pixels[i + k] = (s[k] + div255(d * inv)).min(255) as u8;
                }
            }
        }
    }

    /// One CSS box shadow: `shape` (box px, before the offset) blurred with Blink's sigma
    /// (`blur / 2`, in box px) and moved by `offset`, in `color`, clipped by `clip`. `ring` is
    /// the outer rect of an inset shadow's `FillRectWithRoundedHole` (`shape` is then its hole).
    pub fn shadow(&mut self, shape: &RoundedRect, ring: Option<(f32, f32, f32, f32)>, sigma: f32, offset: (f32, f32), color: SvgRgba, clip: ShadowClip) {
        if premul(color)[3] == 0 {
            return;
        }
        let sigma_px = (sigma * self.res_scale).min(128.0);
        let mut path = SkPath::new();
        match ring {
            Some((l, t, r, b)) => {
                path.add_rect((l, t, r, b), Dir::Cw, 3);
                if !shape.is_empty() {
                    shape.add_to(&mut path);
                }
                path.fill = FillType::EvenOdd;
            }
            None => path = shape.draw_path(),
        }
        let mut device = path.clone();
        let mut m = self.matrix;
        m.tx += offset.0 * m.sx + offset.1 * m.kx;
        m.ty += offset.0 * m.ky + offset.1 * m.sy;
        device.transform(&m);
        let mask = if 3.0 * sigma_px <= 1.0 {
            self.device_coverage(&device, 0)
        } else if ring.is_none() && shape.kind() == Kind::Rect {
            device.bounds().and_then(|b| self.blur_rect(b, sigma_px))
        } else {
            let border = blur_border(sigma_px as f64);
            self.device_coverage(&device, border).map(|c| blur_coverage(&c, sigma_px as f64, border))
        };
        let Some(mask) = mask else { return };
        let clip_cov = match clip {
            ShadowClip::Outside(r) | ShadowClip::Inside(r) => self.coverage(&r.draw_path(), 0),
        };
        let mut mask = mask;
        for y in 0..mask.height {
            for x in 0..mask.width {
                let i = (y * mask.width + x) as usize;
                let c = clip_cov.as_ref().map_or(0, |c| c.at(mask.left + x, mask.top + y)) as u32;
                let keep = match clip {
                    ShadowClip::Outside(_) => 255 - c,
                    ShadowClip::Inside(_) => c,
                };
                mask.data[i] = mul_div255_round(mask.data[i] as u32, keep) as u8;
            }
        }
        self.blend(&mask, color, None);
    }

    /// `SkBlurMask::BlurRect` of a device-space rect, in the bitmap.
    fn blur_rect(&self, (l, t, r, b): (f32, f32, f32, f32), sigma: f32) -> Option<Coverage> {
        let profile_size = (6.0 * sigma).ceil() as i32;
        if profile_size <= 0 {
            return None;
        }
        let pad = profile_size / 2;
        let (bl, bt) = ((l - pad as f32).round() as i32, (t - pad as f32).round() as i32);
        let (br, bb) = ((r + pad as f32).round() as i32, (b + pad as f32).round() as i32);
        let (dw, dh) = (br - bl, bb - bt);
        if dw <= 0 || dh <= 0 || dw > 1 << 15 || dh > 1 << 15 {
            return None;
        }
        let profile = blur_profile(profile_size, sigma);
        let hs = blurred_scanline(&profile, dw as u32, sigma);
        let vs = blurred_scanline(&profile, dh as u32, sigma);
        let mut data = vec![0u8; (dw * dh) as usize];
        for y in 0..dh as usize {
            for x in 0..dw as usize {
                data[y * dw as usize + x] = mul_div255_round(hs[x] as u32, vs[y] as u32) as u8;
            }
        }
        Some(Coverage { left: bl - self.origin.0, top: bt - self.origin.1, width: dw, height: dh, data })
    }

    /// Paints an A8 mask (`coverage`, `width` px wide, its top-left pixel at `left`, `top` in the
    /// bitmap) blurred with `sigma` device px (`SkMaskBlurFilter`) in `color`: a text shadow's
    /// glyph coverage.
    pub fn blurred_mask(&mut self, coverage: &[u8], width: u32, left: i32, top: i32, sigma: f32, color: SvgRgba) {
        if width == 0 || coverage.len() < width as usize {
            return;
        }
        let height = (coverage.len() / width as usize) as i32;
        let sigma = sigma.min(128.0) as f64;
        let src = Coverage { left, top, width: width as i32, height, data: coverage[..(width as usize * height as usize)].to_vec() };
        let mask = if 3.0 * sigma <= 1.0 { src } else { blur_coverage(&src, sigma, blur_border(sigma)) };
        self.blend(&mask, color, None);
    }
}

// MARK: Blur

/// The extra pixels on each side a mask blur of `sigma` reaches (its output is that much
/// bigger than its input in `SkMaskBlurFilter`).
fn blur_border(sigma: f64) -> i32 {
    if 3.0 * sigma <= 1.0 {
        0
    } else if sigma < 2.0 {
        gauss_kernel(sigma).len() as i32 - 1
    } else {
        PlanGauss::new(sigma).border
    }
}

/// `SkGaussFilter`: the discrete Gaussian e^{-t} I_n(t), t = sigma², from the modified Bessel
/// functions, normalized; [0] is the centre.
fn gauss_kernel(sigma: f64) -> Vec<f64> {
    let var = sigma * sigma;
    let bessel_i0 = |t: f64| {
        let q = t * t / 4.0;
        let (mut sum, mut factor, mut k) = (1.0, 1.0, 1.0);
        while factor > 1.0 / 1_000_000.0 {
            factor *= q / (k * k);
            sum += factor;
            k += 1.0;
        }
        sum
    };
    let bessel_i1 = |t: f64| {
        let q = t * t / 4.0;
        let mut sum = t / 2.0;
        let (mut factor, mut k) = (sum, 1.0);
        while factor > 1.0 / 1_000_000.0 {
            factor *= q / (k * (k + 1.0));
            sum += factor;
            k += 1.0;
        }
        sum
    };
    let e = (-var).exp();
    let mut g = vec![e * bessel_i0(var), e * bessel_i1(var)];
    let mut sum = g[0] + 2.0 * g[1];
    let two_over_var = 2.0 / var;
    while g.len() < 6 && *g.last().unwrap() > 1.0 / (2.0 * 255.0) {
        let n = g.len() - 1;
        let next = g[n - 1] - n as f64 * two_over_var * g[n];
        if next <= 0.0 {
            break;
        }
        g.push(next);
        sum += 2.0 * next;
    }
    g.iter().map(|v| v / sum).collect()
}

/// `SkMaskBlurFilter`'s triple box blur plan for sigma >= 2.
struct PlanGauss {
    widths: [usize; 3],
    border: i32,
    weight: u64,
}

impl PlanGauss {
    fn new(sigma: f64) -> Self {
        let possible = (sigma * 3.0 * (2.0 * std::f64::consts::PI).sqrt() / 4.0 + 0.5).floor() as i64;
        let window = possible.max(1) as usize;
        let odd = window & 1 == 1;
        let border = if odd { 3 * ((window - 1) / 2) } else { 3 * (window / 2) - 1 } as i32;
        let (w2, w3) = ((window * window) as f64, (window * window * window) as f64);
        let divisor = if odd { w3 } else { w3 + w2 };
        Self { widths: [window, window, if odd { window } else { window + 1 }], border, weight: (1.0 / divisor * (1u64 << 32) as f64).round() as u64 }
    }
}

/// One direction of a blur over `src` (`n` values): `n + 2 * border` values out.
fn blur_line(src: &[u8], out: &mut [u8], kernel: &Kernel) {
    match kernel {
        Kernel::Box(plan) => {
            // Three running box sums over the zero-padded input: Skia's cascaded sums.
            let n = src.len();
            let total = n + 2 * plan.border as usize;
            let [w0, w1, w2] = plan.widths;
            let mut b0 = vec![0u32; w0];
            let mut b1 = vec![0u32; w1];
            let mut b2 = vec![0u32; w2];
            let (mut s0, mut s1, mut s2) = (0u32, 0u32, 0u32);
            for (j, o) in out.iter_mut().enumerate().take(total) {
                let lead = if j < n { src[j] as u32 } else { 0 };
                s0 += lead;
                s0 -= b0[j % w0];
                b0[j % w0] = lead;
                s1 += s0;
                s1 -= b1[j % w1];
                b1[j % w1] = s0;
                s2 += s1;
                s2 -= b2[j % w2];
                b2[j % w2] = s1;
                *o = ((plan.weight * s2 as u64 + (1u64 << 31)) >> 32).min(255) as u8;
            }
        }
        Kernel::Gauss(w) => {
            let r = w.len() as i64 - 1;
            let n = src.len() as i64;
            for (j, o) in out.iter_mut().enumerate() {
                let c = j as i64 - r;
                let mut sum = 0u32;
                for k in -r..=r {
                    let i = c + k;
                    if i >= 0 && i < n {
                        sum += w[k.unsigned_abs() as usize] * src[i as usize] as u32;
                    }
                }
                *o = ((sum + (1 << 15)) >> 16).min(255) as u8;
            }
        }
    }
}

enum Kernel {
    Box(PlanGauss),
    Gauss(Vec<u32>),
}

/// `SkMaskBlurFilter::blur` of `src`: `border` px bigger on every side, as Skia's output mask.
fn blur_coverage(src: &Coverage, sigma: f64, border: i32) -> Coverage {
    let kernel = if sigma < 2.0 {
        Kernel::Gauss(gauss_kernel(sigma).iter().map(|v| (v * 65536.0).round() as u32).collect())
    } else {
        Kernel::Box(PlanGauss::new(sigma))
    };
    let (iw, ih) = (src.width as usize, src.height as usize);
    let (ow, oh) = (iw + 2 * border as usize, ih + 2 * border as usize);
    // Horizontal pass on the input rows, then vertical.
    let mut tmp = vec![0u8; ow * ih];
    for y in 0..ih {
        blur_line(&src.data[y * iw..(y + 1) * iw], &mut tmp[y * ow..(y + 1) * ow], &kernel);
    }
    let mut data = vec![0u8; ow * oh];
    let mut col = vec![0u8; ih];
    let mut out = vec![0u8; oh];
    for x in 0..ow {
        for y in 0..ih {
            col[y] = tmp[y * ow + x];
        }
        blur_line(&col, &mut out, &kernel);
        for y in 0..oh {
            data[y * ow + x] = out[y];
        }
    }
    Coverage { left: src.left - border, top: src.top - border, width: ow as i32, height: oh as i32, data }
}

/// `SkBlurMask`'s `gaussianIntegral`: the integral of a Gaussian approximated by three cubics.
fn gaussian_integral(x: f32) -> f32 {
    if x > 1.5 {
        return 0.0;
    }
    if x < -1.5 {
        return 1.0;
    }
    let x2 = x * x;
    let x3 = x2 * x;
    if x > 0.5 {
        return 0.5625 - (x3 / 6.0 - 3.0 * x2 * 0.25 + 1.125 * x);
    }
    if x > -0.5 {
        return 0.5 - (0.75 * x - x3 / 3.0);
    }
    0.4375 + (-x3 / 6.0 - 3.0 * x2 * 0.25 - 1.125 * x)
}

/// `SkBlurMask::ComputeBlurProfile`.
fn blur_profile(size: i32, sigma: f32) -> Vec<u8> {
    let center = size >> 1;
    let invr = 1.0 / (2.0 * sigma);
    let mut p = vec![0u8; size as usize];
    p[0] = 255;
    for x in 1..size {
        let scaled = (center - x) as f32 - 0.5;
        let gi = gaussian_integral(scaled * invr);
        p[x as usize] = 255 - (255.0 * gi) as u8;
    }
    p
}

/// `SkBlurMask::ComputeBlurredScanline`.
fn blurred_scanline(profile: &[u8], width: u32, sigma: f32) -> Vec<u8> {
    let profile_size = (6.0 * sigma).ceil() as i64;
    let sw = width as i64 - profile_size;
    let center = (profile_size & !1) - 1;
    let w = sw - center;
    (0..width as i64)
        .map(|x| {
            if profile_size <= sw {
                let dx = (((x << 1) + 1) - width as i64).abs() - w;
                let ox = (dx >> 1).max(0) as usize;
                profile.get(ox).copied().unwrap_or(0)
            } else {
                let span = sw as f32 / (2.0 * sigma);
                let gi_x = 1.5 - (x as f32 + 0.5) / (2.0 * sigma);
                (255.0 * (gaussian_integral(gi_x) - gaussian_integral(gi_x + span))) as u8
            }
        })
        .collect()
}

/// A `0xRRGGBBAA` color.
fn rgba_u32(c: u32) -> SvgRgba {
    let f = |s: u32| ((c >> s) & 255) as f64 / 255.0;
    SvgRgba::new(f(24), f(16), f(8), f(0))
}

/// The plain decorations of a `w` × `h` border box (box px): its background color and a border
/// of one color, with `radii` (top-left, top-right, bottom-right, bottom-left; CSS clamps them
/// here) and `border` widths (top, right, bottom, left). Colors are `0xRRGGBBAA` (alpha 0: none).
/// Blink's order and shapes, as `BoxPainterBase` records them for a box without shadows,
/// gradients or background images: the background (inset by half the border where an opaque
/// border hides its edge, under a clip layer with the border where it does not: background
/// bleed avoidance), then the border ring. The hosts that draw boxes with their own 2D API
/// (Core Animation, Direct2D) get other edge coverage; this gives Chromium's.
pub fn paint_plain_box(canvas: &mut BoxCanvas, w: f32, h: f32, radii: [f32; 4], border: [f32; 4], border_color: u32, background: u32) {
    if !(w > 0.0 && h > 0.0) {
        return;
    }
    let r = crate::clamp_border_radii(w.into(), h.into(), radii.map(f64::from)).map(|v| v as f32);
    let outer = RoundedRect::new(0.0, 0.0, w, h, r.map(|v| (v, v)));
    let [bt, br, bb, bl] = border.map(|v| v.max(0.0));
    let has_border = bt > 0.0 || br > 0.0 || bb > 0.0 || bl > 0.0;
    let ring = has_border && border_color & 255 != 0;
    let rounded = r.iter().any(|&v| v > 0.0);
    let background = (background & 255 != 0).then_some(background);
    // Blink's background bleed avoidance (a rounded box with a border and a background).
    let obscured = has_border && [bt, br, bb, bl].iter().all(|&v| v > 0.0) && border_color & 255 == 255;
    let clip_layer = rounded && has_border && background.is_some() && !obscured && ring;
    if clip_layer {
        canvas.begin_clip_layer(&outer);
        canvas.fill_rect(0.0, 0.0, w, h, rgba_u32(background.unwrap_or(0)));
    } else if let Some(bg) = background {
        let shape = if has_border && obscured && rounded {
            let (l, t, rr, b) = (bl / 2.0, bt / 2.0, br / 2.0, bb / 2.0);
            RoundedRect::new(
                l,
                t,
                w - l - rr,
                h - t - b,
                [
                    ((r[0] - l).max(0.0), (r[0] - t).max(0.0)),
                    ((r[1] - rr).max(0.0), (r[1] - t).max(0.0)),
                    ((r[2] - rr).max(0.0), (r[2] - b).max(0.0)),
                    ((r[3] - l).max(0.0), (r[3] - b).max(0.0)),
                ],
            )
        } else {
            outer
        };
        canvas.fill_rrect(&shape, rgba_u32(bg));
    }
    if ring {
        let inner = RoundedRect::new(
            bl,
            bt,
            (w - bl - br).max(0.0),
            (h - bt - bb).max(0.0),
            [
                ((r[0] - bl).max(0.0), (r[0] - bt).max(0.0)),
                ((r[1] - br).max(0.0), (r[1] - bt).max(0.0)),
                ((r[2] - br).max(0.0), (r[2] - bb).max(0.0)),
                ((r[3] - bl).max(0.0), (r[3] - bb).max(0.0)),
            ],
        );
        // Under the clip layer the clip draws the outer edge: the ring's outside is the square
        // border box (Chromium 159: a translucent 1px border over a background, every corner
        // pixel within 2/255 this way; the rounded ring through the clip was 17 off).
        let ring_outer = if clip_layer { RoundedRect::rect(0.0, 0.0, w, h) } else { outer };
        canvas.fill_ring(&ring_outer, &inner, rgba_u32(border_color));
    }
    if clip_layer {
        canvas.end_clip_layer();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn huge_plain_box_radii_match_their_used_radii() {
        let render = |radii| {
            let mut canvas = canvas(100, 20);
            paint_plain_box(&mut canvas, 100.0, 20.0, radii, [0.0; 4], 0, 0xff00_00ff);
            canvas.pixels
        };
        let max = f32::MAX;
        for (input, used) in [
            ([max; 4], [10.0; 4]),
            ([1e30; 4], [10.0; 4]),
            ([max, max / 2.0, 0.0, 0.0], [20.0, 10.0, 0.0, 0.0]),
            ([f32::INFINITY, f32::NAN, max, 0.0], [20.0, 0.0, 20.0, 0.0]),
        ] {
            assert_eq!(crate::clamp_border_radii(100.0, 20.0, input.map(f64::from)).map(|v| v as f32), used);
            assert!(render(input) == render(used), "{input:?} should render like {used:?}");
        }
    }

    #[test]
    fn plain_box_matches_chromium_under_a_clip_layer() {
        // examples/app's selected segment at 1x (macOS phone, light): 165 × 34 at a whole px,
        // `border: 1px solid rgba(0, 0, 0, 0.2)` (not opaque: Blink's clip layer),
        // `border-radius: 6px`, background #fff, on #f9f9f9. Green channel of Chromium 159's
        // capture at the top-left corner.
        let chromium: [[u8; 9]; 7] = [
            [249, 249, 249, 232, 218, 208, 204, 204, 204],
            [249, 243, 216, 220, 245, 252, 255, 255, 255],
            [249, 214, 228, 255, 255, 255, 255, 255, 255],
            [231, 217, 255, 255, 255, 255, 255, 255, 255],
            [216, 242, 255, 255, 255, 255, 255, 255, 255],
            [208, 252, 255, 255, 255, 255, 255, 255, 255],
            [204, 255, 255, 255, 255, 255, 255, 255, 255],
        ];
        let mut c = canvas(20, 20);
        paint_plain_box(&mut c, 165.0, 34.0, [6.0; 4], [1.0; 4], 0x0000_0033, 0xffff_ffff);
        let got: Vec<Vec<i32>> = (0..7)
            .map(|y| (0..9).map(|x| { let i = (y * 20 + x) * 4; c.pixels[i + 1] as i32 + (249 * (255 - c.pixels[i + 3] as i32) + 127) / 255 }).collect())
            .collect();
        let worst = chromium.iter().zip(&got).flat_map(|(a, b)| a.iter().zip(b).map(|(&a, &b)| (a as i32 - b).abs())).max().unwrap();
        assert!(worst <= 2, "worst green difference {worst}: {got:?}");
    }

    #[test]
    fn plain_box_matches_chromium_at_a_rounded_border() {
        // examples/app Transit's selected station at 1x (macOS phone, light): 112.67 × 34 at a
        // whole px, `border: 1px solid #e8304a`, `border-radius: 10px`, background
        // rgba(232, 48, 74, 0.1), on white. Green channel of Chromium 159's capture at the
        // top-left corner, rows 0-10 from the box's top, columns 0-11 from its left.
        let chromium: [[u8; 12]; 11] = [
            [255, 255, 255, 255, 255, 255, 185, 145, 104, 66, 48, 48],
            [255, 255, 255, 255, 244, 101, 135, 146, 181, 216, 234, 234],
            [255, 255, 255, 200, 57, 185, 234, 234, 234, 234, 234, 234],
            [255, 255, 197, 105, 234, 234, 234, 234, 234, 234, 234, 234],
            [255, 244, 57, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [255, 100, 185, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [185, 136, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [145, 147, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [105, 181, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [66, 216, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234],
            [48, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234, 234],
        ];
        let mut c = canvas(40, 34);
        paint_plain_box(&mut c, 112.666_67, 34.0, [10.0; 4], [1.0; 4], 0xe830_4aff, 0xe830_4a1a);
        let mut worst = 0;
        for (y, row) in chromium.iter().enumerate() {
            for (x, &want) in row.iter().enumerate() {
                let i = (y * 40 + x) * 4;
                let (g, a) = (c.pixels[i + 1] as i32, c.pixels[i + 3] as i32);
                let over_white = g + (255 - a);
                worst = worst.max((over_white - want as i32).abs());
            }
        }
        let got: Vec<Vec<i32>> = (0..11).map(|y| (0..12).map(|x| { let i = (y * 40 + x) * 4; c.pixels[i + 1] as i32 + 255 - c.pixels[i + 3] as i32 }).collect()).collect();
        assert!(worst <= 2, "worst green difference {worst}: {got:?}");
    }

    fn canvas(w: u32, h: u32) -> BoxCanvas {
        BoxCanvas::new(w, h, Transform::new(1.0, 0.0, 0.0, 1.0, 0.0, 0.0), (0, 0)).unwrap()
    }

    fn alpha(c: &BoxCanvas, x: u32, y: u32) -> u8 {
        c.pixels[((y * c.width + x) * 4 + 3) as usize]
    }

    #[test]
    fn rounded_rect_normalizes_like_skrrect() {
        let r = RoundedRect::new(0.0, 0.0, 10.0, 10.0, [(8.0, 8.0), (8.0, 8.0), (0.0, 3.0), (2.0, 2.0)]);
        assert_eq!(r.radii[2], (0.0, 0.0));
        assert!(r.radii[0].0 + r.radii[1].0 <= 10.0);
        assert_eq!(RoundedRect::new(0.0, 0.0, 10.0, 10.0, [(5.0, 5.0); 4]).kind(), Kind::Oval);
        assert_eq!(RoundedRect::rect(0.0, 0.0, 4.0, 4.0).kind(), Kind::Rect);
    }

    #[test]
    fn filled_circle_is_solid_inside_and_clear_outside() {
        let mut c = canvas(20, 20);
        c.fill_rrect(&RoundedRect::new(0.0, 0.0, 20.0, 20.0, [(10.0, 10.0); 4]), SvgRgba::new(0.0, 0.0, 0.0, 1.0));
        assert_eq!(alpha(&c, 10, 10), 255);
        assert_eq!(alpha(&c, 0, 0), 0);
        let edge = alpha(&c, 1, 5);
        assert!(edge > 0 && edge < 255, "{edge}");
    }

    #[test]
    fn rect_shadow_is_symmetric_and_fades() {
        let mut c = canvas(60, 60);
        let shape = RoundedRect::rect(20.0, 20.0, 20.0, 20.0);
        c.shadow(&shape, None, 4.0, (0.0, 0.0), SvgRgba::new(0.0, 0.0, 0.0, 1.0), ShadowClip::Outside(shape));
        assert_eq!(alpha(&c, 30, 30), 0, "clipped out of the box");
        let (l, r) = (alpha(&c, 17, 30), alpha(&c, 42, 30));
        assert_eq!(l, r);
        assert!(l > alpha(&c, 12, 30));
    }

    #[test]
    fn mask_blur_keeps_the_mass() {
        for sigma in [1.0, 3.0, 6.0] {
            let border = blur_border(sigma);
            let n = 9 + 2 * border;
            let mut c = Coverage { left: 0, top: 0, width: n, height: n, data: vec![0; (n * n) as usize] };
            for y in 0..9 {
                for x in 0..9 {
                    c.data[((y + border) * n + x + border) as usize] = 255;
                }
            }
            let before: u32 = c.data.iter().map(|&v| v as u32).sum();
            let after: u32 = blur_coverage(&c, sigma, border).data.iter().map(|&v| v as u32).sum();
            let ratio = after as f64 / before as f64;
            assert!((0.95..1.05).contains(&ratio), "sigma {sigma}: {ratio}");
        }
    }
}
