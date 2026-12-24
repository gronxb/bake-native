//! Font matching for the Kotlin host, which opens the font files itself.

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces};
use jni::JNIEnv;
use jni::objects::{JClass, JIntArray};
use jni::sys::{jboolean, jint};

/// `faces` holds three ints per face: lowest weight, highest weight, 1 for italic. The index of
/// the face that draws `weight` and `italic` (CSS Fonts 4; the last declared of equal ones), or -1.
fn first_match(faces: &[jint], weight: jint, italic: bool) -> jint {
    let faces: Vec<FaceDescriptors> = faces
        .chunks_exact(3)
        .map(|f| FaceDescriptors {
            stretch: (100.0, 100.0),
            slant: if f[2] != 0 { FaceSlant::Italic } else { FaceSlant::Upright },
            weight: (f[0] as f32, f[1] as f32),
        })
        .collect();
    match_faces(&faces, weight as f32, italic, 100.0).first().map_or(-1, |&i| i as jint)
}

#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeFontMatch_nativeMatch<'local>(
    env: JNIEnv<'local>,
    _cls: JClass<'local>,
    faces: JIntArray<'local>,
    weight: jint,
    italic: jboolean,
) -> jint {
    let Ok(len) = env.get_array_length(&faces) else {
        return -1;
    };
    let mut buf = vec![0; len as usize];
    if env.get_int_array_region(&faces, 0, &mut buf).is_err() {
        return -1;
    }
    first_match(&buf, weight, italic != 0)
}

#[cfg(test)]
mod tests {
    use super::first_match;

    #[test]
    fn kotlin_gets_the_index_of_the_core_rule() {
        let faces = [400, 400, 0, 700, 700, 0, 400, 400, 1];
        assert_eq!(first_match(&faces, 500, false), 0);
        assert_eq!(first_match(&faces, 501, false), 1);
        assert_eq!(first_match(&faces, 700, true), 2);
        assert_eq!(first_match(&[], 400, false), -1);
    }
}
