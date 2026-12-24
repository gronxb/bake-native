//! CSS font matching on DirectWrite collections: family list → `IDWriteFont` (custom collection
//! first, then the system one), with the generic families Chromium uses on Windows.

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces, stretch_of_width_class};
use windows::Win32::Graphics::DirectWrite::*;
use windows::core::{BOOL, Interface, PCWSTR};

/// A resolved font: the face that shapes, measures and draws, its design metrics, and the family
/// it came from (the base for system fallback).
///
/// `face` never carries DirectWrite simulations: `GetFirstMatchingFont` (and the system fallback)
/// return a regular face with `DWRITE_FONT_SIMULATIONS_BOLD` for `font-weight: 700` when the
/// family has no bold face, and a simulated face has wider advances (about +3.7%) than the face
/// itself. Chromium (and the Apple hosts) shape with the face as it is; a synthetic bold or
/// oblique is a paint effect that never moves a glyph (Chromium: Skia fake bold / skew, checked on
/// Windows with web fonts and regular-only system families). `synthetic` is what CSS asks for on
/// this face (Chromium's rule: bold for weight >= 600 on a face lighter than 600, oblique for
/// italic on an upright face); [`Font::draw_face`] picks the simulated face per run when CSS
/// `font-synthesis` allows it, and drawing keeps the shaped advances.
#[derive(Clone)]
pub struct Font {
    pub font: IDWriteFont,
    pub face: IDWriteFontFace,
    pub metrics: DWRITE_FONT_METRICS,
    pub family: Vec<u16>,
    pub collection: IDWriteFontCollection,
    /// The face's own weight and style (what `face` is).
    pub weight: DWRITE_FONT_WEIGHT,
    pub style: DWRITE_FONT_STYLE,
    /// The weight and style CSS asked for (the system fallback matches against these).
    pub wanted_weight: DWRITE_FONT_WEIGHT,
    pub wanted_style: DWRITE_FONT_STYLE,
    /// Simulations CSS implies on this face (bold, oblique), before `font-synthesis`.
    pub synthetic: DWRITE_FONT_SIMULATIONS,
    /// The face with each non-empty subset of `synthetic` (at most three).
    simulated: Vec<(DWRITE_FONT_SIMULATIONS, IDWriteFontFace)>,
    /// An app face instance (face order, used `wght` bits); `None` for system fonts.
    pub app: Option<(usize, u32)>,
}

// DirectWrite objects from a shared factory are free-threaded.
unsafe impl Send for Font {}
unsafe impl Sync for Font {}

/// Chromium's synthetic bold threshold (`BoldThreshold()`, `SkFontStyle::kSemiBold_Weight`).
const BOLD_THRESHOLD: i32 = 600;

impl Font {
    /// `font` as matched for a CSS request of `weight` / `italic` (its simulations stripped).
    pub fn from_font(
        font: IDWriteFont,
        family: Vec<u16>,
        collection: IDWriteFontCollection,
        weight: i64,
        italic: bool,
    ) -> windows::core::Result<Font> {
        unsafe {
            let reference = font.cast::<IDWriteFont3>()?.GetFontFaceReference()?;
            let face3 = reference.CreateFontFaceWithSimulations(DWRITE_FONT_SIMULATIONS_NONE)?;
            let (own_weight, own_style) = (face3.GetWeight(), own_style(&face3));
            let face: IDWriteFontFace = face3.cast()?;
            let mut metrics = DWRITE_FONT_METRICS::default();
            face.GetMetrics(&mut metrics);
            let wanted_weight = DWRITE_FONT_WEIGHT(weight.clamp(1, 999) as i32);
            let mut synthetic = DWRITE_FONT_SIMULATIONS_NONE;
            if wanted_weight.0 >= BOLD_THRESHOLD && own_weight.0 < BOLD_THRESHOLD {
                synthetic |= DWRITE_FONT_SIMULATIONS_BOLD;
            }
            if italic && own_style == DWRITE_FONT_STYLE_NORMAL {
                synthetic |= DWRITE_FONT_SIMULATIONS_OBLIQUE;
            }
            let mut simulated: Vec<(DWRITE_FONT_SIMULATIONS, IDWriteFontFace)> = Vec::new();
            for sims in [DWRITE_FONT_SIMULATIONS_BOLD, DWRITE_FONT_SIMULATIONS_OBLIQUE, synthetic] {
                if sims.0 != 0 && sims.0 & !synthetic.0 == 0 && !simulated.iter().any(|(s, _)| *s == sims) {
                    simulated.push((sims, reference.CreateFontFaceWithSimulations(sims)?.cast()?));
                }
            }
            Ok(Font {
                weight: own_weight,
                style: own_style,
                wanted_weight,
                wanted_style: if italic { DWRITE_FONT_STYLE_ITALIC } else { DWRITE_FONT_STYLE_NORMAL },
                synthetic,
                simulated,
                font,
                face,
                metrics,
                family,
                collection,
                app: None,
            })
        }
    }

    /// An app face instance (`crate::faces`): `make` creates the face (variation axes
    /// applied) with the given simulations; `synthetic` comes from the face's descriptors.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn app(
        font: IDWriteFont,
        collection: IDWriteFontCollection,
        family: Vec<u16>,
        weight: i64,
        italic: bool,
        synthetic: DWRITE_FONT_SIMULATIONS,
        key: (usize, u32),
        make: impl Fn(DWRITE_FONT_SIMULATIONS) -> windows::core::Result<IDWriteFontFace>,
    ) -> windows::core::Result<Font> {
        unsafe {
            let face = make(DWRITE_FONT_SIMULATIONS_NONE)?;
            let mut metrics = DWRITE_FONT_METRICS::default();
            face.GetMetrics(&mut metrics);
            let mut simulated: Vec<(DWRITE_FONT_SIMULATIONS, IDWriteFontFace)> = Vec::new();
            for sims in [DWRITE_FONT_SIMULATIONS_BOLD, DWRITE_FONT_SIMULATIONS_OBLIQUE, synthetic] {
                if sims.0 != 0 && sims.0 & !synthetic.0 == 0 && !simulated.iter().any(|(s, _)| *s == sims) {
                    simulated.push((sims, make(sims)?));
                }
            }
            Ok(Font {
                weight: font.GetWeight(),
                style: font.GetStyle(),
                wanted_weight: DWRITE_FONT_WEIGHT(weight.clamp(1, 999) as i32),
                wanted_style: if italic { DWRITE_FONT_STYLE_ITALIC } else { DWRITE_FONT_STYLE_NORMAL },
                synthetic,
                simulated,
                font,
                face,
                metrics,
                family,
                collection,
                app: Some(key),
            })
        }
    }

    /// The same face (and instance): characters of both may share a shaped item.
    pub fn same(&self, other: &Font) -> bool {
        self.font == other.font && self.app == other.app
    }

    /// The face to draw with when CSS allows a synthetic bold (`font-synthesis-weight: auto`)
    /// and / or oblique (`font-synthesis-style: auto`): the same glyphs as `face`, drawn at the
    /// shaped advances.
    pub fn draw_face(&self, weight: bool, style: bool) -> &IDWriteFontFace {
        let mut sims = 0;
        if weight {
            sims |= self.synthetic.0 & DWRITE_FONT_SIMULATIONS_BOLD.0;
        }
        if style {
            sims |= self.synthetic.0 & DWRITE_FONT_SIMULATIONS_OBLIQUE.0;
        }
        self.simulated.iter().find(|(s, _)| s.0 == sims).map_or(&self.face, |(_, f)| f)
    }

    pub fn has(&self, c: u32) -> bool {
        unsafe { self.font.HasCharacter(c).map(|b| b.as_bool()).unwrap_or(false) }
    }

    /// px per design unit at `size`.
    pub fn scale(&self, size: f64) -> f64 {
        size / self.metrics.designUnitsPerEm as f64
    }

    /// Advance of the glyph for `c` in design units (0 when the face lacks it).
    pub fn design_advance(&self, c: u32) -> f64 {
        unsafe {
            let mut glyph = 0u16;
            if self.face.GetGlyphIndices(&c, 1, &mut glyph).is_err() || glyph == 0 {
                return 0.0;
            }
            let mut m = DWRITE_GLYPH_METRICS::default();
            if self.face.GetDesignGlyphMetrics(&glyph, 1, &mut m, false).is_err() {
                return 0.0;
            }
            m.advanceWidth as f64
        }
    }

    /// Font-wide glyph bounding box width (`glyphBoxRight - glyphBoxLeft`) in design units from
    /// `IDWriteFontFace1::GetMetrics`, matching Skia's `SkScalerContext_DW::generateFontMetrics`
    /// (`fMaxCharWidth = fXMax - fXMin`).
    pub fn glyph_box_width(&self) -> Option<f64> {
        unsafe {
            let face1 = self.face.cast::<IDWriteFontFace1>().ok()?;
            let mut m1 = DWRITE_FONT_METRICS1::default();
            face1.GetMetrics(&mut m1);
            let w = i32::from(m1.glyphBoxRight) - i32::from(m1.glyphBoxLeft);
            (w > 0).then_some(w as f64)
        }
    }
}

pub fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// The family Chromium's default Windows settings use for a generic family name.
fn generic(name: &str) -> Option<&'static str> {
    Some(match name {
        "system-ui" | "-apple-system" | "blinkmacsystemfont" | "ui-sans-serif" | "ui-rounded" => "Segoe UI",
        "sans-serif" => "Arial",
        "serif" | "ui-serif" | "-webkit-standard" => "Times New Roman",
        "monospace" | "ui-monospace" => "Consolas",
        "cursive" => "Comic Sans MS",
        "fantasy" => "Impact",
        _ => return None,
    })
}

/// Default when no family in the list is installed (Chromium's standard font on Windows).
pub const DEFAULT_FAMILY: &str = "Times New Roman";

/// [`find`] in the app's own font files: CSS Fonts 4 picks among them, as for `@font-face`.
/// (DirectWrite takes the nearest weight, which the system's fonts keep.)
pub fn find_app(collection: &IDWriteFontCollection, family: &str, weight: i64, italic: bool) -> Option<Font> {
    let name = wide(family);
    unsafe {
        let mut index = 0;
        let mut exists = BOOL(0);
        collection.FindFamilyName(PCWSTR(name.as_ptr()), &mut index, &mut exists).ok()?;
        if !exists.as_bool() {
            return None;
        }
        let family = collection.GetFontFamily(index).ok()?;
        // A family also lists the styles DirectWrite can simulate.
        let fonts: Vec<IDWriteFont> = (0..family.GetFontCount())
            .filter_map(|i| family.GetFont(i).ok())
            .filter(|f| f.GetSimulations() == DWRITE_FONT_SIMULATIONS_NONE)
            .collect();
        let faces: Vec<FaceDescriptors> = fonts
            .iter()
            .map(|f| {
                let weight = f.GetWeight().0 as f32;
                let face = f.cast::<IDWriteFont3>().and_then(|f| f.CreateFontFace());
                let slant = match face.map_or(f.GetStyle(), |face| own_style(&face)) {
                    DWRITE_FONT_STYLE_ITALIC => FaceSlant::Italic,
                    DWRITE_FONT_STYLE_OBLIQUE => FaceSlant::Oblique,
                    _ => FaceSlant::Upright,
                };
                // `DWRITE_FONT_STRETCH` has the numbers of `usWidthClass`.
                let stretch = stretch_of_width_class(f.GetStretch().0 as u16);
                FaceDescriptors { stretch, slant, weight: (weight, weight) }
            })
            .collect();
        let first = *match_faces(&faces, weight as f32, italic, 100.0).first()?;
        Font::from_font(fonts[first].clone(), name, collection.clone(), weight, italic).ok()
    }
}

pub fn find(collection: &IDWriteFontCollection, family: &str, weight: i64, italic: bool) -> Option<Font> {
    let name = wide(family);
    unsafe {
        let mut index = 0;
        let mut exists = BOOL(0);
        collection.FindFamilyName(PCWSTR(name.as_ptr()), &mut index, &mut exists).ok()?;
        if !exists.as_bool() {
            return None;
        }
        let style = if italic { DWRITE_FONT_STYLE_ITALIC } else { DWRITE_FONT_STYLE_NORMAL };
        let font = collection
            .GetFontFamily(index)
            .ok()?
            .GetFirstMatchingFont(DWRITE_FONT_WEIGHT(weight.clamp(1, 999) as i32), DWRITE_FONT_STRETCH_NORMAL, style)
            .ok()?;
        Font::from_font(font, name, collection.clone(), weight, italic).ok()
    }
}

/// The value of the `slnt` axis, 0 without that axis.
fn slant_axis(face: &IDWriteFontFace3) -> f32 {
    let read = || -> windows::core::Result<f32> {
        unsafe {
            let face: IDWriteFontFace5 = face.cast()?;
            let mut axes = vec![DWRITE_FONT_AXIS_VALUE::default(); face.GetFontAxisValueCount() as usize];
            face.GetFontAxisValues(&mut axes)?;
            Ok(axes.iter().find(|a| a.axisTag == DWRITE_FONT_AXIS_TAG_SLANT).map_or(0.0, |a| a.value))
        }
    };
    read().unwrap_or(0.0)
}

/// The style of a face. DirectWrite counts the `ital` axis of an instance but not `slnt`.
fn own_style(face: &IDWriteFontFace3) -> DWRITE_FONT_STYLE {
    match unsafe { face.GetStyle() } {
        DWRITE_FONT_STYLE_NORMAL if slant_axis(face) != 0.0 => DWRITE_FONT_STYLE_OBLIQUE,
        style => style,
    }
}

/// The CSS family name without quotes, and its Windows equivalent when generic.
pub fn family_candidates(raw: &str) -> String {
    let name = raw.trim_matches(|c: char| c == '"' || c == '\'' || c.is_whitespace());
    generic(&name.to_ascii_lowercase()).map_or_else(|| name.to_string(), str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Geist with its weight axis renamed to `slnt`: the nine instances have the slants 0 to -8.
    fn slanted_instances() -> (IDWriteFontCollection, std::path::PathBuf) {
        let source = concat!(env!("CARGO_MANIFEST_DIR"), "/../../../../packages/core/fonts/Geist-Variable.ttf");
        let mut font = std::fs::read(source).unwrap();
        let short = |font: &[u8], at: usize| usize::from(u16::from_be_bytes([font[at], font[at + 1]]));
        let long = |font: &[u8], at: usize| u32::from_be_bytes(font[at..at + 4].try_into().unwrap()) as usize;
        let table = |font: &[u8], tag: &[u8]| {
            let record = (0..short(font, 4)).map(|i| 12 + i * 16).find(|&at| &font[at..at + 4] == tag).unwrap();
            long(font, record + 8)
        };
        let (fvar, stat) = (table(&font, b"fvar"), table(&font, b"STAT"));
        let axis = fvar + short(&font, fvar + 4);
        let (axis_size, count, size) = (short(&font, fvar + 10), short(&font, fvar + 12), short(&font, fvar + 14));
        font[axis..axis + 4].copy_from_slice(b"slnt");
        for (i, value) in [-10i32, 0, 0].into_iter().enumerate() {
            font[axis + 4 + i * 4..axis + 8 + i * 4].copy_from_slice(&(value << 16).to_be_bytes());
        }
        for i in 0..count {
            let at = axis + axis_size + i * size + 4;
            font[at..at + 4].copy_from_slice(&(-(i as i32) << 16).to_be_bytes());
        }
        let design_axis = stat + long(&font, stat + 8);
        font[design_axis..design_axis + 4].copy_from_slice(b"slnt");
        let file = std::env::temp_dir().join(format!("bake-text-windows-slanted-instances-{}.ttf", std::process::id()));
        std::fs::write(&file, font).unwrap();
        unsafe {
            let factory: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).unwrap();
            let path = wide(&file.to_string_lossy());
            let reference = factory.CreateFontFileReference(PCWSTR(path.as_ptr()), None).unwrap();
            let builder = factory.CreateFontSetBuilder().unwrap();
            builder.AddFontFile(&reference).unwrap();
            let set = builder.CreateFontSet().unwrap();
            (factory.CreateFontCollectionFromFontSet(&set).unwrap().cast().unwrap(), file)
        }
    }

    /// DirectWrite calls an instance that is slanted by its axis normal.
    #[test]
    fn a_slanted_instance_draws_italic_text_only() {
        let (fonts, file) = slanted_instances();
        // DirectWrite puts the name of an axis value into the family name.
        let mut name = [0; 64];
        let count = unsafe {
            let family = fonts.GetFontFamily(0).unwrap();
            family.GetFamilyNames().unwrap().GetString(0, &mut name).unwrap();
            family.GetFontCount()
        };
        let name = String::from_utf16_lossy(&name);
        let name = name.trim_end_matches('\0');
        assert!(count >= 9, "SETUP: {count} instances");
        let slant = |italic| {
            let font = find_app(&fonts, name, 400, italic).expect("SETUP: the family is found");
            (slant_axis(&font.face.cast().unwrap()), font.synthetic)
        };
        assert_eq!(slant(false), (0.0, DWRITE_FONT_SIMULATIONS_NONE), "upright text");
        let (axis, synthetic) = slant(true);
        assert!(axis < 0.0, "italic text draws the slant {axis}");
        assert_eq!(synthetic, DWRITE_FONT_SIMULATIONS_NONE, "a slanted face is not slanted again");
        drop(fonts);
        // DirectWrite may still hold the file.
        let _ = std::fs::remove_file(file);
    }
}
