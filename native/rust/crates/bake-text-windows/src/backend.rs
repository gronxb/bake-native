//! The DirectWrite [`TextBackend`].

use std::collections::HashMap;
use std::ops::Range;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicUsize, Ordering};

use bake_text::faces::{ChainEntry, FontFaceSet};
use bake_text::{FontMetrics, LineBox, LineWidth, PaintTarget, Paragraph, ShapeRun, Shaped, TextBackend, TextStyle};
use windows::Win32::Graphics::DirectWrite::*;
use windows::core::{ComObject, Interface, PCWSTR, Result};

use crate::analysis::{Analysis, LOCALE};
use crate::faces::{Loaded, Loader};
use crate::font::{self, Font};

/// How [`TextBackend::line_width`] answers.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum LineWidthMode {
    /// No callback: the shared layout sums the shaped advances (the default).
    #[default]
    AdvanceSum,
    /// Measure each range with a fresh `IDWriteTextLayout` (reshapes at the range edges, much
    /// slower). Kept to compare against.
    TextLayout,
}

/// DirectWrite shaping, metrics, line breaks and Direct2D drawing.
pub struct DirectWriteBackend {
    factory: IDWriteFactory5,
    analyzer: IDWriteTextAnalyzer,
    fallback: IDWriteFontFallback,
    system: IDWriteFontCollection,
    custom: Option<IDWriteFontCollection>,
    /// The app's `@font-face` faces, matched in `bake_text::faces` (CSS Fonts 4).
    faces: FontFaceSet,
    loader: Option<Loader>,
    /// Each face's loaded file, by declaration order (`None`: no source loads).
    loaded: Mutex<HashMap<usize, Option<Arc<Loaded>>>>,
    /// App face instances by (face order, requested weight, italic).
    instances: Mutex<HashMap<(usize, i64, bool), Option<Font>>>,
    fonts: Mutex<HashMap<(Vec<String>, i64, bool), Arc<Resolved>>>,
    mode: LineWidthMode,
    fallback_runs: AtomicUsize,
}

// A shared DirectWrite factory and the objects it creates are free-threaded.
unsafe impl Send for DirectWriteBackend {}
unsafe impl Sync for DirectWriteBackend {}

/// A `font-family` list resolved for one weight / style: the per-character fallback chain
/// (fonts with their `unicode-range`, `None` = every character) and the first available font
/// (metrics, the base of system fallback).
pub(crate) struct Resolved {
    pub entries: Vec<(Font, Option<Vec<(u32, u32)>>)>,
    pub primary: usize,
}

unsafe impl Send for Resolved {}
unsafe impl Sync for Resolved {}

/// One shaped run of equal font, script and bidi level.
pub(crate) struct Item {
    pub range: Range<usize>,
    pub font: Font,
    pub size: f32,
    pub level: u8,
    pub glyphs: Vec<u16>,
    /// Glyph advances with letter-spacing added after each cluster.
    pub advances: Vec<f32>,
    pub offsets: Vec<DWRITE_GLYPH_OFFSET>,
    /// UTF-16 unit (relative to `range.start`) ??first glyph of its cluster.
    pub clusters: Vec<u16>,
    pub style: TextStyle,
}

impl Item {
    /// Glyphs of the clusters that start in the absolute UTF-16 range `range` (on cluster
    /// boundaries, clipped to the item).
    pub fn glyph_range(&self, range: Range<usize>) -> Range<usize> {
        let at = |unit: usize| {
            if unit >= self.range.end { self.glyphs.len() } else { self.clusters[unit.max(self.range.start) - self.range.start] as usize }
        };
        let (a, b) = (at(range.start), at(range.end));
        a.min(b)..a.max(b)
    }
}

/// The paragraph state kept for `line_width` and `draw`.
pub(crate) struct DwParagraph {
    pub text: Vec<u16>,
    pub rtl: bool,
    pub items: Vec<Item>,
    pub runs: Vec<(Range<usize>, Font, TextStyle)>,
}

unsafe impl Send for DwParagraph {}
unsafe impl Sync for DwParagraph {}

/// UAX #14 class CJ (small kana and the prolonged sound mark). DirectWrite resolves CJ to NS
/// (strict); ICU's default `line-break: normal`, which Chromium uses, resolves it to ID.
fn conditional_japanese_starter(c: u16) -> bool {
    matches!(c,
        0x3041 | 0x3043 | 0x3045 | 0x3047 | 0x3049 | 0x3063 | 0x3083 | 0x3085 | 0x3087 | 0x308E | 0x3095 | 0x3096 |
        0x30A1 | 0x30A3 | 0x30A5 | 0x30A7 | 0x30A9 | 0x30C3 | 0x30E3 | 0x30E5 | 0x30E7 | 0x30EE | 0x30F5 | 0x30F6 |
        0x30FC | 0x31F0..=0x31FF | 0xFF67..=0xFF70)
}

/// Characters of UAX #14 class ID (and CJ resolved to ID) in the BMP: kana, CJK ideographs,
/// Hangul syllables, fullwidth letters.
fn ideographic(c: u16) -> bool {
    matches!(c, 0x3040..=0x30FF | 0x31F0..=0x31FF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xAC00..=0xD7A3 | 0xF900..=0xFAFF | 0xFF21..=0xFF3A | 0xFF41..=0xFF5A | 0xFF66..=0xFF9D)
        && !matches!(c, 0x309B..=0x309E | 0x30A0 | 0x30FB | 0x30FD | 0x30FE)
}

/// Characters not shaped (advance 0; the shared layout handles tabs and newlines).
fn unshaped(c: u16) -> bool {
    matches!(c, 0x09 | 0x0A | 0x0D)
}

/// Characters that stay in the font of the character before them.
fn follows(c: u32) -> bool {
    matches!(c, 0x0300..=0x036F | 0x200C | 0x200D | 0x20E3 | 0xFE00..=0xFE0F | 0x1F3FB..=0x1F3FF | 0xE0020..=0xE007F | 0xE0100..=0xE01EF)
}

/// Format characters that get no letter-spacing.
fn spacing_exempt(c: u32) -> bool {
    follows(c) || matches!(c, 0x200B | 0x2060 | 0xFEFF)
}

fn scalar_at(text: &[u16], i: usize) -> (u32, usize) {
    let c = text[i] as u32;
    if (0xD800..0xDC00).contains(&c) && i + 1 < text.len() && (0xDC00..0xE000).contains(&(text[i + 1] as u32)) {
        (0x10000 + ((c - 0xD800) << 10) + (text[i + 1] as u32 - 0xDC00), 2)
    } else {
        (c, 1)
    }
}

const INSUFFICIENT_BUFFER: i32 = 0x8007007Au32 as i32;

#[inline]
fn make_feature_tag(tag: &str) -> DWRITE_FONT_FEATURE_TAG {
    let b = tag.as_bytes();
    debug_assert_eq!(b.len(), 4);
    DWRITE_FONT_FEATURE_TAG(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

/// Build the DirectWrite feature list for a non-zero `font-variant-numeric` bitmask.
/// DirectWrite replaces its default feature set whenever an explicit feature list is provided,
/// so preserve the standard defaults (`kern`, `liga`, `clig`, `calt`) alongside the requested
/// numeric tags (`lnum`/`onum`/`pnum`/`tnum`/`zero`).
fn numeric_dwrite_features(font_variant_numeric: u8) -> Vec<DWRITE_FONT_FEATURE> {
    if font_variant_numeric == 0 {
        return Vec::new();
    }
    let tags = bake_text::FontVariantNumeric::from_bits(font_variant_numeric).open_type_tags();
    if tags.is_empty() {
        return Vec::new();
    }
    let mut out = Vec::with_capacity(4 + tags.len());
    for default_tag in ["kern", "liga", "clig", "calt"] {
        out.push(DWRITE_FONT_FEATURE {
            nameTag: make_feature_tag(default_tag),
            parameter: 1,
        });
    }
    for (tag, parameter) in tags {
        out.push(DWRITE_FONT_FEATURE {
            nameTag: make_feature_tag(tag),
            parameter,
        });
    }
    out
}

impl DirectWriteBackend {
    /// The system font collection only.
    pub fn new() -> Result<Self> {
        Self::with_font_files::<&Path>(&[])
    }

    /// The fonts in `files` as a custom collection searched before the system one.
    pub fn with_font_files<P: AsRef<Path>>(files: &[P]) -> Result<Self> {
        Self::with_fonts(files, FontFaceSet::default())
    }

    /// The app's `@font-face` faces (each loaded app-scoped into its own collection,
    /// see `crate::faces`).
    pub fn with_faces(faces: FontFaceSet) -> Result<Self> {
        Self::with_fonts::<&Path>(&[], faces)
    }

    /// [`Self::with_font_files`] and [`Self::with_faces`] together.
    pub fn with_fonts<P: AsRef<Path>>(files: &[P], faces: FontFaceSet) -> Result<Self> {
        unsafe {
            let factory: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
            let base: &IDWriteFactory = &factory;
            let analyzer = base.CreateTextAnalyzer()?;
            let fallback = factory.GetSystemFontFallback()?;
            let mut system = None;
            base.GetSystemFontCollection(&mut system, false)?;
            let custom = if files.is_empty() {
                None
            } else {
                let builder = factory.CreateFontSetBuilder()?;
                for file in files {
                    let path = font::wide(&file.as_ref().to_string_lossy());
                    let reference = base.CreateFontFileReference(PCWSTR(path.as_ptr()), None)?;
                    builder.AddFontFile(&reference)?;
                }
                let set = builder.CreateFontSet()?;
                Some(factory.CreateFontCollectionFromFontSet(&set)?.cast::<IDWriteFontCollection>()?)
            };
            let loader = if faces.is_empty() { None } else { Some(Loader::new(&factory)?) };
            Ok(DirectWriteBackend {
                faces,
                loader,
                loaded: Mutex::new(HashMap::new()),
                instances: Mutex::new(HashMap::new()),
                factory,
                analyzer,
                fallback,
                system: system.expect("system font collection"),
                custom,
                fonts: Mutex::new(HashMap::new()),
                mode: LineWidthMode::default(),
                fallback_runs: AtomicUsize::new(0),
            })
        }
    }

    pub fn with_line_width_mode(mut self, mode: LineWidthMode) -> Self {
        self.mode = mode;
        self
    }

    /// Number of character runs shaped with a system fallback font so far.
    pub fn fallback_runs(&self) -> usize {
        self.fallback_runs.load(Ordering::Relaxed)
    }

    /// The family name the face for `style` was found under.
    pub fn resolved_family(&self, style: &TextStyle) -> String {
        let f = self.resolve(style);
        String::from_utf16_lossy(&f.family[..f.family.len() - 1])
    }

    /// Width of `start..end` of a paragraph this backend shaped, measured by an
    /// `IDWriteTextLayout` (whatever the [`LineWidthMode`]).
    pub fn text_layout_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        self.layout_width(paragraph.downcast_ref::<DwParagraph>()?, start, end).ok()
    }

    /// The first available font of `style` (metrics, line height, the system fallback base).
    fn resolve(&self, style: &TextStyle) -> Font {
        let r = self.resolve_chain(style);
        r.entries[r.primary].0.clone()
    }

    /// The face of an app font for a request (loaded once per face, instantiated per weight).
    fn app_font(&self, face: &bake_text::FontFace, weight: i64, italic: bool) -> Option<Font> {
        let loader = self.loader.as_ref()?;
        let key = (face.order, weight, italic);
        if let Some(f) = self.instances.lock().unwrap().get(&key) {
            return f.clone();
        }
        let loaded = self.loaded.lock().unwrap().entry(face.order).or_insert_with(|| loader.load(face).map(Arc::new)).clone();
        let font = loaded.and_then(|l| loader.instance(&l, face, weight, italic, &face.rule.family).ok());
        self.instances.lock().unwrap().insert(key, font.clone());
        font
    }

    /// The `font-family` list of `style` as a fallback chain (see [`Resolved`]): app faces
    /// matched by `bake_text::faces` (CSS Fonts 4), installed families by name.
    fn resolve_chain(&self, style: &TextStyle) -> Arc<Resolved> {
        let key = (style.font_family.as_ref().clone(), style.font_weight, style.italic);
        if let Some(r) = self.fonts.lock().unwrap().get(&key) {
            return r.clone();
        }
        let find = |name: &str| {
            self.custom
                .as_ref()
                .and_then(|c| font::find(c, name, style.font_weight, style.italic))
                .or_else(|| font::find(&self.system, name, style.font_weight, style.italic))
        };
        let mut entries: Vec<(Font, Option<Vec<(u32, u32)>>)> = Vec::new();
        let mut primary = None;
        for entry in self.faces.chain(&style.font_family, style.font_weight as f32, style.italic, 100.0) {
            match entry {
                ChainEntry::Face(face) => {
                    if let Some(f) = self.app_font(face, style.font_weight, style.italic) {
                        if primary.is_none() && face.covers(0x20) {
                            primary = Some(entries.len());
                        }
                        let all = face.rule.unicode_range == [bake_text::faces::ALL_CODE_POINTS];
                        entries.push((f, (!all).then(|| face.rule.unicode_range.clone())));
                    }
                }
                ChainEntry::Platform(name) => {
                    if let Some(f) = find(&font::family_candidates(&name)) {
                        primary.get_or_insert(entries.len());
                        entries.push((f, None));
                    }
                }
            }
        }
        let primary = match primary {
            Some(p) => p,
            None => {
                entries.push((find(font::DEFAULT_FAMILY).or_else(|| find("Segoe UI")).expect("no usable font"), None));
                entries.len() - 1
            }
        };
        let r = Arc::new(Resolved { entries, primary });
        self.fonts.lock().unwrap().insert(key, r.clone());
        r
    }

    /// The font of each unit of `range`: the first font of the chain (`fonts` ids with their
    /// `unicode-range`) that may draw the character and has it, the system fallback elsewhere.
    #[allow(clippy::too_many_arguments)]
    fn assign_fonts(
        &self,
        source: &IDWriteTextAnalysisSource,
        text: &[u16],
        range: Range<usize>,
        chain: &[(usize, Option<Vec<(u32, u32)>>)],
        base: usize,
        fonts: &mut Vec<Font>,
        font_of: &mut [usize],
    ) {
        let pick = |fonts: &Vec<Font>, c: u32| {
            chain
                .iter()
                .find(|(id, r)| r.as_ref().is_none_or(|r| r.iter().any(|&(a, b)| a <= c && c <= b)) && fonts[*id].has(c))
                .map(|(id, _)| *id)
        };
        let covered = |fonts: &Vec<Font>, i: usize| {
            let (c, _) = scalar_at(text, i);
            unshaped(text[i]) || (follows(c) && i > range.start) || pick(fonts, c).is_some()
        };
        let mut i = range.start;
        while i < range.end {
            let (c, w) = scalar_at(text, i);
            if covered(fonts, i) {
                let id = if follows(c) && i > range.start {
                    font_of[i - 1]
                } else if unshaped(text[i]) {
                    base
                } else {
                    pick(fonts, c).unwrap_or(base)
                };
                font_of[i..i + w].fill(id);
                i += w;
                continue;
            }
            let mut j = i + w;
            while j < range.end && !covered(fonts, j) {
                j += scalar_at(text, j).1;
            }
            let mut p = i;
            while p < j {
                let mut length = 0u32;
                let mut mapped: Option<IDWriteFont> = None;
                let mut scale = 1.0f32;
                let b = fonts[base].clone();
                let ok = unsafe {
                    self.fallback.MapCharacters(
                        source,
                        p as u32,
                        (j - p) as u32,
                        &b.collection,
                        PCWSTR(b.family.as_ptr()),
                        b.wanted_weight,
                        b.wanted_style,
                        DWRITE_FONT_STRETCH_NORMAL,
                        &mut length,
                        &mut mapped,
                        &mut scale,
                    )
                };
                let length = if ok.is_ok() { (length as usize).clamp(1, j - p) } else { j - p };
                let id = match mapped {
                    Some(m) => {
                        self.fallback_runs.fetch_add(1, Ordering::Relaxed);
                        match fonts.iter().position(|f| f.font == m && f.app.is_none()) {
                            Some(id) => id,
                            None => match Font::from_font(
                                m,
                                b.family.clone(),
                                b.collection.clone(),
                                b.wanted_weight.0 as i64,
                                b.wanted_style != DWRITE_FONT_STYLE_NORMAL,
                            ) {
                                Ok(f) => {
                                    fonts.push(f);
                                    fonts.len() - 1
                                }
                                Err(_) => base,
                            },
                        }
                    }
                    None => base,
                };
                font_of[p..p + length].fill(id);
                p += length;
            }
            i = j;
        }
    }

    /// Whether DirectWrite's script for a segment is Common, Inherited or Unknown (ISO 15924
    /// Zyyy, Zinh, Zzzz).
    fn is_common(&self, script: DWRITE_SCRIPT_ANALYSIS) -> bool {
        let Ok(a1) = self.analyzer.cast::<IDWriteTextAnalyzer1>() else { return false };
        let mut p = DWRITE_SCRIPT_PROPERTIES::default();
        unsafe { a1.GetScriptProperties(script, &mut p) }.is_ok() && matches!(p.isoScriptNumber, 994 | 998 | 999)
    }

    /// DirectWrite's script id for Latin (the script of "A").
    fn latin_script(&self) -> u16 {
        static LATIN: std::sync::OnceLock<u16> = std::sync::OnceLock::new();
        *LATIN.get_or_init(|| {
            let text = [u16::from(b'A')];
            let analysis = ComObject::new(Analysis::new(&text, false));
            let source: IDWriteTextAnalysisSource = analysis.to_interface();
            let sink: IDWriteTextAnalysisSink = analysis.to_interface();
            unsafe { self.analyzer.AnalyzeScript(&source, 0, 1, &sink).expect("AnalyzeScript") };
            analysis.scripts.borrow().first().map_or(0, |s| s.2.script)
        })
    }

    /// DirectWrite's analysis of U+2026 on its own: script Common (Zyyy, no script extensions),
    /// shaped with the font's DFLT script. The script Blink shapes an inserted ellipsis with
    /// (`LineTruncator::SetupEllipsis` shapes the ellipsis string alone, so its script run
    /// iterator resolves Common, which HarfBuzz maps to DFLT).
    fn common_script(&self) -> DWRITE_SCRIPT_ANALYSIS {
        static COMMON: std::sync::OnceLock<(u16, i32)> = std::sync::OnceLock::new();
        let &(script, shapes) = COMMON.get_or_init(|| {
            let text = [0x2026u16];
            let analysis = ComObject::new(Analysis::new(&text, false));
            let source: IDWriteTextAnalysisSource = analysis.to_interface();
            let sink: IDWriteTextAnalysisSink = analysis.to_interface();
            unsafe { self.analyzer.AnalyzeScript(&source, 0, 1, &sink).expect("AnalyzeScript") };
            analysis.scripts.borrow().first().map_or((0, 0), |s| (s.2.script, s.2.shapes.0))
        });
        DWRITE_SCRIPT_ANALYSIS { script, shapes: DWRITE_SCRIPT_SHAPES(shapes) }
    }

    fn shape_item(&self, text: &[u16], range: Range<usize>, font: &Font, style: &TextStyle, script: DWRITE_SCRIPT_ANALYSIS, level: u8) -> Item {
        let slice = &text[range.clone()];
        let len = slice.len();
        let rtl = level & 1 == 1;
        let size = style.font_size as f32;
        // Fast path when `font_variant_numeric == 0`: pass `None` so DirectWrite keeps its exact
        // default feature set (kerning included) with zero overhead. When numeric variants are
        // requested, explicitly re-enable default features alongside the OpenType numeric tags.
        let mut dwrite_features = numeric_dwrite_features(style.font_variant_numeric);
        let typo_features = (!dwrite_features.is_empty()).then(|| DWRITE_TYPOGRAPHIC_FEATURES {
            features: dwrite_features.as_mut_ptr(),
            featureCount: dwrite_features.len() as u32,
        });
        let feature_ptr: [*const DWRITE_TYPOGRAPHIC_FEATURES; 1] = [
            typo_features
                .as_ref()
                .map_or(std::ptr::null(), |f| f as *const DWRITE_TYPOGRAPHIC_FEATURES),
        ];
        let feature_len: [u32; 1] = [len as u32];
        let (features_arg, feature_lens_arg, feature_ranges): (
            Option<*const *const DWRITE_TYPOGRAPHIC_FEATURES>,
            Option<*const u32>,
            u32,
        ) = if typo_features.is_some() {
            (Some(feature_ptr.as_ptr()), Some(feature_len.as_ptr()), 1)
        } else {
            (None, None, 0)
        };
        let locale = PCWSTR(LOCALE.as_ptr());
        let mut clusters = vec![0u16; len];
        let mut text_props = vec![DWRITE_SHAPING_TEXT_PROPERTIES::default(); len];
        let mut max = len * 3 / 2 + 16;
        let (glyphs, glyph_props) = loop {
            let mut glyphs = vec![0u16; max];
            let mut glyph_props = vec![DWRITE_SHAPING_GLYPH_PROPERTIES::default(); max];
            let mut count = 0u32;
            let r = unsafe {
                self.analyzer.GetGlyphs(
                    PCWSTR(slice.as_ptr()),
                    len as u32,
                    &font.face,
                    false,
                    rtl,
                    &script,
                    locale,
                    None::<&IDWriteNumberSubstitution>,
                    features_arg,
                    feature_lens_arg,
                    feature_ranges,
                    max as u32,
                    clusters.as_mut_ptr(),
                    text_props.as_mut_ptr(),
                    glyphs.as_mut_ptr(),
                    glyph_props.as_mut_ptr(),
                    &mut count,
                )
            };
            match r {
                Ok(()) => {
                    glyphs.truncate(count as usize);
                    glyph_props.truncate(count as usize);
                    break (glyphs, glyph_props);
                }
                Err(e) if e.code().0 == INSUFFICIENT_BUFFER && max < 1 << 20 => max *= 2,
                Err(e) => panic!("GetGlyphs failed: {e}"),
            }
        };
        let count = glyphs.len();
        let mut advances = vec![0f32; count];
        let mut offsets = vec![DWRITE_GLYPH_OFFSET::default(); count];
        unsafe {
            self.analyzer
                .GetGlyphPlacements(
                    PCWSTR(slice.as_ptr()),
                    clusters.as_ptr(),
                    text_props.as_mut_ptr(),
                    len as u32,
                    glyphs.as_ptr(),
                    glyph_props.as_ptr(),
                    count as u32,
                    &font.face,
                    size,
                    false,
                    rtl,
                    &script,
                    locale,
                    features_arg,
                    feature_lens_arg,
                    feature_ranges,
                    advances.as_mut_ptr(),
                    offsets.as_mut_ptr(),
                )
                .expect("GetGlyphPlacements");
        }
        // An inserted ellipsis has no letter-spacing (Blink shapes it with HarfBuzz alone; the
        // spacing of the line's items never reaches it).
        if style.letter_spacing != 0.0 && !style.ellipsis {
            let spacing = style.letter_spacing as f32;
            let mut starts: Vec<usize> = clusters.iter().map(|&g| g as usize).collect();
            starts.sort_unstable();
            starts.dedup();
            for k in 0..len {
                if (k > 0 && clusters[k] == clusters[k - 1]) || spacing_exempt(scalar_at(slice, k).0) {
                    continue;
                }
                let g = clusters[k] as usize;
                let end = starts.iter().copied().find(|&s| s > g).unwrap_or(count);
                if end > g {
                    advances[end - 1] += spacing;
                }
            }
        }
        Item { range, font: font.clone(), size, level, glyphs, advances, offsets, clusters, style: style.clone() }
    }

    /// `IDWriteTextLayout` metrics of `start..end` with the paragraph's run styles.
    fn layout_width(&self, p: &DwParagraph, start: usize, end: usize) -> Result<LineWidth> {
        let (_, first, style) = p.runs.iter().find(|(r, ..)| r.contains(&start)).or(p.runs.first()).expect("runs");
        unsafe {
            let format = self.factory.CreateTextFormat(
                PCWSTR(first.family.as_ptr()),
                &first.collection,
                first.weight,
                first.style,
                DWRITE_FONT_STRETCH_NORMAL,
                style.font_size as f32,
                PCWSTR(LOCALE.as_ptr()),
            )?;
            format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP)?;
            if p.rtl {
                format.SetReadingDirection(DWRITE_READING_DIRECTION_RIGHT_TO_LEFT)?;
            }
            let layout = self.factory.CreateTextLayout(&p.text[start..end], &format, 1.0e7, 1.0e7)?;
            let layout1: IDWriteTextLayout1 = layout.cast()?;
            for (range, font, style) in &p.runs {
                let a = range.start.max(start);
                let b = range.end.min(end);
                if a >= b {
                    continue;
                }
                let r = DWRITE_TEXT_RANGE { startPosition: (a - start) as u32, length: (b - a) as u32 };
                layout.SetFontCollection(&font.collection, r)?;
                layout.SetFontFamilyName(PCWSTR(font.family.as_ptr()), r)?;
                layout.SetFontWeight(font.weight, r)?;
                layout.SetFontStyle(font.style, r)?;
                layout.SetFontSize(style.font_size as f32, r)?;
                if style.letter_spacing != 0.0 && !style.ellipsis {
                    layout1.SetCharacterSpacing(0.0, style.letter_spacing as f32, 0.0, r)?;
                }
                if style.font_variant_numeric != 0 {
                    let feats = numeric_dwrite_features(style.font_variant_numeric);
                    if !feats.is_empty() {
                        let typography = self.factory.CreateTypography()?;
                        for f in feats {
                            typography.AddFontFeature(f)?;
                        }
                        layout.SetTypography(&typography, r)?;
                    }
                }
            }
            let mut m = DWRITE_TEXT_METRICS::default();
            layout.GetMetrics(&mut m)?;
            Ok(LineWidth {
                typographic: m.widthIncludingTrailingWhitespace as f64,
                trailing_whitespace: (m.widthIncludingTrailingWhitespace - m.width) as f64,
            })
        }
    }
}

impl TextBackend for DirectWriteBackend {
    fn primary_has_char(&self, style: &TextStyle, c: char) -> bool {
        self.resolve(style).has(c as u32)
    }

    fn font_metrics(&self, style: &TextStyle) -> FontMetrics {
        let f = self.resolve(style);
        let s = f.scale(style.font_size);
        let m = &f.metrics;
        // Blink rounds ascent and descent to whole px (SimpleFontData::PlatformInit, as the
        // CoreText and Android backends do): the line box, the baseline the host draws at
        // (`TextLayout::position`: floored half-leading + ascent) and the top of an inline text
        // fragment (bake-document flow.rs) all use the rounded values. Unrounded, Windows text sat
        // up to 0.76 px off Chrome's baseline (lane AO: 16px/24 drew at 18.56 instead of 19,
        // 15px/20 at 16.4 instead of 16), and a fragment's snapped top no longer snapped its
        // baseline. `BAKE_WIN_TEXT_ROUND=0` keeps them unrounded (before / after measurements).
        static ROUND: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        let round = *ROUND.get_or_init(|| std::env::var("BAKE_WIN_TEXT_ROUND").map_or(true, |v| v != "0"));
        let px = |v: f64| if round { v.round() } else { v };
        let ascent = px(m.ascent as f64 * s);
        let descent = px(m.descent as f64 * s);
        let leading = m.lineGap as f64 * s;
        FontMetrics {
            ascent,
            descent,
            leading,
            // Blink on Windows (Skia) rounds each metric.
            normal_line_height: ascent.round() + descent.round() + leading.round(),
            space_advance: f.design_advance(0x20) * s,
        }
    }

    /// Chromium on Windows: Skia's DirectWrite scaler reports `DWRITE_FONT_METRICS::xHeight`
    /// (design units, from `IDWriteFontFace::GetMetrics`, scaled by the text size) as
    /// `SkFontMetrics::fXHeight`; Blink uses it unrounded, or `ascent * 0.56` (rounded ascent)
    /// when it is 0 (`SimpleFontData::PlatformInit`). Checked against Chromium for 13 fonts at
    /// five sizes by `bake-host-windows/tests/xheight_chromium.rs`.
    fn x_height(&self, style: &TextStyle) -> Option<f64> {
        let f = self.resolve(style);
        if f.metrics.xHeight > 0 {
            Some(f.metrics.xHeight as f64 * f.scale(style.font_size))
        } else {
            Some(self.font_metrics(style).ascent * 0.56)
        }
    }

    fn shape(&self, text: &[u16], runs: &[ShapeRun<'_>]) -> Shaped {
        self.shape_directed(text, runs, false)
    }

    fn shape_directed(&self, text: &[u16], runs: &[ShapeRun<'_>], rtl: bool) -> Shaped {
        let n = text.len();
        let mut advances = vec![0.0; n];
        let mut items = Vec::new();
        let mut styled = Vec::new();
        if n > 0 {
            let analysis = ComObject::new(Analysis::new(text, rtl));
            let source: IDWriteTextAnalysisSource = analysis.to_interface();
            let sink: IDWriteTextAnalysisSink = analysis.to_interface();
            unsafe {
                self.analyzer.AnalyzeScript(&source, 0, n as u32, &sink).expect("AnalyzeScript");
                self.analyzer.AnalyzeBidi(&source, 0, n as u32, &sink).expect("AnalyzeBidi");
            }
            let mut scripts = analysis.scripts.borrow().clone();
            // Text with no strong script (digits, punctuation: "5:00", "2,256") is shaped as the
            // locale's script, as Blink does (its script run segmenter falls back to the
            // locale's script, Latin for en-US). DirectWrite leaves it Common and shapes it with
            // the DFLT script, which can miss a font's Latin features (a `locl` in the Latin
            // default language system that swaps the digits, as in the parity test face).
            for s in scripts.iter_mut() {
                if self.is_common(s.2) {
                    s.2.script = self.latin_script();
                }
            }
            let mut script_of = vec![usize::MAX; n];
            for (k, &(p, l, _)) in scripts.iter().enumerate() {
                script_of[p as usize..(p + l) as usize].fill(k);
            }
            let levels = analysis.levels.borrow().clone();
            let mut fonts: Vec<Font> = Vec::new();
            let mut font_of = vec![usize::MAX; n];
            for run in runs {
                let resolved = self.resolve_chain(run.style);
                let chain: Vec<(usize, Option<Vec<(u32, u32)>>)> = resolved
                    .entries
                    .iter()
                    .map(|(f, r)| {
                        let id = fonts.iter().position(|g| g.same(f)).unwrap_or_else(|| {
                            fonts.push(f.clone());
                            fonts.len() - 1
                        });
                        (id, r.clone())
                    })
                    .collect();
                let base_id = chain[resolved.primary].0;
                styled.push((run.range.clone(), resolved.entries[resolved.primary].0.clone(), run.style.clone()));
                self.assign_fonts(&source, text, run.range.clone(), &chain, base_id, &mut fonts, &mut font_of);
                let mut i = run.range.start;
                while i < run.range.end {
                    if unshaped(text[i]) {
                        i += 1;
                        continue;
                    }
                    let mut j = i + 1;
                    while j < run.range.end
                        && !unshaped(text[j])
                        && font_of[j] == font_of[i]
                        && script_of[j] == script_of[i]
                        && levels[j] == levels[i]
                    {
                        j += 1;
                    }
                    // An inserted ellipsis keeps Common (DFLT), as Blink shapes it apart from the
                    // line; a "…" of the content is shaped as the text around it (or Latin).
                    let script = if run.style.ellipsis {
                        self.common_script()
                    } else {
                        scripts.get(script_of[i]).map_or_else(DWRITE_SCRIPT_ANALYSIS::default, |s| s.2)
                    };
                    let item = self.shape_item(text, i..j, &fonts[font_of[i]], run.style, script, levels[i]);
                    let len = item.clusters.len();
                    for k in 0..len {
                        if k > 0 && item.clusters[k] == item.clusters[k - 1] {
                            continue;
                        }
                        let next = (k + 1..len).find(|&m| item.clusters[m] != item.clusters[k]).map_or(j, |m| i + m);
                        let g = item.glyph_range(i + k..next);
                        advances[i + k] = item.advances[g].iter().map(|&a| a as f64).sum();
                    }
                    items.push(item);
                    i = j;
                }
            }
        }
        Shaped { advances, paragraph: Paragraph(Box::new(DwParagraph { text: text.to_vec(), rtl, items, runs: styled })) }
    }

    fn line_width(&self, paragraph: &Paragraph, start: usize, end: usize) -> Option<LineWidth> {
        if self.mode != LineWidthMode::TextLayout {
            return None;
        }
        self.text_layout_width(paragraph, start, end)
    }

    fn line_breaks(&self, text: &[u16]) -> Vec<usize> {
        if text.is_empty() {
            return Vec::new();
        }
        let analysis = ComObject::new(Analysis::new(text, false));
        let source: IDWriteTextAnalysisSource = analysis.to_interface();
        let sink: IDWriteTextAnalysisSink = analysis.to_interface();
        unsafe { self.analyzer.AnalyzeLineBreakpoints(&source, 0, text.len() as u32, &sink).expect("AnalyzeLineBreakpoints") };
        let bp = analysis.breakpoints.borrow();
        let before = |i: usize| (bp[i]._bitfield & 3) as i32;
        let after = |i: usize| ((bp[i]._bitfield >> 2) & 3) as i32;
        let must = DWRITE_BREAK_CONDITION_MUST_BREAK.0;
        let may_not = DWRITE_BREAK_CONDITION_MAY_NOT_BREAK.0;
        let can = DWRITE_BREAK_CONDITION_CAN_BREAK.0;
        (1..text.len())
            .filter(|&i| {
                if (0xDC00..0xE000).contains(&text[i]) {
                    return false;
                }
                let (a, b) = (after(i - 1), before(i));
                a == must
                    || b == must
                    || (a != may_not && b != may_not && (a == can || b == can))
                    || (conditional_japanese_starter(text[i]) && ideographic(text[i - 1]))
            })
            .collect()
    }

    fn draw(&self, paragraph: &Paragraph, lines: &[LineBox], origin: (f64, f64), target: PaintTarget) {
        if let Some(p) = paragraph.downcast_ref::<DwParagraph>() {
            crate::draw::draw(&self.factory, p, lines, origin, target);
        }
    }

    fn outline(&self, paragraph: &Paragraph) -> Option<Vec<bake_text::OutlineVerb>> {
        crate::outline::outline(paragraph.downcast_ref::<DwParagraph>()?)
    }

    fn glyph_mask(&self, paragraph: &Paragraph, origin: (f64, f64), scale: f64, color: [f64; 4]) -> Option<Vec<bake_text::GlyphMask>> {
        crate::outline::masks(&self.factory, paragraph.downcast_ref::<DwParagraph>()?, origin, scale, color)
    }
}

#[cfg(test)]
mod numeric_feature_tests {
    use super::*;
    use bake_text::FontVariantNumeric;

    #[test]
    fn normal_produces_empty_feature_list_for_fast_path() {
        assert!(numeric_dwrite_features(0).is_empty());
    }

    #[test]
    fn non_zero_preserves_defaults_and_adds_numeric_tags() {
        let bits = FontVariantNumeric::TABULAR_NUMS.bits() | FontVariantNumeric::SLASHED_ZERO.bits();
        let feats = numeric_dwrite_features(bits);
        let tags: Vec<DWRITE_FONT_FEATURE_TAG> = feats.iter().map(|f| f.nameTag).collect();
        assert_eq!(
            tags,
            vec![
                DWRITE_FONT_FEATURE_TAG_KERNING,
                DWRITE_FONT_FEATURE_TAG_STANDARD_LIGATURES,
                DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_LIGATURES,
                DWRITE_FONT_FEATURE_TAG_CONTEXTUAL_ALTERNATES,
                DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
                DWRITE_FONT_FEATURE_TAG_SLASHED_ZERO,
            ]
        );
        assert!(feats.iter().all(|f| f.parameter == 1));
    }
}
