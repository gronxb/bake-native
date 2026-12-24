//! The fonts macOS has installed, and its system font, as CoreText descriptors.
use super::*;
use crate::fonts::weight::css_weight_of_trait;
use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces};

type CFSetRef = *const c_void;

const K_CF_COMPARE_CASE_INSENSITIVE: usize = 1;
const K_CF_NUMBER_SINT64_TYPE: CFIndex = 4;
const K_CT_FONT_UI_FONT_SYSTEM: u32 = 2;
const K_CT_FONT_TRAIT_ITALIC: u32 = 1 << 0;
const K_CT_FONT_TRAIT_EXPANDED: u32 = 1 << 5;
const K_CT_FONT_TRAIT_CONDENSED: u32 = 1 << 6;

#[link(name = "CoreFoundation", kind = "framework")]
unsafe extern "C" {
    static kCFTypeSetCallBacks: c_void;
    fn CFSetCreate(
        alloc: CFAllocatorRef,
        values: *const CFTypeRef,
        num_values: CFIndex,
        call_backs: *const c_void,
    ) -> CFSetRef;
    fn CFStringCompare(a: CFStringRef, b: CFStringRef, options: usize) -> CFIndex;
    fn CFNumberGetValue(number: CFNumberRef, the_type: CFIndex, value: *mut c_void) -> u8;
}

#[link(name = "CoreText", kind = "framework")]
unsafe extern "C" {
    static kCTFontFamilyNameAttribute: CFStringRef;
    static kCTFontTraitsAttribute: CFStringRef;
    static kCTFontWeightTrait: CFStringRef;
    static kCTFontSymbolicTrait: CFStringRef;
    fn CTFontDescriptorCreateWithAttributes(attributes: CFDictionaryRef) -> CTFontDescriptorRef;
    fn CTFontDescriptorCreateMatchingFontDescriptors(
        descriptor: CTFontDescriptorRef,
        mandatory_attributes: CFSetRef,
    ) -> CFArrayRef;
    fn CTFontDescriptorCopyAttribute(descriptor: CTFontDescriptorRef, attribute: CFStringRef) -> CFTypeRef;
    fn CTFontManagerCopyAvailableFontFamilyNames() -> CFArrayRef;
    fn CTFontCreateWithName(name: CFStringRef, size: f64, matrix: *const c_void) -> CTFontRef;
    fn CTFontCreateUIFontForLanguage(ui_type: u32, size: f64, language: CFStringRef) -> CTFontRef;
    fn CTFontCreateCopyWithSymbolicTraits(
        font: CTFontRef,
        size: f64,
        matrix: *const c_void,
        value: u32,
        mask: u32,
    ) -> CTFontRef;
    fn CTFontCopyPostScriptName(font: CTFontRef) -> CFStringRef;
    fn CTFontCopyFontDescriptor(font: CTFontRef) -> CTFontDescriptorRef;
}

/// A CoreFoundation object this code owns (+1).
struct Owned(CFTypeRef);

impl Owned {
    fn new(cf: CFTypeRef) -> Option<Self> {
        (!cf.is_null()).then_some(Self(cf))
    }

    fn into_raw(self) -> CFTypeRef {
        let raw = self.0;
        std::mem::forget(self);
        raw
    }
}

impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0) }
    }
}

fn cf_string(s: &str) -> Option<Owned> {
    Owned::new(unsafe {
        CFStringCreateWithBytes(std::ptr::null(), s.as_ptr(), s.len() as CFIndex, K_CF_STRING_ENCODING_UTF8, 0)
    })
}

/// CSS compares family names without case.
fn same_name(a: CFStringRef, b: CFStringRef) -> bool {
    unsafe { CFStringCompare(a, b, K_CF_COMPARE_CASE_INSENSITIVE) == 0 }
}

/// The descriptors of the family `name`. With the name as a mandatory attribute CoreText answers
/// nothing for a family that is not installed, where it would else put another font in its place.
fn members(name: CFStringRef) -> Option<Owned> {
    unsafe {
        let keys = [kCTFontFamilyNameAttribute as CFTypeRef];
        let values = [name as CFTypeRef];
        let attributes = Owned::new(CFDictionaryCreate(
            std::ptr::null(),
            keys.as_ptr(),
            values.as_ptr(),
            1,
            &kCFTypeDictionaryKeyCallBacks,
            &kCFTypeDictionaryValueCallBacks,
        ))?;
        let wanted = Owned::new(CTFontDescriptorCreateWithAttributes(attributes.0))?;
        let mandatory = Owned::new(CFSetCreate(std::ptr::null(), keys.as_ptr(), 1, &kCFTypeSetCallBacks))?;
        let found = Owned::new(CTFontDescriptorCreateMatchingFontDescriptors(wanted.0, mandatory.0))?;
        (CFArrayGetCount(found.0) > 0).then_some(found)
    }
}

/// `name` as the system spells it, when it has a family of that name in another case.
fn installed_spelling(name: CFStringRef) -> Option<Owned> {
    unsafe {
        let names = Owned::new(CTFontManagerCopyAvailableFontFamilyNames())?;
        (0..CFArrayGetCount(names.0))
            .map(|i| CFArrayGetValueAtIndex(names.0, i))
            .find(|&known| !known.is_null() && same_name(known, name))
            .and_then(|known| Owned::new(CFRetain(known)))
    }
}

/// The weight, slant and width of a descriptor. `None` when it is of another family than `name`.
fn describe(descriptor: CTFontDescriptorRef, name: CFStringRef) -> Option<FaceDescriptors> {
    unsafe {
        let family = Owned::new(CTFontDescriptorCopyAttribute(descriptor, kCTFontFamilyNameAttribute))?;
        if !same_name(family.0, name) {
            return None;
        }
        let (mut weight, mut symbolic) = (0.0_f64, 0_i64);
        if let Some(traits) = Owned::new(CTFontDescriptorCopyAttribute(descriptor, kCTFontTraitsAttribute)) {
            let number = CFDictionaryGetValue(traits.0, kCTFontWeightTrait);
            if !number.is_null() {
                CFNumberGetValue(number, K_CF_NUMBER_FLOAT64_TYPE, (&raw mut weight).cast());
            }
            let number = CFDictionaryGetValue(traits.0, kCTFontSymbolicTrait);
            if !number.is_null() {
                CFNumberGetValue(number, K_CF_NUMBER_SINT64_TYPE, (&raw mut symbolic).cast());
            }
        }
        let has = |flag: u32| symbolic & i64::from(flag) != 0;
        let stretch = if has(K_CT_FONT_TRAIT_CONDENSED) {
            75.0
        } else if has(K_CT_FONT_TRAIT_EXPANDED) {
            125.0
        } else {
            100.0
        };
        let weight = css_weight_of_trait(weight);
        Some(FaceDescriptors {
            stretch: (stretch, stretch),
            slant: if has(K_CT_FONT_TRAIT_ITALIC) { FaceSlant::Italic } else { FaceSlant::Upright },
            weight: (weight, weight),
        })
    }
}

/// The font of that PostScript name, as Chromium and Safari accept it in a `font-family` list
/// (`font_matcher_mac.mm`, `MatchFontFamily`).
fn by_postscript_name(name: CFStringRef) -> Option<CTFontDescriptorRef> {
    unsafe {
        let font = Owned::new(CTFontCreateWithName(name, 16.0, std::ptr::null()))?;
        let found = Owned::new(CTFontCopyPostScriptName(font.0))?;
        if !same_name(found.0, name) {
            return None;
        }
        Owned::new(CTFontCopyFontDescriptor(font.0)).map(Owned::into_raw)
    }
}

/// The installed face that CSS Fonts 4 picks in `family`, by the same rule as for `@font-face`.
/// The caller owns the descriptor. `None`: the system has no such family.
pub(super) fn find(family: &str, weight: f32, italic: bool) -> Option<CTFontDescriptorRef> {
    let name = cf_string(family)?;
    let found = members(name.0).or_else(|| members(installed_spelling(name.0)?.0));
    let Some(found) = found else {
        return by_postscript_name(name.0);
    };
    let faces: Vec<(CTFontDescriptorRef, FaceDescriptors)> = (0..unsafe { CFArrayGetCount(found.0) })
        .map(|i| unsafe { CFArrayGetValueAtIndex(found.0, i) })
        .filter(|face| !face.is_null())
        .filter_map(|face| Some((face, describe(face, name.0)?)))
        .collect();
    let described: Vec<FaceDescriptors> = faces.iter().map(|(_, d)| *d).collect();
    // Among equal faces, the one the system lists first.
    let best = *match_faces(&described, weight, italic, 100.0).last()?;
    Some(unsafe { CFRetain(faces[best].0) })
}

/// The system font, whose weight is an axis. The caller owns the descriptor.
pub(super) fn system(italic: bool) -> Option<CTFontDescriptorRef> {
    unsafe {
        let mut font = Owned::new(CTFontCreateUIFontForLanguage(K_CT_FONT_UI_FONT_SYSTEM, 16.0, std::ptr::null()))?;
        if italic {
            let slanted = CTFontCreateCopyWithSymbolicTraits(
                font.0,
                0.0,
                std::ptr::null(),
                K_CT_FONT_TRAIT_ITALIC,
                K_CT_FONT_TRAIT_ITALIC,
            );
            if let Some(slanted) = Owned::new(slanted) {
                font = slanted;
            }
        }
        Owned::new(CTFontCopyFontDescriptor(font.0)).map(Owned::into_raw)
    }
}
