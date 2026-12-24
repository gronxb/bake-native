//! Font matching for hosts that open font files themselves (`bake_native_match_font_faces`).

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces, stretch_of_width_class};

/// One face of a family, as the host read it from the file or the `@font-face` rule.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct BakeNativeFontFace {
    pub weight_min: u16,
    pub weight_max: u16,
    /// 0 upright, 1 italic, 2 oblique.
    pub slant: u8,
    /// OS/2 `usWidthClass`, 1 to 9; 5 is normal, and so is 0.
    pub width_class: u8,
    /// The value of the `wdth` axis, 100 is normal. Goes before `width_class`; 0 without the axis.
    pub width_percent: f32,
}

impl BakeNativeFontFace {
    /// The instances of a variable font share one OS/2 table, so the axis goes first.
    fn stretch(&self) -> (f32, f32) {
        if self.width_percent > 0.0 {
            (self.width_percent, self.width_percent)
        } else {
            stretch_of_width_class(self.width_class.into())
        }
    }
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
            stretch: f.stretch(),
            slant: match f.slant {
                0 => FaceSlant::Upright,
                2 => FaceSlant::Oblique,
                _ => FaceSlant::Italic,
            },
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

    const REGULAR: BakeNativeFontFace =
        BakeNativeFontFace { weight_min: 400, weight_max: 400, slant: 0, width_class: 0, width_percent: 0.0 };

    fn matched(faces: &[BakeNativeFontFace], weight: u16, italic: u8) -> Vec<usize> {
        let mut out = vec![usize::MAX; faces.len()];
        let n = unsafe { bake_native_match_font_faces(faces.as_ptr(), faces.len(), weight, italic, out.as_mut_ptr()) };
        out.truncate(n);
        out
    }

    #[test]
    fn a_host_gets_the_indices_of_the_core_rule() {
        let face = |weight, slant| BakeNativeFontFace { weight_min: weight, weight_max: weight, slant, ..REGULAR };
        let faces = [face(400, 0), face(700, 0), face(400, 0), face(400, 1)];
        assert_eq!(matched(&faces, 500, 0), [2, 0]);
        assert_eq!(matched(&faces, 501, 0), [1]);
        assert_eq!(matched(&faces, 501, 1), [3]);
        assert!(matched(&[], 400, 0).is_empty());
        let variable = BakeNativeFontFace { weight_min: 100, weight_max: 900, width_class: 5, ..REGULAR };
        assert_eq!(matched(&[variable, face(400, 0)], 650, 0), [0]);
    }

    #[test]
    fn a_face_of_normal_width_goes_first_in_any_order() {
        let bold = |width_class| BakeNativeFontFace { weight_min: 700, weight_max: 700, width_class, ..REGULAR };
        for other in [1, 3, 4, 6, 7, 9] {
            assert_eq!(matched(&[bold(5), bold(other)], 700, 0), [0], "width class {other}");
            assert_eq!(matched(&[bold(other), bold(5)], 700, 0), [1], "width class {other}");
        }
        assert_eq!(matched(&[bold(3)], 700, 0), [0]);
    }

    #[test]
    fn an_oblique_face_goes_between_the_upright_and_the_italic_one() {
        let [upright, italic, oblique] = [0, 1, 2].map(|slant| BakeNativeFontFace { slant, ..REGULAR });
        assert_eq!(matched(&[italic, oblique], 400, 0), [1]);
        assert_eq!(matched(&[oblique, italic], 400, 1), [1]);
        assert_eq!(matched(&[oblique, upright], 400, 0), [1]);
        assert_eq!(matched(&[oblique, upright], 400, 1), [0]);
    }

    #[test]
    fn the_width_axis_goes_before_the_os2_class() {
        let instance = |width_class, width_percent| BakeNativeFontFace { width_class, width_percent, ..REGULAR };
        for other in [50.0, 75.0, 99.5, 100.5, 200.0] {
            assert_eq!(matched(&[instance(5, 100.0), instance(5, other)], 400, 0), [0], "{other} percent");
            assert_eq!(matched(&[instance(5, other), instance(5, 100.0)], 400, 0), [1], "{other} percent");
        }
        assert_eq!(matched(&[instance(3, 100.0), instance(5, 75.0)], 400, 0), [0]);
    }
}
