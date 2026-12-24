//! Shared media decoding, source resolution (`data:`, `file://`, `asset://`, local paths,
//! `http://`, `https://`), JPEG EXIF orientation, background async decode store, and SVG /
//! transformed rasterization cache used by `BakeDesktopHost` and `BakeGpuiRootElement`.

mod decode;
mod resample;
mod source;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use bake_core::style::Transform2D;
use gpui::RenderImage;

use crate::pictures::{DecodedPictures, Picture, Pictures};

pub use decode::{
    apply_exif_orientation, decode_media_from_bytes, detect_svg_xml, fetch_and_decode_media,
    parse_jpeg_exif_orientation, probe_image_natural_size, DecodedMedia,
};
pub(crate) use decode::straight_bgra;
pub(crate) use resample::{crop_rounded_bgra, crop_rounded_tiled_bgra};
pub(crate) use source::bundle_image_sizes;
pub use source::{
    decode_base64_str, decode_percent, is_remote_url, load_source_bytes, load_source_bytes_ex,
};

use resample::{crop_rounded_hash, resample_transformed_bgra, transform_cache_hash};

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

type SvgBaseKey = (String, u32, u32, u32, u32, u32, u64);

/// Above this many, the ones the last frame did not show go. `Pictures` limits their bytes too, but
/// small pictures have long keys.
const SVG_PICTURES: usize = 256;
const TRANSFORMED_PICTURES: usize = 128;

pub(crate) struct CachedFontLine {
    picture: Picture,
    pub offset_x: f32,
    pub offset_y: f32,
    pub width: f32,
    pub height: f32,
    pub advance: f32,
    pub ascent: f32,
    pub descent: f32,
}

pub struct SvgImageCache {
    pub(crate) pictures: Pictures,
    /// What the painters drew in the last frame, for the parity layout dump.
    pub drawn_text: crate::drawn_text::DrawnText,
    pub(crate) backdrops: crate::backdrop::BackdropCache,
    pub(crate) page_backdrop_snapshot: Option<(gpui::Point<gpui::Pixels>, Vec<crate::scene::PaintRecord>)>,
    pub(crate) decorations: crate::decorations::DecorationCache,
    #[cfg(target_os = "macos")]
    pub(crate) glyphs: crate::mac_glyphs::GlyphCache,
    pub(crate) font_lines: HashMap<crate::fonts::FontLineKey, Option<CachedFontLine>>,
    pub(crate) text_shadows: crate::text_shadows::TextShadows,
    canvases: HashMap<usize, (std::sync::Weak<bake_core::custom_view::CanvasFrame>, Picture)>,
    svg_entries: HashMap<(String, u32, u32, u32, u32, u32, u8, u64), Picture>,
    /// Cached un-premultiplied straight BGRA8 pixels keyed without opacity so varying opacity
    /// never triggers redundant `bake_svg::SvgElement::parse` + `bake_svg::rasterize` work.
    svg_base_rasters: HashMap<SvgBaseKey, (u32, u32, Vec<u8>)>,
    svg_rasterize_count: usize,
    transformed_raster: HashMap<(String, u32, u32, u64), Picture>,
    media: HashMap<String, Option<DecodedMedia>>,
    decoded: DecodedPictures,
    shared_media: Option<SharedMediaCache>,
    pub base_dir: Option<PathBuf>,
}

impl Default for SvgImageCache {
    fn default() -> Self {
        Self::new_in(Pictures::default())
    }
}

impl SvgImageCache {
    fn new_in(pictures: Pictures) -> Self {
        Self {
            drawn_text: Default::default(),
            backdrops: crate::backdrop::BackdropCache::new(pictures.clone()),
            page_backdrop_snapshot: None,
            decorations: crate::decorations::DecorationCache::new(pictures.clone()),
            canvases: HashMap::new(),
            #[cfg(target_os = "macos")]
            glyphs: crate::mac_glyphs::GlyphCache::new(pictures.clone()),
            font_lines: HashMap::new(),
            text_shadows: crate::text_shadows::TextShadows::new(pictures.clone()),
            svg_entries: HashMap::new(),
            svg_base_rasters: HashMap::new(),
            svg_rasterize_count: 0,
            transformed_raster: HashMap::new(),
            media: HashMap::new(),
            decoded: Default::default(),
            shared_media: None,
            base_dir: None,
            pictures,
        }
    }

    /// A new document in the same window: nothing cached for the old one is used again.
    pub fn start_document(&mut self, base_dir: Option<PathBuf>, shared: SharedMediaCache) {
        *self = Self {
            base_dir,
            shared_media: Some(shared),
            ..Self::new_in(self.pictures.clone())
        };
    }

    /// How many pictures the painters of this window made and did not drop from its atlas yet.
    /// GPUI has no public way to count them. For `tests/atlas_pictures.rs`.
    #[doc(hidden)]
    pub fn live_pictures(&self) -> usize {
        self.pictures.live()
    }

    /// Before the page paints: lets go of the pictures that are not needed any more and drops them
    /// from the atlas. The modal layer paints later in the same frame, from the same cache.
    pub(crate) fn begin_frame(&mut self, window: &mut gpui::Window) {
        #[cfg(target_os = "macos")]
        self.glyphs.forget_unused();
        self.decorations.forget_unused();
        self.backdrops.forget_unused();
        self.text_shadows.forget_unused();
        self.canvases.retain(|_, (frame, _)| frame.strong_count() > 0);
        self.font_lines
            .retain(|_, line| line.as_ref().is_some_and(|l| l.picture.shown_in_last_frame()));
        self.decoded.forget_uncached();
        let too_large = self.pictures.too_many_unused();
        if too_large {
            self.canvases.retain(|_, (_, picture)| picture.shown_in_last_frame());
            self.decoded.forget_unused();
        }
        if too_large || self.svg_entries.len() > SVG_PICTURES {
            self.svg_entries.retain(|_, picture| picture.shown_in_last_frame());
        }
        if too_large || self.transformed_raster.len() > TRANSFORMED_PICTURES {
            self.transformed_raster
                .retain(|_, picture| picture.shown_in_last_frame());
        }
        self.pictures.start_frame(window);
    }

    pub(crate) fn get_or_raster_font_line(
        &mut self,
        key: crate::fonts::FontLineKey,
        raster: impl FnOnce() -> Option<crate::fonts::RasterizedLine>,
    ) -> Option<(Arc<RenderImage>, f32, f32, f32, f32, f32, f32, f32)> {
        let slot = self.font_lines.entry(key).or_insert_with(|| {
            let r = raster()?;
            Some(CachedFontLine {
                picture: self.pictures.make(r.image),
                offset_x: r.offset_x,
                offset_y: r.offset_y,
                width: r.width,
                height: r.height,
                advance: r.advance,
                ascent: r.ascent,
                descent: r.descent,
            })
        });
        let line = slot.as_mut()?;
        Some((
            line.picture.show(),
            line.offset_x,
            line.offset_y,
            line.width,
            line.height,
            line.advance,
            line.ascent,
            line.descent,
        ))
    }

    pub fn canvas_image(
        &mut self,
        frame: &Arc<bake_core::custom_view::CanvasFrame>,
    ) -> Arc<RenderImage> {
        let key = Arc::as_ptr(frame) as usize;
        self.canvases
            .entry(key)
            .or_insert_with(|| {
                let mut bgra = frame.rgba.clone();
                for pixel in bgra.chunks_exact_mut(4) {
                    pixel.swap(0, 2);
                }
                let pixels = image::RgbaImage::from_raw(frame.width, frame.height, bgra).unwrap();
                (Arc::downgrade(frame), self.pictures.make(pixels))
            })
            .1
            .show()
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

    /// Read-only check for whether `src` is already decoded and its natural pixel dimensions.
    pub(crate) fn media_dimensions_if_ready(&self, src: &str) -> Option<(u32, u32)> {
        let dims = |m: &DecodedMedia| match m {
            DecodedMedia::Raster { width, height, .. } => (*width, *height),
            DecodedMedia::Svg {
                natural_w,
                natural_h,
                ..
            } => (
                (natural_w.round() as u32).max(1),
                (natural_h.round() as u32).max(1),
            ),
        };
        if let Some(shared) = &self.shared_media {
            if let Some(MediaCacheEntry::Ready(m)) = shared.get(src) {
                return Some(dims(&m));
            }
        }
        self.media
            .get(src)
            .and_then(|opt| opt.as_ref())
            .map(dims)
    }

    /// Non-blocking media lookup: checks the shared background-decoded cache first.
    /// Falls back to synchronous local decode ONLY for local/data sources when no shared async
    /// entry exists (never blocks paint on `http://` / `https://` network I/O).
    pub fn decode_media(&mut self, src: &str) -> Option<DecodedMedia> {
        self.media_for_paint(src, || {})
    }

    pub(crate) fn media_for_paint(
        &mut self,
        src: &str,
        redraw: impl FnOnce(),
    ) -> Option<DecodedMedia> {
        let media = self.find_media(src, redraw)?;
        self.decoded.mark_shown(&media, &self.pictures);
        Some(media)
    }

    fn find_media(&mut self, src: &str, redraw: impl FnOnce()) -> Option<DecodedMedia> {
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
        if let Some(img) = self.transformed_raster.get_mut(&key) {
            return Some(img.show());
        }

        let dst = resample_transformed_bgra(bgra_src, src_w, src_h, ow, oh, linear_2x2)?;
        let img_buf = image::RgbaImage::from_raw(ow, oh, dst)?;
        let picture = self.pictures.make(img_buf);
        Some(self.transformed_raster.entry(key).or_insert(picture).show())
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
        if src_w == 0
            || src_h == 0
            || out_w == 0
            || out_h == 0
            || cw <= 0.0
            || ch <= 0.0
            || dw <= 0.0
            || dh <= 0.0
        {
            return None;
        }
        let ow = out_w.min(2048);
        let oh = out_h.min(2048);
        let h = crop_rounded_hash(cw, ch, dx, dy, dw, dh, radii_px, false, false);
        let key = (cache_key.to_owned(), ow, oh, h);
        if let Some(img) = self.transformed_raster.get_mut(&key) {
            return Some(img.show());
        }
        let dst =
            crop_rounded_bgra(bgra_src, src_w, src_h, ow, oh, cw, ch, dx, dy, dw, dh, radii_px)?;
        let img_buf = image::RgbaImage::from_raw(ow, oh, dst)?;
        let picture = self.pictures.make(img_buf);
        Some(self.transformed_raster.entry(key).or_insert(picture).show())
    }

    /// Tile/crop a straight BGRA8 background raster image into `(out_w, out_h)` and mask it with
    /// Chromium-matching rounded-rect antialiasing (`radii_px` in device pixels).
    #[allow(clippy::too_many_arguments)]
    pub fn get_or_crop_rounded_tiled_raster(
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
        rep_x: bool,
        rep_y: bool,
    ) -> Option<Arc<RenderImage>> {
        if src_w == 0
            || src_h == 0
            || out_w == 0
            || out_h == 0
            || cw <= 0.0
            || ch <= 0.0
            || dw <= 0.0
            || dh <= 0.0
        {
            return None;
        }
        let ow = out_w.min(2048);
        let oh = out_h.min(2048);
        let h = crop_rounded_hash(cw, ch, dx, dy, dw, dh, radii_px, rep_x, rep_y);
        let key = (cache_key.to_owned(), ow, oh, h);
        if let Some(img) = self.transformed_raster.get_mut(&key) {
            return Some(img.show());
        }
        let dst = crop_rounded_tiled_bgra(
            bgra_src, src_w, src_h, ow, oh, cw, ch, dx, dy, dw, dh, radii_px, rep_x, rep_y,
        )?;
        let img_buf = image::RgbaImage::from_raw(ow, oh, dst)?;
        let picture = self.pictures.make(img_buf);
        Some(self.transformed_raster.entry(key).or_insert(picture).show())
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

    /// Rasterize an SVG used as an external image (`<img>` or CSS `background-image`).
    /// When the `<svg>` omits `viewBox` but declares intrinsic `width`/`height`, scales that
    /// intrinsic space into `(px_w, px_h)` (matching Chromium's SVG-as-image rendering).
    pub fn get_or_rasterize_image(
        &mut self,
        xml: &str,
        css_w: f32,
        css_h: f32,
        px_w: u32,
        px_h: u32,
    ) -> Option<Arc<RenderImage>> {
        let (vp_w, vp_h) = bake_svg::SvgElement::parse(xml)
            .map(|svg| {
                let vp = bake_svg::image_viewport(&svg, bake_svg::Size::new(css_w as f64, css_h as f64));
                (vp.width as f32, vp.height as f32)
            })
            .unwrap_or((css_w, css_h));
        self.get_or_rasterize_colored(xml, vp_w, vp_h, px_w, px_h, 0xFF000000, 1.0)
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
        if let Some(img) = self.svg_entries.get_mut(&key) {
            return Some(img.show());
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
        let (raster_w, raster_h, mut bgra) =
            if let Some((w, h, base_bgra)) = self.svg_base_rasters.get(&base_key) {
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
        let picture = self.pictures.make(img_buf);
        Some(self.svg_entries.entry(key).or_insert(picture).show())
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
        cache.set_ready(
            local,
            DecodedMedia::Svg {
                xml: "<svg/>".into(),
                natural_w: 24.0,
                natural_h: 16.0,
            },
        );
        assert_eq!(paint(local).unwrap().natural_size(), (24.0, 16.0));
        cache.set_failed(local, "file removed".into());
        assert!(paint(local).is_none());
        assert_eq!(redraws, 1);
    }
}
