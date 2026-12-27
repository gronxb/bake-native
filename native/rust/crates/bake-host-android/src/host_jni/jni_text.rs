//! Text decoration for the Kotlin host, which breaks lines and finds their baselines itself.

use bake_core::text_extras::{DecorationLines, decoration_lines};
use jni::JNIEnv;
use jni::objects::JClass;
use jni::sys::{jfloat, jlong};

/// Both tops with 24 bits each and the thickness with 16, so that a draw makes no object.
fn pack(lines: DecorationLines) -> jlong {
    let top = |v: i32| i64::from(v.clamp(-0x80_0000, 0x7F_FFFF)) & 0xFF_FFFF;
    (top(lines.underline_top) << 40) | (top(lines.line_through_top) << 16) | i64::from(lines.thickness.clamp(1, 0xFFFF))
}

/// All lengths are device px, but `underline_offset` is CSS px and `NaN` for `auto`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeDecorationLines_nativeLines<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    baseline: jfloat,
    font_size: jfloat,
    ascent: jfloat,
    underline_offset: jfloat,
    scale: jfloat,
) -> jlong {
    pack(decoration_lines(baseline, font_size, ascent, Some(underline_offset).filter(|offset| offset.is_finite()), scale))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As `BakeDecorationLines` in Kotlin reads them.
    fn read(packed: i64) -> (i64, i64, i64) {
        (packed >> 40, (packed << 24) >> 40, packed & 0xFFFF)
    }

    #[test]
    fn kotlin_reads_both_tops_and_the_thickness() {
        for (underline_top, line_through_top, thickness) in [(104, 83, 4), (-3, -9, 1), (5, -1, 0xFFFF), (-1, 5, 12)] {
            let packed = pack(DecorationLines { underline_top, line_through_top, thickness });
            assert_eq!(read(packed), (underline_top.into(), line_through_top.into(), thickness.into()));
        }
    }

    #[test]
    fn a_place_beyond_24_bits_stays_on_its_side() {
        let packed = pack(DecorationLines { underline_top: i32::MAX, line_through_top: i32::MIN, thickness: i32::MAX });
        assert_eq!(read(packed), (0x7F_FFFF, -0x80_0000, 0xFFFF));
    }
}
