//! CoreText bindings, descriptor ownership and glyph coverage.

#[path = "mac_ct_raster.rs"]
mod raster;

use std::collections::HashMap;
use std::ffi::c_void;
use std::path::PathBuf;

use bake_text::faces::used_weight;
use bake_text::{FaceSource, FontFace};
use core_graphics::geometry::{CGPoint, CGRect};

type CFTypeRef = *const c_void;
type CFAllocatorRef = *const c_void;
type CFDataRef = *const c_void;
type CFArrayRef = *const c_void;
type CFMutableArrayRef = *mut c_void;
type CFStringRef = *const c_void;
type CFDictionaryRef = *const c_void;
type CFNumberRef = *const c_void;
type CFMutableAttributedStringRef = *mut c_void;
type CFAttributedStringRef = *const c_void;
type CTFontDescriptorRef = *const c_void;
type CTFontRef = *const c_void;
type CTLineRef = *const c_void;
type CTRunRef = *const c_void;
type CTParagraphStyleRef = *const c_void;
type CGContextRef = *mut c_void;
type CGGlyph = u16;
type CFIndex = isize;

#[repr(C)]
struct CTParagraphStyleSetting {
    spec: u32,
    value_size: usize,
    value: *const c_void,
}
const K_CT_PARAGRAPH_STYLE_SPECIFIER_BASE_WRITING_DIRECTION: u32 = 13;
const K_CT_WRITING_DIRECTION_RIGHT_TO_LEFT: i8 = 1;

#[repr(C)]
#[derive(Copy, Clone)]
struct CFRange {
    location: CFIndex,
    length: CFIndex,
}

const K_CF_STRING_ENCODING_UTF8: u32 = 0x0800_0100;
const K_CF_NUMBER_SINT32_TYPE: CFIndex = 3;
const K_CF_NUMBER_FLOAT64_TYPE: CFIndex = 6;
const K_CT_FONT_ORIENTATION_HORIZONTAL: u32 = 1;
const WGHT_AXIS_TAG: i32 = 0x7767_6874; // 'wght'

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFTypeArrayCallBacks: c_void;
    static kCFTypeDictionaryKeyCallBacks: c_void;
    static kCFTypeDictionaryValueCallBacks: c_void;
    fn CFRelease(cf: CFTypeRef);
    fn CFEqual(a: CFTypeRef, b: CFTypeRef) -> u8;
    fn CFRetain(cf: CFTypeRef) -> CFTypeRef;
    fn CFDataCreate(alloc: CFAllocatorRef, bytes: *const u8, length: CFIndex) -> CFDataRef;
    fn CFArrayCreateMutable(
        alloc: CFAllocatorRef,
        capacity: CFIndex,
        call_backs: *const c_void,
    ) -> CFMutableArrayRef;
    fn CFArrayAppendValue(arr: CFMutableArrayRef, value: *const c_void);
    fn CFArrayGetCount(arr: CFArrayRef) -> CFIndex;
    fn CFArrayGetValueAtIndex(arr: CFArrayRef, idx: CFIndex) -> CFTypeRef;
    fn CFStringCreateWithBytes(
        alloc: CFAllocatorRef,
        bytes: *const u8,
        num_bytes: CFIndex,
        encoding: u32,
        is_external: u8,
    ) -> CFStringRef;
    fn CFStringGetCString(
        s: CFStringRef,
        buffer: *mut std::ffi::c_char,
        size: CFIndex,
        encoding: u32,
    ) -> u8;
    fn CFNumberCreate(
        alloc: CFAllocatorRef,
        the_type: CFIndex,
        value_ptr: *const c_void,
    ) -> CFNumberRef;
    fn CFDictionaryCreate(
        alloc: CFAllocatorRef,
        keys: *const CFTypeRef,
        values: *const CFTypeRef,
        num_values: CFIndex,
        key_callbacks: *const c_void,
        value_callbacks: *const c_void,
    ) -> CFDictionaryRef;
    fn CFDictionaryGetValue(dict: CFDictionaryRef, key: CFTypeRef) -> CFTypeRef;
    fn CFAttributedStringCreateMutable(
        alloc: CFAllocatorRef,
        max_length: CFIndex,
    ) -> CFMutableAttributedStringRef;
    fn CFAttributedStringReplaceString(
        astr: CFMutableAttributedStringRef,
        range: CFRange,
        s: CFStringRef,
    );
    fn CFAttributedStringSetAttribute(
        astr: CFMutableAttributedStringRef,
        range: CFRange,
        attr_name: CFStringRef,
        value: CFTypeRef,
    );
}

#[link(name = "CoreText", kind = "framework")]
unsafe extern "C" {
    static kCTFontAttributeName: CFStringRef;
    static kCTFontVariationAttribute: CFStringRef;
    static kCTFontFeatureSettingsAttribute: CFStringRef;
    static kCTFontOpenTypeFeatureTag: CFStringRef;
    static kCTFontOpenTypeFeatureValue: CFStringRef;
    static kCTFontFeatureTypeIdentifierKey: CFStringRef;
    static kCTFontFeatureSelectorIdentifierKey: CFStringRef;
    static kCTKernAttributeName: CFStringRef;
    static kCTParagraphStyleAttributeName: CFStringRef;
    fn CTParagraphStyleCreate(
        settings: *const CTParagraphStyleSetting,
        setting_count: usize,
    ) -> CTParagraphStyleRef;
    fn CTFontGetGlyphsForCharacters(
        font: CTFontRef,
        characters: *const u16,
        glyphs: *mut CGGlyph,
        count: CFIndex,
    ) -> bool;
    fn CTFontManagerCreateFontDescriptorsFromData(data: CFDataRef) -> CFArrayRef;
    fn CTFontDescriptorCreateCopyWithAttributes(
        original: CTFontDescriptorRef,
        attributes: CFDictionaryRef,
    ) -> CTFontDescriptorRef;
    fn CTFontCreateWithFontDescriptor(
        descriptor: CTFontDescriptorRef,
        size: f64,
        matrix: *const c_void,
    ) -> CTFontRef;
    fn CTFontCopyFamilyName(font: CTFontRef) -> CFStringRef;
    fn CTFontGetAscent(font: CTFontRef) -> f64;
    fn CTFontGetDescent(font: CTFontRef) -> f64;
    fn CTFontGetBoundingRectsForGlyphs(
        font: CTFontRef,
        orientation: u32,
        glyphs: *const CGGlyph,
        bounding_rects: *mut CGRect,
        count: CFIndex,
    ) -> CGRect;
    fn CTFontDrawGlyphs(
        font: CTFontRef,
        glyphs: *const CGGlyph,
        positions: *const CGPoint,
        count: usize,
        context: CGContextRef,
    );
    fn CTLineCreateWithAttributedString(astr: CFAttributedStringRef) -> CTLineRef;
    fn CTLineGetTypographicBounds(
        line: CTLineRef,
        ascent: *mut f64,
        descent: *mut f64,
        leading: *mut f64,
    ) -> f64;
    fn CTLineGetGlyphRuns(line: CTLineRef) -> CFArrayRef;
    fn CTRunGetGlyphCount(run: CTRunRef) -> CFIndex;
    fn CTRunGetGlyphs(run: CTRunRef, range: CFRange, buffer: *mut CGGlyph);
    fn CTRunGetPositions(run: CTRunRef, range: CFRange, buffer: *mut CGPoint);
    fn CTRunGetStringIndices(run: CTRunRef, range: CFRange, buffer: *mut CFIndex);
    fn CTRunGetAttributes(run: CTRunRef) -> CFDictionaryRef;
}

// Font identities are stable for the lifetime of this registry. Point size (including
// raster scale), requested variations and numeric features are resolved by font_for.
#[derive(Hash, PartialEq, Eq)]
struct LineKey {
    runs: Vec<(String, CTFontRef)>,
    spacing: u32,
    rtl: bool,
}

struct OwnedLine(CTLineRef);

impl Drop for OwnedLine {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

#[derive(Default)]
pub(super) struct CtFaceCache {
    lines: HashMap<LineKey, OwnedLine>,
    #[cfg(test)]
    shape_count: usize,
    descriptors: HashMap<PathBuf, Option<CTFontDescriptorRef>>,
    fonts: HashMap<(PathBuf, u32, u32, u8), Option<CTFontRef>>,
    glyph_coverage: HashMap<(PathBuf, u32), bool>,
}

impl Drop for CtFaceCache {
    fn drop(&mut self) {
        unsafe {
            for f in self.fonts.values().flatten() {
                if !f.is_null() {
                    CFRelease(*f);
                }
            }
            for d in self.descriptors.values().flatten() {
                if !d.is_null() {
                    CFRelease(*d);
                }
            }
        }
    }
}

/// AAT feature `(type_id, selector_id)` pairs corresponding to `font-variant-numeric` bits
/// (from Apple `SFNTLayoutTypes.h`), emitted alongside OpenType tags so both OpenType (`GSUB`)
/// and AAT (`morx`) faces respond in CoreText.
fn aat_numeric_selectors(bits: u8) -> Vec<(i32, i32)> {
    use bake_css::FontVariantNumeric;
    const K_NUMBER_SPACING_TYPE: i32 = 6;
    const K_MONOSPACED_NUMBERS_SELECTOR: i32 = 0;
    const K_PROPORTIONAL_NUMBERS_SELECTOR: i32 = 1;
    const K_TYPOGRAPHIC_EXTRAS_TYPE: i32 = 14;
    const K_SLASHED_ZERO_ON_SELECTOR: i32 = 4;
    const K_NUMBER_CASE_TYPE: i32 = 21;
    const K_LOWER_CASE_NUMBERS_SELECTOR: i32 = 0;
    const K_UPPER_CASE_NUMBERS_SELECTOR: i32 = 1;

    let fvn = FontVariantNumeric::from_bits(bits);
    let mut out = Vec::new();
    if fvn.contains(FontVariantNumeric::LINING_NUMS) {
        out.push((K_NUMBER_CASE_TYPE, K_UPPER_CASE_NUMBERS_SELECTOR));
    } else if fvn.contains(FontVariantNumeric::OLDSTYLE_NUMS) {
        out.push((K_NUMBER_CASE_TYPE, K_LOWER_CASE_NUMBERS_SELECTOR));
    }
    if fvn.contains(FontVariantNumeric::PROPORTIONAL_NUMS) {
        out.push((K_NUMBER_SPACING_TYPE, K_PROPORTIONAL_NUMBERS_SELECTOR));
    } else if fvn.contains(FontVariantNumeric::TABULAR_NUMS) {
        out.push((K_NUMBER_SPACING_TYPE, K_MONOSPACED_NUMBERS_SELECTOR));
    }
    if fvn.contains(FontVariantNumeric::SLASHED_ZERO) {
        out.push((K_TYPOGRAPHIC_EXTRAS_TYPE, K_SLASHED_ZERO_ON_SELECTOR));
    }
    out
}

unsafe fn build_numeric_feature_array(font_variant_numeric: u8) -> Option<CFMutableArrayRef> {
    if font_variant_numeric == 0 {
        return None;
    }
    let ot_tags = bake_css::FontVariantNumeric::from_bits(font_variant_numeric).open_type_tags();
    if ot_tags.is_empty() {
        return None;
    }
    unsafe {
        let arr = CFArrayCreateMutable(std::ptr::null(), 0, &kCFTypeArrayCallBacks);
        if arr.is_null() {
            return None;
        }
        for (tag, val) in ot_tags {
            let cf_tag = CFStringCreateWithBytes(
                std::ptr::null(),
                tag.as_ptr(),
                tag.len() as CFIndex,
                K_CF_STRING_ENCODING_UTF8,
                0,
            );
            let val_i32 = val as i32;
            let cf_val = CFNumberCreate(
                std::ptr::null(),
                K_CF_NUMBER_SINT32_TYPE,
                (&val_i32 as *const i32).cast(),
            );
            if !cf_tag.is_null() && !cf_val.is_null() {
                let keys = [
                    kCTFontOpenTypeFeatureTag as CFTypeRef,
                    kCTFontOpenTypeFeatureValue as CFTypeRef,
                ];
                let vals = [cf_tag as CFTypeRef, cf_val as CFTypeRef];
                let dict = CFDictionaryCreate(
                    std::ptr::null(),
                    keys.as_ptr(),
                    vals.as_ptr(),
                    2,
                    &kCFTypeDictionaryKeyCallBacks,
                    &kCFTypeDictionaryValueCallBacks,
                );
                if !dict.is_null() {
                    CFArrayAppendValue(arr, dict);
                    CFRelease(dict);
                }
            }
            if !cf_tag.is_null() {
                CFRelease(cf_tag);
            }
            if !cf_val.is_null() {
                CFRelease(cf_val);
            }
        }
        for (feat_type, feat_sel) in aat_numeric_selectors(font_variant_numeric) {
            let cf_type = CFNumberCreate(
                std::ptr::null(),
                K_CF_NUMBER_SINT32_TYPE,
                (&feat_type as *const i32).cast(),
            );
            let cf_sel = CFNumberCreate(
                std::ptr::null(),
                K_CF_NUMBER_SINT32_TYPE,
                (&feat_sel as *const i32).cast(),
            );
            if !cf_type.is_null() && !cf_sel.is_null() {
                let keys = [
                    kCTFontFeatureTypeIdentifierKey as CFTypeRef,
                    kCTFontFeatureSelectorIdentifierKey as CFTypeRef,
                ];
                let vals = [cf_type as CFTypeRef, cf_sel as CFTypeRef];
                let dict = CFDictionaryCreate(
                    std::ptr::null(),
                    keys.as_ptr(),
                    vals.as_ptr(),
                    2,
                    &kCFTypeDictionaryKeyCallBacks,
                    &kCFTypeDictionaryValueCallBacks,
                );
                if !dict.is_null() {
                    CFArrayAppendValue(arr, dict);
                    CFRelease(dict);
                }
            }
            if !cf_type.is_null() {
                CFRelease(cf_type);
            }
            if !cf_sel.is_null() {
                CFRelease(cf_sel);
            }
        }
        Some(arr)
    }
}

fn face_file_path(face: &FontFace) -> Option<&PathBuf> {
    face.sources.iter().find_map(|s| match s {
        FaceSource::File { path, .. } if path.exists() => Some(path),
        _ => None,
    })
}

impl CtFaceCache {
    fn descriptor_for(&mut self, path: &PathBuf) -> Option<CTFontDescriptorRef> {
        if let Some(cached) = self.descriptors.get(path) {
            return *cached;
        }
        let loaded = std::fs::read(path).ok().and_then(|bytes| unsafe {
            let data = CFDataCreate(std::ptr::null(), bytes.as_ptr(), bytes.len() as CFIndex);
            if data.is_null() {
                return None;
            }
            let arr = CTFontManagerCreateFontDescriptorsFromData(data);
            CFRelease(data);
            if arr.is_null() {
                return None;
            }
            let out = if CFArrayGetCount(arr) > 0 {
                let desc = CFArrayGetValueAtIndex(arr, 0);
                if desc.is_null() {
                    None
                } else {
                    Some(CFRetain(desc))
                }
            } else {
                None
            };
            CFRelease(arr);
            out
        });
        self.descriptors.insert(path.clone(), loaded);
        loaded
    }

    fn font_for(
        &mut self,
        face: &FontFace,
        point_size: f32,
        requested_weight: u16,
        font_variant_numeric: u8,
    ) -> Option<CTFontRef> {
        let path = face_file_path(face)?.clone();
        let is_variable = face.rule.weight.0 < face.rule.weight.1;
        let eff_weight = if is_variable {
            used_weight(face, f32::from(requested_weight))
        } else {
            0.0
        };
        let key = (
            path.clone(),
            point_size.to_bits(),
            eff_weight.to_bits(),
            font_variant_numeric,
        );
        if let Some(cached) = self.fonts.get(&key) {
            return *cached;
        }
        let base_desc = self.descriptor_for(&path)?;
        let ct_font = unsafe {
            let mut attr_keys: Vec<CFTypeRef> = Vec::with_capacity(2);
            let mut attr_vals: Vec<CFTypeRef> = Vec::with_capacity(2);
            let mut owned_vals: Vec<CFTypeRef> = Vec::with_capacity(2);
            if is_variable {
                let axis_tag = WGHT_AXIS_TAG;
                let axis_val = f64::from(eff_weight);
                let k_num = CFNumberCreate(
                    std::ptr::null(),
                    K_CF_NUMBER_SINT32_TYPE,
                    (&axis_tag as *const i32).cast(),
                );
                let v_num = CFNumberCreate(
                    std::ptr::null(),
                    K_CF_NUMBER_FLOAT64_TYPE,
                    (&axis_val as *const f64).cast(),
                );
                let var_keys = [k_num as CFTypeRef];
                let var_vals = [v_num as CFTypeRef];
                let var_dict = CFDictionaryCreate(
                    std::ptr::null(),
                    var_keys.as_ptr(),
                    var_vals.as_ptr(),
                    1,
                    &kCFTypeDictionaryKeyCallBacks,
                    &kCFTypeDictionaryValueCallBacks,
                );
                CFRelease(k_num);
                CFRelease(v_num);
                if !var_dict.is_null() {
                    attr_keys.push(kCTFontVariationAttribute as CFTypeRef);
                    attr_vals.push(var_dict as CFTypeRef);
                    owned_vals.push(var_dict as CFTypeRef);
                }
            }
            if let Some(feat_arr) = build_numeric_feature_array(font_variant_numeric) {
                attr_keys.push(kCTFontFeatureSettingsAttribute as CFTypeRef);
                attr_vals.push(feat_arr as CFTypeRef);
                owned_vals.push(feat_arr as CFTypeRef);
            }
            if attr_keys.is_empty() {
                let f =
                    CTFontCreateWithFontDescriptor(base_desc, f64::from(point_size), std::ptr::null());
                if f.is_null() { None } else { Some(f) }
            } else {
                let attrs = CFDictionaryCreate(
                    std::ptr::null(),
                    attr_keys.as_ptr(),
                    attr_vals.as_ptr(),
                    attr_keys.len() as CFIndex,
                    &kCFTypeDictionaryKeyCallBacks,
                    &kCFTypeDictionaryValueCallBacks,
                );
                for v in owned_vals {
                    CFRelease(v);
                }
                let varied_desc = if attrs.is_null() {
                    std::ptr::null()
                } else {
                    let d = CTFontDescriptorCreateCopyWithAttributes(base_desc, attrs);
                    CFRelease(attrs);
                    d
                };
                let f = if varied_desc.is_null() {
                    CTFontCreateWithFontDescriptor(
                        base_desc,
                        f64::from(point_size),
                        std::ptr::null(),
                    )
                } else {
                    let f = CTFontCreateWithFontDescriptor(
                        varied_desc,
                        f64::from(point_size),
                        std::ptr::null(),
                    );
                    CFRelease(varied_desc);
                    f
                };
                if f.is_null() { None } else { Some(f) }
            }
        };
        self.fonts.insert(key, ct_font);
        ct_font
    }

    pub(super) fn face_has_glyph(&mut self, face: &FontFace, ch: char, weight: u16) -> bool {
        let Some(path) = face_file_path(face).cloned() else {
            return false;
        };
        let key = (path, ch as u32);
        if let Some(&cached) = self.glyph_coverage.get(&key) {
            return cached;
        }
        let covered = self.font_for(face, 16.0, weight, 0).is_some_and(|ct_font| unsafe {
            let mut u16_buf = [0u16; 2];
            let slice = ch.encode_utf16(&mut u16_buf);
            let mut glyphs = [0u16; 2];
            CTFontGetGlyphsForCharacters(
                ct_font,
                slice.as_ptr(),
                glyphs.as_mut_ptr(),
                slice.len() as CFIndex,
            ) && glyphs[0] != 0
        });
        self.glyph_coverage.insert(key, covered);
        covered
    }

    pub(super) fn face_line_metrics(
        &mut self,
        face: &FontFace,
        font_size: f32,
        weight: u16,
        scale: f64,
    ) -> Option<(f32, f32, f32)> {
        let f = self.font_for(face, font_size, weight, 0)?;
        let (asc, desc) = unsafe { (CTFontGetAscent(f).abs(), CTFontGetDescent(f).abs()) };
        let a = bake_text::round_device(asc, scale) as f32;
        let d = bake_text::round_device(desc, scale) as f32;
        Some((a, d, (a + d).max(1.0)))
    }
}
