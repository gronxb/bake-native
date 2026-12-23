//! Font matching for hosts that open font files themselves (`bake_native_match_font_faces`).

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces};

/// One face of a family, as the host read it from the file or the `@font-face` rule.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeNativeFontFace {
    pub weight_min: u16,
    pub weight_max: u16,
    pub italic: u8,
}

/// Writes the indices of the faces that draw `weight` and `italic` (CSS Fonts 4), last declared
/// first, and returns how many there are. `out` has room for `count` indices.
///
/// # Safety
/// `faces` and `out` point to `count` elements each, or `count` is 0.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bake_native_match_font_faces(
    faces: *const BakeNativeFontFace,
    count: usize,
    weight: u16,
    italic: u8,
    out: *mut usize,
) -> usize {
    if faces.is_null() || out.is_null() || count == 0 {
        return 0;
    }
    let faces: Vec<FaceDescriptors> = unsafe { std::slice::from_raw_parts(faces, count) }
        .iter()
        .map(|f| FaceDescriptors {
            stretch: (100.0, 100.0),
            slant: if f.italic != 0 { FaceSlant::Italic } else { FaceSlant::Upright },
            weight: (f32::from(f.weight_min), f32::from(f.weight_max)),
        })
        .collect();
    let matched = match_faces(&faces, f32::from(weight), italic != 0, 100.0);
    let out = unsafe { std::slice::from_raw_parts_mut(out, count) };
    out[..matched.len()].copy_from_slice(&matched);
    matched.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn matched(faces: &[BakeNativeFontFace], weight: u16, italic: u8) -> Vec<usize> {
        let mut out = vec![usize::MAX; faces.len()];
        let n = unsafe { bake_native_match_font_faces(faces.as_ptr(), faces.len(), weight, italic, out.as_mut_ptr()) };
        out.truncate(n);
        out
    }

    #[test]
    fn a_host_gets_the_indices_of_the_core_rule() {
        let face = |weight, italic| BakeNativeFontFace { weight_min: weight, weight_max: weight, italic };
        let faces = [face(400, 0), face(700, 0), face(400, 0), face(400, 1)];
        assert_eq!(matched(&faces, 500, 0), [2, 0]);
        assert_eq!(matched(&faces, 501, 0), [1]);
        assert_eq!(matched(&faces, 501, 1), [3]);
        assert!(matched(&[], 400, 0).is_empty());
        let variable = BakeNativeFontFace { weight_min: 100, weight_max: 900, italic: 0 };
        assert_eq!(matched(&[variable, face(400, 0)], 650, 0), [0]);
    }
}
