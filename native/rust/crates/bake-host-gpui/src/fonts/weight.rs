//! The weight a host asks GPUI for, so that it draws the face the core picked.

use std::cell::RefCell;
use std::collections::HashMap;

use bake_text::FontFaceSet;
use bake_text::faces::used_weight;
use gpui::FontWeight;

use crate::element::font_weight_for_gpui_family;

/// The answers so far: each family, weight and style is matched once.
#[derive(Default)]
pub(super) struct WeightCache(RefCell<HashMap<String, HashMap<(u16, bool), FontWeight>>>);

impl WeightCache {
    /// For a family the app declares, the weight of the face that CSS Fonts 4 picks; any other
    /// family is GPUI's to match.
    pub fn get(&self, faces: &FontFaceSet, family: &str, weight: u16, italic: bool) -> FontWeight {
        if let Some(known) = self.0.borrow().get(family).and_then(|styles| styles.get(&(weight, italic))) {
            return *known;
        }
        let answer = match faces.match_family(family, f32::from(weight), italic, 100.0).first() {
            Some(face) => gpui_weight_of_face(used_weight(face, f32::from(weight))),
            None => font_weight_for_gpui_family(weight, family),
        };
        self.0.borrow_mut().entry(family.to_owned()).or_default().insert((weight, italic), answer);
        answer
    }
}

/// The CSS weight of a face from its `kCTFontWeightTrait` (-1 to 1): the nearest of the nine
/// `NSFontWeight` values.
#[cfg(any(target_os = "macos", test))]
pub(super) fn css_weight_of_trait(weight: f64) -> f32 {
    const WEIGHTS: [(f64, f32); 9] = [
        (-0.8, 100.0),
        (-0.6, 200.0),
        (-0.4, 300.0),
        (0.0, 400.0),
        (0.23, 500.0),
        (0.3, 600.0),
        (0.4, 700.0),
        (0.56, 800.0),
        (0.62, 900.0),
    ];
    let distance = |entry: &(f64, f32)| (entry.0 - weight).abs();
    WEIGHTS.iter().min_by(|a, b| distance(a).total_cmp(&distance(b))).map_or(400.0, |entry| entry.1)
}

/// GPUI reads the weight of a CoreText face from its traits, where a medium face is 530, and for
/// 500 it would prefer a regular one.
fn gpui_weight_of_face(weight: f32) -> FontWeight {
    FontWeight(if cfg!(target_os = "macos") && weight == 500.0 { 530.0 } else { weight })
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use serde_json::Value;

    use super::*;

    fn numbers(v: &Value) -> Vec<u16> {
        v.as_array().unwrap().iter().map(|n| n.as_u64().unwrap() as u16).collect()
    }

    #[test]
    fn default_family_takes_the_face_the_css_rule_picks() {
        let record: Value = serde_json::from_str(include_str!("../../../bake-text/corpus/font-weights.json")).unwrap();
        let asked = numbers(&record["asked"]);
        for family in record["families"].as_array().unwrap() {
            let css: Vec<String> = numbers(&family["faces"])
                .iter()
                .map(|w| format!("font-family: F; src: url({w}.ttf); font-weight: {w}"))
                .collect();
            let faces = FontFaceSet::from_manifest_css(&css, Path::new("/b"));
            let cache = WeightCache::default();
            // Twice: matched, then from the cache.
            for _ in 0..2 {
                let drawn: Vec<FontWeight> = asked.iter().map(|&w| cache.get(&faces, "F", w, false)).collect();
                let expected: Vec<FontWeight> =
                    numbers(&family["drawn"]).iter().map(|&w| gpui_weight_of_face(f32::from(w))).collect();
                assert_eq!(drawn, expected, "faces {}", family["faces"]);
            }
        }
    }

    #[test]
    fn a_core_text_weight_is_the_nearest_css_weight() {
        for (weight, css) in [(-1.0, 100.0), (-0.4, 300.0), (0.0, 400.0), (0.23, 500.0), (0.4, 700.0), (1.0, 900.0)] {
            assert_eq!(css_weight_of_trait(weight), css, "{weight}");
        }
    }

    #[test]
    fn a_font_of_the_system_keeps_its_mapping() {
        let cache = WeightCache::default();
        for weight in [100, 400, 501, 549, 700, 900] {
            let drawn = cache.get(&FontFaceSet::default(), "Segoe UI", weight, false);
            assert_eq!(drawn, font_weight_for_gpui_family(weight, "Segoe UI"));
        }
    }
}
