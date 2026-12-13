//! Shared media decoding, source resolution (`data:`, `file://`, `asset://`, local paths,
//! `http://`, `https://`), JPEG EXIF orientation, background async decode store, and SVG /
//! transformed rasterization cache used by `BakeDesktopHost` and `BakeGpuiRootElement`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bake_core::style::Transform2D;
use gpui::RenderImage;
use smallvec::smallvec;

#[derive(Debug, Clone)]
pub enum DecodedMedia {
    Raster {
        image: Arc<RenderImage>,
        /// Straight BGRA8 pixel buffer retained for optional rotated/skewed resampling.
        bgra_pixels: Arc<Vec<u8>>,
        width: u32,
        height: u32,
    },
    Svg {
        xml: String,
        natural_w: f32,
        natural_h: f32,
    },
}

impl DecodedMedia {
    pub fn natural_size(&self) -> (f32, f32) {
        match self {
            DecodedMedia::Raster { width, height, .. } => {
                ((*width).max(1) as f32, (*height).max(1) as f32)
            }
            DecodedMedia::Svg {
                natural_w,
                natural_h,
                ..
            } => ((*natural_w).max(1.0), (*natural_h).max(1.0)),
        }
    }
}

#[derive(Debug, Clone)]
pub enum MediaCacheEntry {
    Pending,
    Ready(DecodedMedia),
    Failed(String),
}

impl MediaCacheEntry {
    fn for_paint(self, src: &str, redraw: impl FnOnce()) -> Option<DecodedMedia> {
        match self {
            Self::Ready(media) => Some(media),
            // A bundle decode may finish after paint but before Hermes starts
            // draining host events. Don't leave a held frame missing the asset.
            Self::Pending if src.starts_with("asset://") => {
                redraw();
                None
            }
            Self::Pending | Self::Failed(_) => None,
        }
    }
}

/// Thread-safe async decoded-media store shared between `BakeDesktopHost` (background workers)
/// and `SvgImageCache` / `BakeGpuiRootElement` (GPU paint thread).
#[derive(Debug, Clone, Default)]
pub struct SharedMediaCache {
    inner: Arc<Mutex<HashMap<String, MediaCacheEntry>>>,
}

impl SharedMediaCache {
    pub fn get(&self, src: &str) -> Option<MediaCacheEntry> {
        self.inner.lock().ok()?.get(src).cloned()
    }

    pub fn mark_pending_if_absent(&self, src: &str) -> Option<MediaCacheEntry> {
        let mut map = self.inner.lock().ok()?;
        if let Some(existing) = map.get(src) {
            return Some(existing.clone());
        }
        if map.len() > 256 {
            map.retain(|_, v| matches!(v, MediaCacheEntry::Pending));
        }
        map.insert(src.to_owned(), MediaCacheEntry::Pending);
        None
    }

    pub fn set_ready(&self, src: &str, media: DecodedMedia) {
        if let Ok(mut map) = self.inner.lock() {
            if map.len() > 256 {
                map.retain(|_, v| matches!(v, MediaCacheEntry::Pending));
            }
            map.insert(src.to_owned(), MediaCacheEntry::Ready(media));
        }
    }

    pub fn set_failed(&self, src: &str, err: String) {
        if let Ok(mut map) = self.inner.lock() {
            map.insert(src.to_owned(), MediaCacheEntry::Failed(err));
        }
    }

    pub fn pending_count(&self) -> usize {
        self.inner
            .lock()
            .map(|m| {
                m.values()
                    .filter(|v| matches!(v, MediaCacheEntry::Pending))
                    .count()
            })
            .unwrap_or(0)
    }
}

pub fn decode_base64_str(input: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(input.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;
    for &b in input.as_bytes() {
        let val = match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return None,
        };
        buf = (buf << 6) | val;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xFF) as u8);
        }
    }
    Some(out)
}

// `bake_svg::rasterize` outputs premultiplied RGBA8, while GPUI `RenderImage`
// blends straight BGRA8 (`SourceAlpha / OneMinusSourceAlpha`). Un-premultiply
// so anti-aliased light strokes on dark backgrounds never get dark fringes.
pub(crate) fn straight_bgra(mut base_bgra: Vec<u8>) -> Vec<u8> {
    for chunk in base_bgra.chunks_exact_mut(4) {
        let a = chunk[3];
        let (r, g, b) = if a > 0 && a < 255 {
            let inv = 255.0 / (a as f32);
            (
                ((chunk[0] as f32) * inv).round().min(255.0) as u8,
                ((chunk[1] as f32) * inv).round().min(255.0) as u8,
                ((chunk[2] as f32) * inv).round().min(255.0) as u8,
            )
        } else {
            (chunk[0], chunk[1], chunk[2])
        };
        chunk[0] = b;
        chunk[1] = g;
        chunk[2] = r;
    }
    base_bgra
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

pub fn decode_percent(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

pub fn is_remote_url(src: &str) -> bool {
    let t = src.trim();
    t.starts_with("http://") || t.starts_with("https://")
}

pub(crate) fn bundle_image_sizes(dir: &Path) -> HashMap<String, (f32, f32)> {
    let manifest = std::fs::read(dir.join("manifest.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok());
    let Some(assets) = manifest.as_ref().and_then(|m| m["assets"].as_object()) else {
        return HashMap::new();
    };
    assets.iter().filter_map(|(file, asset)| {
        let w = asset["width"].as_f64()? as f32;
        let h = asset["height"].as_f64()? as f32;
        (w > 0.0 && h > 0.0).then(|| (file.clone(), (w, h)))
    }).collect()
}

pub fn load_source_bytes(src: &str, base_dir: Option<&Path>) -> Option<Vec<u8>> {
    load_source_bytes_ex(src, base_dir, true).ok()
}

pub fn load_source_bytes_ex(
    src: &str,
    base_dir: Option<&Path>,
    allow_http: bool,
) -> Result<Vec<u8>, String> {
    let trimmed = src.trim();
    if trimmed.is_empty() {
        return Err("empty image src".to_owned());
    }
    if is_remote_url(trimmed) {
        if !allow_http {
            return Err("remote image fetch disabled on synchronous path".to_owned());
        }
        let cancel = AtomicBool::new(false);
        let resp = crate::net::fetch_request(
            trimmed,
            "GET",
            &[],
            &[],
            &cancel,
            Duration::from_secs(15),
        )?;
        if !(200..=299).contains(&resp.status) {
            return Err(format!("HTTP {} loading image {}", resp.status, trimmed));
        }
        return Ok(resp.body);
    }
    if let Some(rest) = trimmed.strip_prefix("data:") {
        let (meta, body) = rest
            .split_once(',')
            .ok_or_else(|| "malformed data: URI".to_owned())?;
        let meta_lower = meta.to_ascii_lowercase();
        if meta_lower.contains(";base64") {
            return decode_base64_str(body).ok_or_else(|| "invalid base64 data: URI".to_owned());
        }
        return Ok(decode_percent(body));
    }
    if let Some(rest) = trimmed.strip_prefix("file://") {
        let local = if cfg!(windows)
            && rest.starts_with('/')
            && rest.as_bytes().get(2) == Some(&b':')
        {
            &rest[1..]
        } else {
            rest
        };
        return std::fs::read(local).map_err(|e| format!("read {local}: {e}"));
    }
    if let Some(asset_name) = trimmed.strip_prefix("asset://") {
        let clean = asset_name.trim_start_matches('/');
        return base_dir
            .and_then(|dir| {
                std::fs::read(dir.join("assets").join(clean))
                    .ok()
                    .or_else(|| std::fs::read(dir.join(clean)).ok())
            })
            .or_else(|| std::fs::read(Path::new("assets").join(clean)).ok())
            .or_else(|| std::fs::read(clean).ok())
            .ok_or_else(|| format!("missing asset: {trimmed}"));
    }
    let clean = trimmed.trim_start_matches("./");
    let p = Path::new(clean);
    if !p.is_absolute() {
        let normalized = trimmed.trim_start_matches('/');
        return base_dir
            .and_then(|dir| {
                std::fs::read(dir.join(p))
                    .ok()
                    .or_else(|| std::fs::read(dir.join("assets").join(p)).ok())
                    .or_else(|| std::fs::read(dir.join(normalized)).ok())
                    .or_else(|| std::fs::read(dir.join("assets").join(normalized)).ok())
            })
            .or_else(|| std::fs::read(p).ok())
            .or_else(|| std::fs::read(Path::new("assets").join(p)).ok())
            .ok_or_else(|| format!("missing image: {trimmed}"));
    }
    std::fs::read(p).map_err(|e| format!("read {}: {e}", p.display()))
}

pub fn parse_jpeg_exif_orientation(bytes: &[u8]) -> u16 {
    if bytes.len() < 12 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return 1;
    }
    let mut i = 2usize;
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            break;
        }
        while i < bytes.len() && bytes[i] == 0xFF {
            i += 1;
        }
        if i >= bytes.len() {
            break;
        }
        let marker = bytes[i];
        i += 1;
        if marker == 0xD9 || marker == 0xDA {
            break;
        }
        if (0xD0..=0xD8).contains(&marker) || marker == 0x01 {
            continue;
        }
        if i + 2 > bytes.len() {
            break;
        }
        let seg_len = u16::from_be_bytes([bytes[i], bytes[i + 1]]) as usize;
        if seg_len < 2 || i + seg_len > bytes.len() {
            break;
        }
        if marker == 0xE1 && seg_len >= 16 {
            let tiff_start = i + 2 + 6;
            if &bytes[i + 2..tiff_start] == b"Exif\0\0" && tiff_start + 8 <= bytes.len() {
                let le = match &bytes[tiff_start..tiff_start + 2] {
                    b"II" => true,
                    b"MM" => false,
                    _ => return 1,
                };
                let read_u16 = |off: usize| -> Option<u16> {
                    if off + 2 > bytes.len() {
                        return None;
                    }
                    Some(if le {
                        u16::from_le_bytes([bytes[off], bytes[off + 1]])
                    } else {
                        u16::from_be_bytes([bytes[off], bytes[off + 1]])
                    })
                };
                let read_u32 = |off: usize| -> Option<u32> {
                    if off + 4 > bytes.len() {
                        return None;
                    }
                    Some(if le {
                        u32::from_le_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
                    } else {
                        u32::from_be_bytes([bytes[off], bytes[off + 1], bytes[off + 2], bytes[off + 3]])
                    })
                };
                if read_u16(tiff_start + 2) != Some(0x002A) {
                    return 1;
                }
                let ifd_rel = read_u32(tiff_start + 4).unwrap_or(0) as usize;
                let ifd = tiff_start.saturating_add(ifd_rel);
                if let Some(count) = read_u16(ifd) {
                    for entry_idx in 0..(count as usize).min(128) {
                        let e = ifd + 2 + entry_idx * 12;
                        if e + 12 > bytes.len() {
                            break;
                        }
                        if read_u16(e) == Some(0x0112) {
                            if let Some(val) = read_u16(e + 8) {
                                if (1..=8).contains(&val) {
                                    return val;
                                }
                            }
                        }
                    }
                }
            }
        }
        i += seg_len;
    }
    1
}

pub fn apply_exif_orientation(img: image::DynamicImage, orientation: u16) -> image::DynamicImage {
    match orientation {
        2 => img.fliph(),
        3 => img.rotate180(),
        4 => img.flipv(),
        5 => img.rotate90().fliph(),
        6 => img.rotate90(),
        7 => img.rotate270().fliph(),
        8 => img.rotate270(),
        _ => img,
    }
}

pub fn detect_svg_xml(bytes: &[u8]) -> Option<&str> {
    let text = std::str::from_utf8(bytes).ok()?.trim_start();
    let probe = text.get(..text.len().min(256)).unwrap_or(text).to_ascii_lowercase();
    if probe.starts_with("<svg") || (probe.starts_with("<?xml") && probe.contains("<svg")) || probe.contains("<svg") {
        Some(text)
    } else {
        None
    }
}

/// Decode raw image/SVG bytes into GPU-ready `DecodedMedia` (safe to run on a background worker thread).
pub fn decode_media_from_bytes(bytes: &[u8]) -> Result<DecodedMedia, String> {
    if let Some(xml) = detect_svg_xml(bytes) {
        if let Some(svg) = bake_svg::SvgElement::parse(xml) {
            let sz = bake_svg::intrinsic_size(&svg).unwrap_or(bake_svg::Size::new(24.0, 24.0));
            return Ok(DecodedMedia::Svg {
                xml: xml.to_owned(),
                natural_w: (sz.width as f32).max(1.0),
                natural_h: (sz.height as f32).max(1.0),
            });
        }
    }
    let dyn_img = image::load_from_memory(bytes).map_err(|e| format!("decode failed: {e}"))?;
    let oriented = apply_exif_orientation(dyn_img, parse_jpeg_exif_orientation(bytes));
    let mut rgba = oriented.into_rgba8();
    let (w, h) = rgba.dimensions();
    for p in rgba.pixels_mut() {
        p.0.swap(0, 2);
    }
    let bgra_pixels = Arc::new(rgba.as_raw().clone());
    let render_img = Arc::new(RenderImage::new(smallvec![image::Frame::new(rgba)]));
    Ok(DecodedMedia::Raster {
        image: render_img,
        bgra_pixels,
        width: w,
        height: h,
    })
}

/// Fetch/read + decode a media source off-thread.
pub fn fetch_and_decode_media(src: &str, base_dir: Option<&Path>) -> Result<DecodedMedia, String> {
    let bytes = load_source_bytes_ex(src, base_dir, true)?;
    decode_media_from_bytes(&bytes)
}

pub fn probe_image_natural_size(src: &str, base_dir: Option<&Path>) -> Result<(f32, f32), String> {
    let media = fetch_and_decode_media(src, base_dir)?;
    Ok(media.natural_size())
}

type SvgBaseKey = (String, u32, u32, u32, u32, u32, u64);

pub(crate) struct CachedFontLine {
    pub image: Arc<RenderImage>,
    pub offset_x: f32,
    pub offset_y: f32,
    pub width: f32,
    pub height: f32,
    pub advance: f32,
    pub ascent: f32,
    pub descent: f32,
    pub used: bool,
}

pub struct SvgImageCache {
    pub(crate) decorations: crate::decorations::DecorationCache,
    pub(crate) backdrops: crate::backdrop::BackdropCache,
    #[cfg(target_os = "macos")]
    pub(crate) glyphs: crate::mac_glyphs::GlyphCache,
    pub(crate) font_lines: HashMap<crate::fonts::FontLineKey, Option<CachedFontLine>>,
    canvases: HashMap<usize, (std::sync::Weak<bake_core::custom_view::CanvasFrame>, Arc<RenderImage>)>,
    svg_entries: HashMap<(String, u32, u32, u32, u32, u32, u8, u64), Arc<RenderImage>>,
    /// Cached un-premultiplied straight BGRA8 pixels keyed without opacity so varying opacity
    /// never triggers redundant `bake_svg::SvgElement::parse` + `bake_svg::rasterize` work.
    svg_base_rasters: HashMap<SvgBaseKey, (u32, u32, Vec<u8>)>,
    svg_rasterize_count: usize,
    transformed_raster: HashMap<(String, u32, u32, u64), Arc<RenderImage>>,
    media: HashMap<String, Option<DecodedMedia>>,
    shared_media: Option<SharedMediaCache>,
    pub base_dir: Option<PathBuf>,
}

impl Default for SvgImageCache {
    fn default() -> Self {
        Self {
            decorations: Default::default(),
            backdrops: Default::default(),
            canvases: HashMap::new(),
            #[cfg(target_os = "macos")]
            glyphs: Default::default(),
            font_lines: HashMap::new(),
            svg_entries: HashMap::new(),
            svg_base_rasters: HashMap::new(),
            svg_rasterize_count: 0,
            transformed_raster: HashMap::new(),
            media: HashMap::new(),
            shared_media: None,
            base_dir: None,
        }
    }
}

fn transform_cache_hash(t: Option<Transform2D>) -> u64 {
    let Some(tr) = t else {
        return 0;
    };
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for v in [tr.a, tr.b, tr.c, tr.d, tr.tx, tr.ty] {
        // Quantize slightly to keep animation cache bounded
        let q = (v * 1000.0).round() as i64 as u64;
        h ^= q;
        h = h.wrapping_mul(0x100_0000_01b3);
    }
    h
}

impl SvgImageCache {
    pub fn release_canvas_frames(&mut self, window: &mut gpui::Window) {
        self.canvases.retain(|_, (frame, image)| {
            if frame.strong_count() > 0 { return true; }
            let _ = window.drop_image(image.clone());
            false
        });
        self.font_lines.retain(|_, entry| {
            let Some(line) = entry else { return false };
            if !std::mem::take(&mut line.used) {
                let _ = window.drop_image(line.image.clone());
                return false;
            }
            true
        });
    }

    pub(crate) fn get_or_raster_font_line(
        &mut self,
        key: crate::fonts::FontLineKey,
        raster: impl FnOnce() -> Option<crate::fonts::RasterizedLine>,
    ) -> Option<(Arc<RenderImage>, f32, f32, f32, f32, f32, f32, f32)> {
        let slot = self.font_lines.entry(key).or_insert_with(|| {
            let r = raster()?;
            Some(CachedFontLine {
                image: Arc::new(RenderImage::new(smallvec![image::Frame::new(r.image)])),
                offset_x: r.offset_x,
                offset_y: r.offset_y,
                width: r.width,
                height: r.height,
                advance: r.advance,
                ascent: r.ascent,
                descent: r.descent,
                used: true,
            })
        });
        let line = slot.as_mut()?;
        line.used = true;
        Some((
            line.image.clone(),
            line.offset_x,
            line.offset_y,
            line.width,
            line.height,
            line.advance,
            line.ascent,
            line.descent,
        ))
    }

    pub fn canvas_image(&mut self, frame: &Arc<bake_core::custom_view::CanvasFrame>) -> Arc<RenderImage> {
        let key = Arc::as_ptr(frame) as usize;
        self.canvases.entry(key).or_insert_with(|| {
            let mut bgra = frame.rgba.clone();
            for pixel in bgra.chunks_exact_mut(4) {
                pixel.swap(0, 2);
            }
            let pixels = image::RgbaImage::from_raw(frame.width, frame.height, bgra).unwrap();
            let image = RenderImage::new(smallvec![image::Frame::new(pixels)]);
            (Arc::downgrade(frame), Arc::new(image))
        }).1.clone()
    }

    pub fn with_base_dir(base_dir: Option<PathBuf>) -> Self {
        Self {
            base_dir,
            ..Default::default()
        }
    }

    pub fn svg_rasterize_count(&self) -> usize {
        self.svg_rasterize_count
    }

    pub fn with_shared(base_dir: Option<PathBuf>, shared: SharedMediaCache) -> Self {
        Self {
            base_dir,
            shared_media: Some(shared),
            ..Default::default()
        }
    }

    /// Non-blocking media lookup: checks the shared background-decoded cache first.
    /// Falls back to synchronous local decode ONLY for local/data sources when no shared async
    /// entry exists (never blocks paint on `http://` / `https://` network I/O).
    pub fn decode_media(&mut self, src: &str) -> Option<DecodedMedia> {
        self.media_for_paint(src, || {})
    }

    pub(crate) fn media_for_paint(&mut self, src: &str, redraw: impl FnOnce()) -> Option<DecodedMedia> {
        if src.is_empty() {
            return None;
        }
        if let Some(shared) = &self.shared_media {
            if let Some(entry) = shared.get(src) {
                return entry.for_paint(src, redraw);
            }
        }
        if let Some(cached) = self.media.get(src) {
            return cached.clone();
        }
        if is_remote_url(src) {
            return None;
        }
        let decoded = load_source_bytes_ex(src, self.base_dir.as_deref(), false)
            .ok()
            .and_then(|bytes| decode_media_from_bytes(&bytes).ok());
        if self.media.len() > 256 {
            self.media.clear();
        }
        self.media.insert(src.to_owned(), decoded.clone());
        decoded
    }

    pub fn get_or_decode_image(&mut self, src: &str) -> Option<(Arc<RenderImage>, u32, u32)> {
        match self.decode_media(src)? {
            DecodedMedia::Raster { image, width, height, .. } => Some((image, width, height)),
            DecodedMedia::Svg { xml, natural_w, natural_h } => {
                let pw = (natural_w.round() as u32).max(1);
                let ph = (natural_h.round() as u32).max(1);
                let img = self.get_or_rasterize_scaled(&xml, natural_w, natural_h, pw, ph)?;
                Some((img, pw, ph))
            }
        }
    }

    /// Resample a straight BGRA8 raster image under a 2D affine transform (rotation/scale/skew)
    /// into an output pixel buffer covering the transformed bounding box.
    pub fn get_or_transform_raster(
        &mut self,
        cache_key: &str,
        bgra_src: &[u8],
        src_w: u32,
        src_h: u32,
        out_w: u32,
        out_h: u32,
        linear_2x2: Transform2D,
    ) -> Option<Arc<RenderImage>> {
        if src_w == 0 || src_h == 0 || out_w == 0 || out_h == 0 {
            return None;
        }
        let ow = out_w.min(2048);
        let oh = out_h.min(2048);
        let th = transform_cache_hash(Some(linear_2x2));
        let key = (cache_key.to_owned(), ow, oh, th);
        if let Some(img) = self.transformed_raster.get(&key) {
            return Some(img.clone());
        }

        let det = linear_2x2.a * linear_2x2.d - linear_2x2.b * linear_2x2.c;
        if det.abs() < 1e-6 {
            return None;
        }
        let inv_det = 1.0 / det;
        let ia = linear_2x2.d * inv_det;
        let ib = -linear_2x2.b * inv_det;
        let ic = -linear_2x2.c * inv_det;
        let id = linear_2x2.a * inv_det;

        let cx_out = (ow as f32) * 0.5;
        let cy_out = (oh as f32) * 0.5;
        let cx_src = (src_w as f32) * 0.5;
        let cy_src = (src_h as f32) * 0.5;

        let mut dst = vec![0u8; (ow as usize) * (oh as usize) * 4];
        let sw = src_w as i32;
        let sh = src_h as i32;

        for y in 0..oh {
            let dy = (y as f32 + 0.5) - cy_out;
            for x in 0..ow {
                let dx = (x as f32 + 0.5) - cx_out;
                let sx = ia * dx + ic * dy + cx_src - 0.5;
                let sy = ib * dx + id * dy + cy_src - 0.5;
                let x0 = sx.floor() as i32;
                let y0 = sy.floor() as i32;
                if x0 < -1 || y0 < -1 || x0 >= sw || y0 >= sh {
                    continue;
                }
                let fx = sx - x0 as f32;
                let fy = sy - y0 as f32;
                let sample = |px: i32, py: i32| -> [f32; 4] {
                    if px < 0 || py < 0 || px >= sw || py >= sh {
                        return [0.0; 4];
                    }
                    let off = ((py as usize) * (src_w as usize) + (px as usize)) * 4;
                    [
                        bgra_src[off] as f32,
                        bgra_src[off + 1] as f32,
                        bgra_src[off + 2] as f32,
                        bgra_src[off + 3] as f32,
                    ]
                };
                let p00 = sample(x0, y0);
                let p10 = sample(x0 + 1, y0);
                let p01 = sample(x0, y0 + 1);
                let p11 = sample(x0 + 1, y0 + 1);
                let w00 = (1.0 - fx) * (1.0 - fy);
                let w10 = fx * (1.0 - fy);
                let w01 = (1.0 - fx) * fy;
                let w11 = fx * fy;
                let off = ((y as usize) * (ow as usize) + (x as usize)) * 4;
                for c in 0..4 {
                    let v = p00[c] * w00 + p10[c] * w10 + p01[c] * w01 + p11[c] * w11;
                    dst[off + c] = v.round().clamp(0.0, 255.0) as u8;
                }
            }
        }

        let img_buf = image::RgbaImage::from_raw(ow, oh, dst)?;
        let render_img = Arc::new(RenderImage::new(smallvec![image::Frame::new(img_buf)]));
        if self.transformed_raster.len() > 128 {
            self.transformed_raster.clear();
        }
        self.transformed_raster.insert(key, render_img.clone());
        Some(render_img)
    }

    /// Crop and resample a straight BGRA8 raster image (`object-fit: cover` / positioned box) into
    /// `(out_w, out_h)` and mask it with Chromium-matching rounded-rect antialiasing (`radii_px` in
    /// device pixels). Used when GPUI's `paint_image` cannot round corners of a cropped image.
    #[allow(clippy::too_many_arguments)]
    pub fn get_or_crop_rounded_raster(
        &mut self,
        cache_key: &str,
        bgra_src: &[u8],
        src_w: u32,
        src_h: u32,
        out_w: u32,
        out_h: u32,
        cw: f32,
        ch: f32,
        dx: f32,
        dy: f32,
        dw: f32,
        dh: f32,
        radii_px: [f32; 4],
    ) -> Option<Arc<RenderImage>> {
        if src_w == 0 || src_h == 0 || out_w == 0 || out_h == 0 || cw <= 0.0 || ch <= 0.0 || dw <= 0.0 || dh <= 0.0 {
            return None;
        }
        let ow = out_w.min(2048);
        let oh = out_h.min(2048);
        let mut h: u64 = 0x9e37_79b9_7f4a_7c15;
        for v in [cw, ch, dx, dy, dw, dh, radii_px[0], radii_px[1], radii_px[2], radii_px[3]] {
            let bits = ((v * 100.0).round() as i64) as u64;
            h ^= bits;
            h = h.wrapping_mul(0x100_0000_01b3);
        }
        let key = (cache_key.to_owned(), ow, oh, h);
        if let Some(img) = self.transformed_raster.get(&key) {
            return Some(img.clone());
        }
        let dst = crop_rounded_bgra(bgra_src, src_w, src_h, ow, oh, cw, ch, dx, dy, dw, dh, radii_px)?;
        let img_buf = image::RgbaImage::from_raw(ow, oh, dst)?;
        let render_img = Arc::new(RenderImage::new(smallvec![image::Frame::new(img_buf)]));
        if self.transformed_raster.len() > 128 {
            self.transformed_raster.clear();
        }
        self.transformed_raster.insert(key, render_img.clone());
        Some(render_img)
    }

    pub fn get_or_rasterize(&mut self, xml: &str, width: u32, height: u32) -> Option<Arc<RenderImage>> {
        self.get_or_rasterize_scaled(xml, width as f32, height as f32, width, height)
    }

    pub fn get_or_rasterize_scaled(
        &mut self,
        xml: &str,
        css_w: f32,
        css_h: f32,
        px_w: u32,
        px_h: u32,
    ) -> Option<Arc<RenderImage>> {
        self.get_or_rasterize_colored(xml, css_w, css_h, px_w, px_h, 0xFF000000, 1.0)
    }

    pub fn get_or_rasterize_colored(
        &mut self,
        xml: &str,
        css_w: f32,
        css_h: f32,
        px_w: u32,
        px_h: u32,
        current_color_argb: u32,
        opacity: f32,
    ) -> Option<Arc<RenderImage>> {
        self.get_or_rasterize_transformed(
            xml,
            css_w,
            css_h,
            px_w,
            px_h,
            None,
            current_color_argb,
            opacity,
        )
    }

    /// Rasterize an SVG with optional 2D affine transform (rotation / scale / skew) centered in
    /// the destination `(px_w, px_h)` buffer.
    #[allow(clippy::too_many_arguments)]
    pub fn get_or_rasterize_transformed(
        &mut self,
        xml: &str,
        css_w: f32,
        css_h: f32,
        px_w: u32,
        px_h: u32,
        extra_transform: Option<Transform2D>,
        current_color_argb: u32,
        opacity: f32,
    ) -> Option<Arc<RenderImage>> {
        if xml.is_empty() || px_w == 0 || px_h == 0 || css_w <= 0.0 || css_h <= 0.0 {
            return None;
        }
        let op = opacity.clamp(0.0, 1.0);
        let op_byte = (op * 255.0).round() as u8;
        if op_byte == 0 {
            return None;
        }
        let th = transform_cache_hash(extra_transform);
        let key = (
            xml.to_owned(),
            css_w.to_bits(),
            css_h.to_bits(),
            px_w,
            px_h,
            current_color_argb,
            op_byte,
            th,
        );
        if let Some(img) = self.svg_entries.get(&key) {
            return Some(img.clone());
        }
        let base_key: SvgBaseKey = (
            xml.to_owned(),
            css_w.to_bits(),
            css_h.to_bits(),
            px_w,
            px_h,
            current_color_argb,
            th,
        );
        let (raster_w, raster_h, mut bgra) = if let Some((w, h, base_bgra)) =
            self.svg_base_rasters.get(&base_key)
        {
            (*w, *h, base_bgra.clone())
        } else {
            let svg = bake_svg::SvgElement::parse(xml)?;
            let xform = if let Some(tr) = extra_transform {
                let cx = (css_w as f64) * 0.5;
                let cy = (css_h as f64) * 0.5;
                let out_cx = (px_w as f64) * 0.5;
                let out_cy = (px_h as f64) * 0.5;
                let a = tr.a as f64;
                let b = tr.b as f64;
                let c = tr.c as f64;
                let d = tr.d as f64;
                let e = out_cx - (a * cx + c * cy) + f64::from(tr.tx);
                let f = out_cy - (b * cx + d * cy) + f64::from(tr.ty);
                bake_svg::Transform::new(a, b, c, d, e, f)
            } else {
                let sx = (px_w as f64) / (css_w as f64);
                let sy = (px_h as f64) / (css_h as f64);
                bake_svg::Transform::scale(sx, sy)
            };
            let ca = ((current_color_argb >> 24) & 0xFF) as f64 / 255.0;
            let cr = ((current_color_argb >> 16) & 0xFF) as f64 / 255.0;
            let cg = ((current_color_argb >> 8) & 0xFF) as f64 / 255.0;
            let cb = (current_color_argb & 0xFF) as f64 / 255.0;
            let raster = bake_svg::rasterize(
                &svg,
                bake_svg::Size::new(css_w as f64, css_h as f64),
                px_w,
                px_h,
                xform,
                bake_svg::SvgRgba::new(cr, cg, cb, ca),
            )?;
            self.svg_rasterize_count += 1;
            let base_bgra = straight_bgra(raster.data);
            if self.svg_base_rasters.len() > 128 {
                self.svg_base_rasters.clear();
            }
            self.svg_base_rasters
                .insert(base_key, (raster.width, raster.height, base_bgra.clone()));
            (raster.width, raster.height, base_bgra)
        };
        if op_byte < 255 {
            for chunk in bgra.chunks_exact_mut(4) {
                chunk[3] = ((chunk[3] as f32) * op).round().clamp(0.0, 255.0) as u8;
            }
        }
        let img_buf = image::RgbaImage::from_raw(raster_w, raster_h, bgra)?;
        let render_img = Arc::new(RenderImage::new(smallvec![image::Frame::new(img_buf)]));
        if self.svg_entries.len() > 256 {
            self.svg_entries.clear();
        }
        self.svg_entries.insert(key, render_img.clone());
        Some(render_img)
    }

    pub(crate) fn raster_svg_bgra(
        &mut self,
        xml: &str,
        css_w: f32,
        css_h: f32,
        px_w: u32,
        px_h: u32,
        current_color_argb: u32,
    ) -> Option<(u32, u32, Vec<u8>)> {
        if !(css_w > 0.0 && css_h > 0.0) || px_w == 0 || px_h == 0 {
            return None;
        }
        let base_key: SvgBaseKey = (
            xml.to_owned(),
            css_w.to_bits(),
            css_h.to_bits(),
            px_w,
            px_h,
            current_color_argb,
            0,
        );
        if let Some((w, h, base_bgra)) = self.svg_base_rasters.get(&base_key) {
            return Some((*w, *h, base_bgra.clone()));
        }
        let svg = bake_svg::SvgElement::parse(xml)?;
        let sx = (px_w as f64) / (css_w as f64);
        let sy = (px_h as f64) / (css_h as f64);
        let ca = ((current_color_argb >> 24) & 0xFF) as f64 / 255.0;
        let cr = ((current_color_argb >> 16) & 0xFF) as f64 / 255.0;
        let cg = ((current_color_argb >> 8) & 0xFF) as f64 / 255.0;
        let cb = (current_color_argb & 0xFF) as f64 / 255.0;
        let raster = bake_svg::rasterize(
            &svg,
            bake_svg::Size::new(css_w as f64, css_h as f64),
            px_w,
            px_h,
            bake_svg::Transform::scale(sx, sy),
            bake_svg::SvgRgba::new(cr, cg, cb, ca),
        )?;
        self.svg_rasterize_count += 1;
        let base_bgra = straight_bgra(raster.data);
        if self.svg_base_rasters.len() > 128 {
            self.svg_base_rasters.clear();
        }
        self.svg_base_rasters
            .insert(base_key, (raster.width, raster.height, base_bgra.clone()));
        Some((raster.width, raster.height, base_bgra))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn held_frame_redraws_only_until_a_bundled_image_resolves() {
        let cache = SharedMediaCache::default();
        let local = "asset://shoe.svg";
        let remote = "https://example.org/photo.jpg";
        cache.mark_pending_if_absent(local);
        cache.mark_pending_if_absent(remote);
        let mut redraws = 0;
        let mut paint = |src: &str| cache.get(src).unwrap().for_paint(src, || redraws += 1);
        assert!(paint(local).is_none());
        assert!(paint(remote).is_none());
        cache.set_ready(local, DecodedMedia::Svg {
            xml: "<svg/>".into(), natural_w: 24.0, natural_h: 16.0,
        });
        assert_eq!(paint(local).unwrap().natural_size(), (24.0, 16.0));
        cache.set_failed(local, "file removed".into());
        assert!(paint(local).is_none());
        assert_eq!(redraws, 1);
    }

    #[test]
    fn crop_rounded_bgra_clips_corners_and_preserves_center() {
        let src = vec![255, 0, 0, 255].repeat(4 * 2);
        let out = crop_rounded_bgra(&src, 4, 2, 16, 16, 16.0, 16.0, -8.0, 0.0, 32.0, 16.0, [6.0; 4]).unwrap();
        let px = |x: usize, y: usize| &out[(y * 16 + x) * 4..(y * 16 + x) * 4 + 4];
        assert_eq!(px(0, 0)[3], 0);
        assert_eq!(px(15, 0)[3], 0);
        assert_eq!(px(0, 15)[3], 0);
        assert_eq!(px(15, 15)[3], 0);
        assert_eq!(px(8, 8), &[255, 0, 0, 255]);
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn crop_rounded_bgra(
    bgra_src: &[u8],
    src_w: u32,
    src_h: u32,
    out_w: u32,
    out_h: u32,
    cw: f32,
    ch: f32,
    dx: f32,
    dy: f32,
    dw: f32,
    dh: f32,
    radii_px: [f32; 4],
) -> Option<Vec<u8>> {
    if bgra_src.len() < (src_w as usize) * (src_h as usize) * 4 || out_w == 0 || out_h == 0 {
        return None;
    }
    let mut canvas = bake_svg::BoxCanvas::new(out_w, out_h, bake_svg::Transform::IDENTITY, (0, 0))?;
    bake_svg::paint_plain_box(&mut canvas, out_w as f32, out_h as f32, radii_px, [0.0; 4], 0, 0xFFFF_FFFF);
    let mask = canvas.finish().data;
    let mut dst = vec![0u8; (out_w as usize) * (out_h as usize) * 4];
    let sw = src_w as i32;
    let sh = src_h as i32;
    let sample = |px: i32, py: i32| -> [f32; 4] {
        let cx = px.clamp(0, sw - 1) as usize;
        let cy = py.clamp(0, sh - 1) as usize;
        let off = (cy * (src_w as usize) + cx) * 4;
        [
            bgra_src[off] as f32,
            bgra_src[off + 1] as f32,
            bgra_src[off + 2] as f32,
            bgra_src[off + 3] as f32,
        ]
    };
    for y in 0..out_h {
        let cy_css = (y as f32 + 0.5) * ch / (out_h as f32);
        let v = (cy_css - dy) / dh;
        if !(0.0..=1.0).contains(&v) {
            continue;
        }
        let sy = v * (src_h as f32) - 0.5;
        let y0 = sy.floor() as i32;
        let fy = sy - y0 as f32;
        for x in 0..out_w {
            let off = ((y as usize) * (out_w as usize) + (x as usize)) * 4;
            let ma = mask[off + 3];
            if ma == 0 {
                continue;
            }
            let cx_css = (x as f32 + 0.5) * cw / (out_w as f32);
            let u = (cx_css - dx) / dw;
            if !(0.0..=1.0).contains(&u) {
                continue;
            }
            let sx = u * (src_w as f32) - 0.5;
            let x0 = sx.floor() as i32;
            let fx = sx - x0 as f32;
            let p00 = sample(x0, y0);
            let p10 = sample(x0 + 1, y0);
            let p01 = sample(x0, y0 + 1);
            let p11 = sample(x0 + 1, y0 + 1);
            let w00 = (1.0 - fx) * (1.0 - fy);
            let w10 = fx * (1.0 - fy);
            let w01 = (1.0 - fx) * fy;
            let w11 = fx * fy;
            for c in 0..3 {
                let val = p00[c] * w00 + p10[c] * w10 + p01[c] * w01 + p11[c] * w11;
                dst[off + c] = val.round().clamp(0.0, 255.0) as u8;
            }
            let a = (p00[3] * w00 + p10[3] * w10 + p01[3] * w01 + p11[3] * w11).round().clamp(0.0, 255.0) as u32;
            dst[off + 3] = ((a * (ma as u32) + 127) / 255) as u8;
        }
    }
    Some(dst)
}
