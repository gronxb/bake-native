//! CSS Fonts 4 §5.2 step 4: which faces of one family draw a style. The only copy of the rule:
//! [`crate::FontFaceSet::match_family`] uses it for `@font-face`, and a host that opens font
//! files itself (the app's default font) reports what each file is and draws the one it is told.

/// `font-style` as the matching sees it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FaceSlant {
    Italic,
    Oblique,
    Upright,
}

/// What one face of a family is. Ranges are inclusive; a static face has equal ends.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FaceDescriptors {
    /// Percent.
    pub stretch: (f32, f32),
    pub slant: FaceSlant,
    pub weight: (f32, f32),
}

/// The `font-stretch` of a font file with the OS/2 `usWidthClass` `class` (CSS Fonts 4 §2.4, OpenType
/// OS/2). A value outside 1 to 9 says nothing, so the file counts as normal.
pub fn stretch_of_width_class(class: u16) -> (f32, f32) {
    let percent = match class {
        1 => 50.0,
        2 => 62.5,
        3 => 75.0,
        4 => 87.5,
        6 => 112.5,
        7 => 125.0,
        8 => 150.0,
        9 => 200.0,
        _ => 100.0,
    };
    (percent, percent)
}

/// The faces of the best match, as indices into `faces` (in declaration order), last declared
/// first. Empty only when `faces` is.
pub fn match_faces(faces: &[FaceDescriptors], weight: f32, italic: bool, stretch: f32) -> Vec<usize> {
    let mut set: Vec<usize> = (0..faces.len()).rev().collect();
    // 1. font-stretch.
    let ranges: Vec<_> = set.iter().map(|&i| faces[i].stretch).collect();
    let s = pick(&ranges, stretch, |v| if v <= 100.0 { Order::BelowFirst } else { Order::AboveFirst });
    set.retain(|&i| contains(faces[i].stretch, s));
    // 2. font-style: italic → italic, oblique, normal; normal → normal, oblique, italic.
    let mut order = [FaceSlant::Upright, FaceSlant::Oblique, FaceSlant::Italic];
    if italic {
        order.reverse();
    }
    if let Some(slant) = order.into_iter().find(|&s| set.iter().any(|&i| faces[i].slant == s)) {
        set.retain(|&i| faces[i].slant == slant);
    }
    // 3. font-weight.
    let ranges: Vec<_> = set.iter().map(|&i| faces[i].weight).collect();
    let w = pick(&ranges, weight, |v| {
        if (400.0..=500.0).contains(&v) {
            Order::UpTo500
        } else if v < 400.0 {
            Order::BelowFirst
        } else {
            Order::AboveFirst
        }
    });
    set.retain(|&i| contains(faces[i].weight, w));
    set
}

#[derive(Clone, Copy)]
enum Order {
    /// Values below first (descending), then above (ascending).
    BelowFirst,
    /// Values above first (ascending), then below (descending).
    AboveFirst,
    /// font-weight 400..=500: above up to 500 (ascending), then below (descending), then above
    /// 500 (ascending).
    UpTo500,
}

fn contains((a, b): (f32, f32), v: f32) -> bool {
    a <= v && v <= b
}

/// The value the matching settles on: `v` when a range contains it, else the nearest range
/// endpoint in the CSS search order.
fn pick(ranges: &[(f32, f32)], v: f32, order: impl Fn(f32) -> Order) -> f32 {
    if ranges.iter().any(|r| contains(*r, v)) {
        return v;
    }
    let below = ranges.iter().filter(|r| r.1 < v).map(|r| r.1).fold(None, |m: Option<f32>, x| Some(m.map_or(x, |m| m.max(x))));
    let above = |limit: f32| ranges.iter().filter(|r| r.0 > v && r.0 <= limit).map(|r| r.0).fold(None, |m: Option<f32>, x| Some(m.map_or(x, |m| m.min(x))));
    let found = match order(v) {
        Order::BelowFirst => below.or(above(f32::INFINITY)),
        Order::AboveFirst => above(f32::INFINITY).or(below),
        Order::UpTo500 => above(500.0).or(below).or(above(f32::INFINITY)),
    };
    found.unwrap_or(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(serde::Deserialize)]
    struct Record {
        asked: Vec<f32>,
        families: Vec<Family>,
    }

    #[derive(serde::Deserialize)]
    struct Family {
        faces: Vec<f32>,
        drawn: Vec<f32>,
    }

    fn face(weight: f32, slant: FaceSlant) -> FaceDescriptors {
        FaceDescriptors { stretch: (100.0, 100.0), slant, weight: (weight, weight) }
    }

    // tests/e2e/parity5/fonts.test.ts holds the record to what Chromium draws with real files.
    #[test]
    fn font_weights_match_chromium() {
        let record: Record = serde_json::from_str(include_str!("../corpus/font-weights.json")).unwrap();
        assert_eq!(record.families.len(), 2);
        for family in &record.families {
            let faces: Vec<_> = family.faces.iter().map(|&w| face(w, FaceSlant::Upright)).collect();
            let drawn: Vec<f32> = record.asked.iter().map(|&w| family.faces[match_faces(&faces, w, false, 100.0)[0]]).collect();
            assert_eq!(drawn, family.drawn, "faces {:?}, asked {:?}", family.faces, record.asked);
        }
    }

    #[test]
    fn the_style_narrows_before_the_weight() {
        let faces = [face(400.0, FaceSlant::Upright), face(700.0, FaceSlant::Upright), face(400.0, FaceSlant::Italic)];
        assert_eq!(match_faces(&faces, 700.0, true, 100.0), [2]);
        assert_eq!(match_faces(&faces, 700.0, false, 100.0), [1]);
        assert_eq!(match_faces(&faces[..2], 700.0, true, 100.0), [1]);
    }

    #[test]
    fn equal_faces_come_last_declared_first_and_no_face_gives_none() {
        let faces = [face(400.0, FaceSlant::Upright); 2];
        assert_eq!(match_faces(&faces, 900.0, false, 100.0), [1, 0]);
        assert_eq!(match_faces(&[], 400.0, false, 100.0), [0usize; 0]);
    }
}
