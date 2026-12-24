//! Text decoration for the Kotlin host, which breaks lines and finds their baselines itself.

use bake_core::text_extras::compute_line_through_rect;
use jni::JNIEnv;
use jni::objects::JClass;
use jni::sys::{jfloat, jlong};

/// Top and thickness as one `long`, so that a draw makes no object.
fn line_through(baseline: f32, font_size: f32, ascent: f32) -> jlong {
    let (top, thickness) = compute_line_through_rect(baseline, font_size, ascent);
    ((u64::from(top.to_bits()) << 32) | u64::from(thickness.to_bits())) as jlong
}

#[unsafe(no_mangle)]
pub extern "system" fn Java_com_bakenative_BakeLineThrough_nativeRect<'local>(
    _env: JNIEnv<'local>,
    _cls: JClass<'local>,
    baseline: jfloat,
    font_size: jfloat,
    ascent: jfloat,
) -> jlong {
    line_through(baseline, font_size, ascent)
}

#[cfg(test)]
mod tests {
    use super::line_through;

    #[test]
    fn kotlin_gets_the_top_in_the_high_half_and_the_thickness_in_the_low_half() {
        let packed = line_through(100.0, 40.0, 46.0) as u64;
        assert_eq!((f32::from_bits((packed >> 32) as u32), f32::from_bits(packed as u32)), (83.0, 4.0));
        // A negative top sets the sign bit of the whole number.
        let above = line_through(-5.0, 10.0, 12.0) as u64;
        assert_eq!((f32::from_bits((above >> 32) as u32), f32::from_bits(above as u32)), (-9.0, 1.0));
    }
}
