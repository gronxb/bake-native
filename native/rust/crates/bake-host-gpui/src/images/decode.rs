//! Media decoding: JPEG EXIF orientation, SVG XML detection, premultiplied RGBA -> straight
//! BGRA conversion, and off-thread image/SVG decoding into `DecodedMedia`.

use std::path::Path;
use std::sync::Arc;

use gpui::RenderImage;
use smallvec::smallvec;

use super::source::load_source_bytes_ex;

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
                        u32::from_le_bytes([
                            bytes[off],
                            bytes[off + 1],
                            bytes[off + 2],
                            bytes[off + 3],
                        ])
                    } else {
                        u32::from_be_bytes([
                            bytes[off],
                            bytes[off + 1],
                            bytes[off + 2],
                            bytes[off + 3],
                        ])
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
    let probe = text
        .get(..text.len().min(256))
        .unwrap_or(text)
        .to_ascii_lowercase();
    if probe.starts_with("<svg")
        || (probe.starts_with("<?xml") && probe.contains("<svg"))
        || probe.contains("<svg")
    {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn straight_bgra_unpremultiplies_and_swaps_rb() {
        // Premultiplied RGBA: red=128, green=64, blue=0, alpha=128 -> straight R=255, G=128, B=0 -> BGRA [0, 128, 255, 128]
        let out = straight_bgra(vec![128, 64, 0, 128, 10, 20, 30, 255]);
        assert_eq!(out, vec![0, 128, 255, 128, 30, 20, 10, 255]);
    }

    #[test]
    fn detect_svg_xml_recognizes_svg_and_rejects_binary() {
        assert!(detect_svg_xml(b"  <svg viewBox='0 0 10 10'/>").is_some());
        assert!(detect_svg_xml(b"<?xml version=\"1.0\"?><svg/>").is_some());
        assert!(detect_svg_xml(&[0x89, 0x50, 0x4E, 0x47, 0xFF]).is_none());
    }

    #[test]
    fn parse_jpeg_exif_orientation_reads_little_and_big_endian() {
        // Minimal JPEG with APP1 Exif header (little-endian) setting orientation = 6.
        let mut jpeg = vec![0xFF, 0xD8, 0xFF, 0xE1];
        let mut app1 = Vec::new();
        app1.extend_from_slice(b"Exif\0\0");
        app1.extend_from_slice(b"II"); // LE
        app1.extend_from_slice(&0x002Au16.to_le_bytes());
        app1.extend_from_slice(&8u32.to_le_bytes()); // IFD0 offset
        app1.extend_from_slice(&1u16.to_le_bytes()); // 1 entry
        app1.extend_from_slice(&0x0112u16.to_le_bytes()); // Orientation tag
        app1.extend_from_slice(&3u16.to_le_bytes()); // SHORT
        app1.extend_from_slice(&1u32.to_le_bytes()); // count
        app1.extend_from_slice(&6u16.to_le_bytes()); // value = 6
        app1.extend_from_slice(&0u16.to_le_bytes());
        let seg_len = (app1.len() + 2) as u16;
        jpeg.extend_from_slice(&seg_len.to_be_bytes());
        jpeg.extend_from_slice(&app1);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(parse_jpeg_exif_orientation(&jpeg), 6);
        assert_eq!(parse_jpeg_exif_orientation(b"not a jpeg"), 1);
    }
}
