//! Font matching for the Kotlin host, which opens the font files itself.

use std::path::Path;

use bake_text::face_match::{FaceDescriptors, FaceSlant, match_faces};
use bake_text::faces::{ALL_CODE_POINTS, FontDisplay, FontFace, FontFaceRule, FontFaceSet, FontFaceStyle, Resolved};
use jni::JNIEnv;
use jni::objects::{JClass, JIntArray, JObjectArray, JString};
use jni::sys::{jboolean, jint, jintArray};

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

/// The order in which a character looks for its font ([`FontFaceSet::chain`]). `faces` holds three
/// ints per face, as in [`first_match`]. An entry is the index of a face, or `-1 - index` of a
/// family of `families` that no face belongs to. `unicode-range` is Kotlin's to check: it comes
/// into it for each character.
fn chain(face_families: Vec<String>, faces: &[jint], families: &[String], weight: jint, italic: bool) -> Vec<jint> {
    let faces = face_families
        .into_iter()
        .zip(faces.chunks_exact(3))
        .enumerate()
        .map(|(order, (family, f))| {
            let rule = FontFaceRule {
                family,
                sources: Vec::new(),
                weight: (f[0] as f32, f[1] as f32),
                style: if f[2] != 0 { FontFaceStyle::Italic } else { FontFaceStyle::Normal },
                stretch: (100.0, 100.0),
                unicode_range: vec![ALL_CODE_POINTS],
                display: FontDisplay::Auto,
            };
            FontFace::new(rule, Path::new(""), order)
        })
        .collect();
    match FontFaceSet::new(faces).resolve(families, weight as f32, italic, (false, false)) {
        Some(entries) => entries
            .into_iter()
            .map(|entry| match entry {
                Resolved::Face { face, .. } => face as jint,
                Resolved::Platform { family } => -1 - family as jint,
            })
            .collect(),
        None => (0..families.len() as jint).map(|family| -1 - family).collect(),
    }
}

fn strings(env: &mut JNIEnv, array: &JObjectArray) -> jni::errors::Result<Vec<String>> {
    let len = env.get_array_length(array)?;
    let mut out = Vec::with_capacity(len as usize);
    for i in 0..len {
        let item = env.get_object_array_element(array, i)?;
        out.push(env.get_string(<&JString>::from(&item))?.into());
        env.delete_local_ref(item)?;
    }
    Ok(out)
}

/// Null only with a Java exception pending.
#[unsafe(no_mangle)]
pub unsafe extern "system" fn Java_com_bakenative_BakeFontMatch_nativeChain<'local>(
    mut env: JNIEnv<'local>,
    _cls: JClass<'local>,
    face_families: JObjectArray<'local>,
    faces: JIntArray<'local>,
    families: JObjectArray<'local>,
    weight: jint,
    italic: jboolean,
) -> jintArray {
    let mut answer = || -> jni::errors::Result<jintArray> {
        let face_families = strings(&mut env, &face_families)?;
        let families = strings(&mut env, &families)?;
        let mut numbers = vec![0; env.get_array_length(&faces)? as usize];
        env.get_int_array_region(&faces, 0, &mut numbers)?;
        let entries = chain(face_families, &numbers, &families, weight, italic != 0);
        let out = env.new_int_array(entries.len() as i32)?;
        env.set_int_array_region(&out, 0, &entries)?;
        Ok(out.into_raw())
    };
    answer().unwrap_or(std::ptr::null_mut())
}

#[cfg(test)]
mod tests {
    use super::{chain, first_match};

    #[test]
    fn kotlin_gets_the_index_of_the_core_rule() {
        let faces = [400, 400, 0, 700, 700, 0, 400, 400, 1];
        assert_eq!(first_match(&faces, 500, false), 0);
        assert_eq!(first_match(&faces, 501, false), 1);
        assert_eq!(first_match(&faces, 700, true), 2);
        assert_eq!(first_match(&[], 400, false), -1);
    }

    fn order(faces: &[(&str, i32, bool)], families: &[&str], weight: i32, italic: bool) -> Vec<i32> {
        let names = faces.iter().map(|f| f.0.to_string()).collect();
        let numbers: Vec<i32> = faces.iter().flat_map(|f| [f.1, f.1, i32::from(f.2)]).collect();
        chain(names, &numbers, &families.iter().map(|f| f.to_string()).collect::<Vec<_>>(), weight, italic)
    }

    #[test]
    fn kotlin_gets_the_fonts_of_a_list_in_the_order_of_the_list() {
        let faces = [("Korean", 400, false), ("Latin", 400, false), ("Latin", 700, false), ("Latin", 400, true)];
        assert_eq!(order(&faces, &["latin", "Korean"], 400, false), [1, 0]);
        assert_eq!(order(&faces, &["Latin", "Korean"], 700, false), [2, 0]);
        assert_eq!(order(&faces, &["Latin", "serif", "Korean"], 400, true), [3, -2, 0]);
        assert_eq!(order(&faces, &["Unknown", "serif"], 400, false), [-1, -2]);
    }

    #[test]
    fn files_of_one_style_are_asked_from_the_last_declared() {
        let faces = [("Two", 400, false), ("Two", 400, false), ("Two", 700, false)];
        assert_eq!(order(&faces, &["Two"], 400, false), [1, 0]);
        assert_eq!(order(&[], &["Two"], 400, false), [-1]);
    }
}
