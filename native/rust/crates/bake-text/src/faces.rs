//! `@font-face` matching, shared by every host: which bundled face draws a run, as CSS
//! Fonts 4 §5 says (and Chromium does), so every platform picks the same face for the same
//! style and the snapshot frame measures with the same faces as the hydrated screen.
//!
//! - [`FontFaceSet`]: the app's faces (`@font-face` rules with their resolved files), from the
//!   bundle manifest's `fonts` list ([`FontFaceSet::from_manifest`]).
//! - [`FontFaceSet::match_family`]: font matching for one family name (§5.2 step 4): narrow by
//!   `font-stretch`, then `font-style`, then `font-weight`; the faces left share their
//!   descriptors and form one segmented face, ordered last declared first (§4.5: with
//!   overlapping `unicode-range`s the rule defined last is checked first).
//! - [`FontFaceSet::chain`]: the per-character fallback list of a `font-family` list: for each
//!   family, its matched faces (each with its `unicode-range`) when the app declares it, else the
//!   platform family of that name. A character takes the first entry whose `unicode-range`
//!   includes it and whose font has a glyph for it; then platform fallback.
//! - [`FontFaceSet::first_available`]: the face whose metrics the block uses (CSS "first
//!   available font": the first entry whose `unicode-range` includes U+0020).
//! - [`used_weight`] / [`synthetic_bold`] / [`synthetic_oblique`]: what a host applies to the
//!   face: the `wght` axis value of a variable face (the requested weight clamped to the face's
//!   `font-weight` range) and the synthesis Chromium applies.
//!
//! Hosts load each face's first loadable source: `local()` by full or PostScript name from the
//! device, `url()` from the bundle (`fonts/<name>-<hash>.<ext>`), registered app-scoped before
//! the first frame (Windows: a DirectWrite custom collection; Apple: `BakeBundleFonts.swift`;
//! Android: `BakeFontRegistry.kt`).

use std::path::{Path, PathBuf};

pub use bake_css::{ALL_CODE_POINTS, FontDisplay, FontFaceRule, FontFaceStyle, FontFormat, FontSource};

/// Chromium's synthetic bold threshold (`BoldThreshold()`).
pub const BOLD_THRESHOLD: f32 = 600.0;

/// One app face: its rule, with `url()` sources resolved against the bundle directory.
#[derive(Clone, Debug, PartialEq)]
pub struct FontFace {
    pub rule: FontFaceRule,
    /// The sources in priority order (`url()` paths absolute).
    pub sources: Vec<FaceSource>,
    /// Declaration order in the app's stylesheet.
    pub order: usize,
}

#[derive(Clone, Debug, PartialEq)]
pub enum FaceSource {
    File { path: PathBuf, format: FontFormat },
    Local(String),
}

impl FontFace {
    /// A face for `rule`, its relative `url()`s resolved against `dir` (the bundle directory).
    pub fn new(rule: FontFaceRule, dir: &Path, order: usize) -> FontFace {
        let sources = rule
            .sources
            .iter()
            .map(|s| match s {
                FontSource::Url { url, format } => FaceSource::File { path: dir.join(url.trim_start_matches("./")), format: *format },
                FontSource::Local(name) => FaceSource::Local(name.clone()),
            })
            .collect();
        FontFace { rule, sources, order }
    }

    pub fn covers(&self, c: u32) -> bool {
        self.rule.covers(c)
    }

    fn italic_class(&self) -> u8 {
        match self.rule.style {
            FontFaceStyle::Italic => 0,
            FontFaceStyle::Oblique(..) => 1,
            FontFaceStyle::Normal => 2,
        }
    }
}

/// The `wght` axis value for a variable face: the requested weight clamped into the face's
/// `font-weight` range (CSS Fonts 4 §5.2; Chromium sets the axis to it).
pub fn used_weight(face: &FontFace, weight: f32) -> f32 {
    weight.clamp(face.rule.weight.0, face.rule.weight.1)
}

/// Chromium's synthetic bold for a web font: asked for >= 600 and the face's range ends below.
pub fn synthetic_bold(face: &FontFace, weight: f32) -> bool {
    weight >= BOLD_THRESHOLD && face.rule.weight.1 < BOLD_THRESHOLD
}

/// Synthetic oblique: italic asked for and the face is upright.
pub fn synthetic_oblique(face: &FontFace, italic: bool) -> bool {
    italic && face.rule.style == FontFaceStyle::Normal
}

/// One entry of a `font-family` list's per-character fallback chain.
#[derive(Clone, Debug, PartialEq)]
pub enum ChainEntry<'a> {
    /// An app face (its `unicode-range` limits which characters it may draw).
    Face(&'a FontFace),
    /// A family name the app does not declare: the platform's family of that name (generic
    /// families included), if installed.
    Platform(String),
}

/// The app's `@font-face` faces.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FontFaceSet {
    faces: Vec<FontFace>,
}

/// The CSS family name without quotes or surrounding whitespace.
pub fn family_name(raw: &str) -> &str {
    raw.trim_matches(|c: char| c == '"' || c == '\'' || c.is_whitespace())
}

impl FontFaceSet {
    pub fn new(mut faces: Vec<FontFace>) -> FontFaceSet {
        faces.sort_by_key(|f| f.order);
        FontFaceSet { faces }
    }

    /// The faces of a stylesheet (`StyleSheet::font_faces`), `url()`s against `dir`.
    pub fn from_rules(rules: &[FontFaceRule], dir: &Path) -> FontFaceSet {
        FontFaceSet::new(rules.iter().enumerate().map(|(i, r)| FontFace::new(r.clone(), dir, i)).collect())
    }

    /// The faces a bundle's `manifest.json` lists (`fonts`: one `{ "css": "<@font-face body>" }`
    /// per rule, `url()`s relative to the bundle directory), as `bake build` writes them.
    /// Entries that do not parse are skipped (the build rejects them).
    pub fn from_manifest_css(bodies: &[String], dir: &Path) -> FontFaceSet {
        let rules: Vec<FontFaceRule> = bodies.iter().filter_map(|b| bake_css::parse_font_face(b).ok()).collect();
        FontFaceSet::from_rules(&rules, dir)
    }

    pub fn is_empty(&self) -> bool {
        self.faces.is_empty()
    }

    pub fn faces(&self) -> &[FontFace] {
        &self.faces
    }

    /// Whether the app declares `family` (ASCII case-insensitive, like CSS).
    pub fn has_family(&self, family: &str) -> bool {
        let family = family_name(family);
        self.faces.iter().any(|f| f.rule.family.eq_ignore_ascii_case(family))
    }

    /// CSS Fonts 4 §5.2 step 4 for one family: the faces of the best match for `weight`,
    /// `italic` and `stretch` (percent), last declared first. Empty when the app does not
    /// declare the family.
    pub fn match_family(&self, family: &str, weight: f32, italic: bool, stretch: f32) -> Vec<&FontFace> {
        let family = family_name(family);
        let mut set: Vec<&FontFace> = self.faces.iter().filter(|f| f.rule.family.eq_ignore_ascii_case(family)).collect();
        if set.is_empty() {
            return set;
        }
        // 1. font-stretch.
        let s = pick(&set.iter().map(|f| f.rule.stretch).collect::<Vec<_>>(), stretch, |v| if v <= 100.0 { Order::BelowFirst } else { Order::AboveFirst });
        set.retain(|f| contains(f.rule.stretch, s));
        // 2. font-style: italic → italic, oblique, normal; normal → normal, oblique, italic.
        let order: [u8; 3] = if italic { [0, 1, 2] } else { [2, 1, 0] };
        if let Some(class) = order.iter().find(|c| set.iter().any(|f| f.italic_class() == **c)) {
            set.retain(|f| f.italic_class() == *class);
        }
        // 3. font-weight.
        let w = pick(&set.iter().map(|f| f.rule.weight).collect::<Vec<_>>(), weight, |v| {
            if (400.0..=500.0).contains(&v) {
                Order::UpTo500
            } else if v < 400.0 {
                Order::BelowFirst
            } else {
                Order::AboveFirst
            }
        });
        set.retain(|f| contains(f.rule.weight, w));
        set.sort_by_key(|f| std::cmp::Reverse(f.order));
        set
    }

    /// The per-character fallback chain of a `font-family` list (see the module docs).
    pub fn chain(&self, families: &[String], weight: f32, italic: bool, stretch: f32) -> Vec<ChainEntry<'_>> {
        let mut out = Vec::new();
        for raw in families {
            let name = family_name(raw);
            if self.has_family(name) {
                out.extend(self.match_family(name, weight, italic, stretch).into_iter().map(ChainEntry::Face));
            } else {
                out.push(ChainEntry::Platform(name.to_string()));
            }
        }
        out
    }

    /// The first entry of `chain` that may draw U+0020 (CSS "first available font"); `None` when
    /// only platform families are left (the host's own rule applies).
    pub fn first_available<'a>(chain: &[ChainEntry<'a>]) -> Option<usize> {
        chain.iter().position(|e| match e {
            ChainEntry::Face(f) => f.covers(0x20),
            ChainEntry::Platform(_) => true,
        })
    }
}

/// One entry of a resolved `font-family` list (see [`FontFaceSet::resolve`]): what a host
/// backend that resolves fonts itself (CoreText, Android) loads for it.
#[derive(Clone, Debug, PartialEq)]
pub enum Resolved {
    /// An app face: `face` indexes [`FontFaceSet::faces`]; `weight` is the `wght` axis value of a
    /// variable face ([`used_weight`]); the synthesis is Chromium's, paint only.
    Face { face: usize, weight: f32, synthetic_bold: bool, synthetic_oblique: bool },
    /// A family the app does not declare: `families[family]` of the request, resolved by the
    /// host as before (platform family, generic family).
    Platform { family: usize },
}

impl FontFaceSet {
    /// The per-character chain of `families` for a host backend (see [`FontFaceSet::chain`]),
    /// with face indices and what to apply to each face; `None` when the list names no family
    /// the app declares (the host resolves it as before). `synthesis`: CSS `font-synthesis`
    /// (weight, style) allows synthetic bold / oblique.
    pub fn resolve(&self, families: &[String], weight: f32, italic: bool, synthesis: (bool, bool)) -> Option<Vec<Resolved>> {
        if !families.iter().any(|f| self.has_family(f)) {
            return None;
        }
        let mut out = Vec::new();
        for (i, raw) in families.iter().enumerate() {
            let name = family_name(raw);
            if !self.has_family(name) {
                out.push(Resolved::Platform { family: i });
                continue;
            }
            for face in self.match_family(name, weight, italic, 100.0) {
                let index = self.faces.iter().position(|f| std::ptr::eq(f, face)).expect("face of this set");
                out.push(Resolved::Face {
                    face: index,
                    weight: used_weight(face, weight),
                    synthetic_bold: synthesis.0 && synthetic_bold(face, weight),
                    synthetic_oblique: synthesis.1 && synthetic_oblique(face, italic),
                });
            }
        }
        Some(out)
    }

    /// The `@font-face` face a native text field (Android `EditText`, Windows `EDIT`) draws a
    /// family list with: a field takes one font, so this is the list's first available font (the
    /// first chain entry that may draw U+0020) when that is an app face with a bundle file.
    /// `None` when the list names no app family, or a platform family comes first (the host
    /// resolves those as before).
    pub fn field_face(&self, families: &[String], weight: f32, italic: bool, synthesis: (bool, bool)) -> Option<FieldFace> {
        for r in self.resolve(families, weight, italic, synthesis)? {
            match r {
                Resolved::Platform { .. } => return None,
                Resolved::Face { face, weight, synthetic_bold, synthetic_oblique } => {
                    let f = &self.faces[face];
                    if !f.covers(0x20) {
                        continue;
                    }
                    let Some((path, format)) = f.sources.iter().find_map(|s| match s {
                        FaceSource::File { path, format } if path.is_file() => Some((path.clone(), *format)),
                        _ => None,
                    }) else {
                        continue;
                    };
                    let (family, style) = (f.rule.family.clone(), f.rule.style.clone());
                    return Some(FieldFace { path, format, family, style, weight, synthetic_bold, synthetic_oblique });
                }
            }
        }
        None
    }
}

/// See [`FontFaceSet::field_face`]: the face's bundle file, the `wght` it is drawn at (the
/// requested weight clamped to the face's range) and Chromium's synthesis (paint only).
#[derive(Clone, Debug, PartialEq)]
pub struct FieldFace {
    pub path: PathBuf,
    pub format: FontFormat,
    pub family: String,
    /// The face's `font-style` descriptor.
    pub style: FontFaceStyle,
    pub weight: f32,
    pub synthetic_bold: bool,
    pub synthetic_oblique: bool,
}

// ---------------------------------------------------------------- the app's faces (process)

/// The faces of every bundle a root opened in this process, for host backends that resolve
/// fonts through one process-wide text system (Apple's CoreText callbacks, Android's JNI
/// backend). Roots register their bundle's faces before the first layout
/// (`bake_runtime::CoreDocument::new`); a bundle's faces stay registered for the process (a second
/// root over another bundle adds its own: the union, so a live root never loses its faces).
struct Registry {
    bundles: Vec<(PathBuf, Vec<String>)>,
    set: std::sync::Arc<FontFaceSet>,
}

static REGISTRY: std::sync::Mutex<Option<Registry>> = std::sync::Mutex::new(None);
static GENERATION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Registers the `@font-face` rule bodies of the bundle in `dir` (manifest `fonts[].css`,
/// `url()`s relative to `dir`). Returns whether the process's faces changed; when they did, the
/// text cache is cleared (cached shapes named the old faces).
pub fn register_bundle(dir: &Path, bodies: &[String]) -> bool {
    let mut registry = REGISTRY.lock().unwrap_or_else(|e| e.into_inner());
    let r = registry.get_or_insert_with(|| Registry { bundles: Vec::new(), set: Default::default() });
    match r.bundles.iter_mut().find(|(d, _)| d == dir) {
        Some((_, existing)) if existing.as_slice() == bodies => return false,
        Some((_, existing)) => *existing = bodies.to_vec(),
        None if bodies.is_empty() => return false,
        None => r.bundles.push((dir.to_path_buf(), bodies.to_vec())),
    }
    let mut faces = Vec::new();
    for (dir, bodies) in &r.bundles {
        for rule in bodies.iter().filter_map(|b| bake_css::parse_font_face(b).ok()) {
            let order = faces.len();
            faces.push(FontFace::new(rule, dir, order));
        }
    }
    r.set = std::sync::Arc::new(FontFaceSet::new(faces));
    GENERATION.fetch_add(1, std::sync::atomic::Ordering::Release);
    drop(registry);
    if crate::TextSystem::installed().is_some() {
        crate::TextSystem::cache().clear();
    }
    true
}

/// The process's app faces (empty before any bundle with `@font-face` opened).
pub fn app_faces() -> std::sync::Arc<FontFaceSet> {
    REGISTRY.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|r| r.set.clone()).unwrap_or_default()
}

/// Changes whenever [`app_faces`] does (0: none registered yet). Host caches key on it.
pub fn app_generation() -> u64 {
    GENERATION.load(std::sync::atomic::Ordering::Acquire)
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

    fn set(css: &[&str]) -> FontFaceSet {
        FontFaceSet::from_manifest_css(&css.iter().map(|s| s.to_string()).collect::<Vec<_>>(), Path::new("/b"))
    }

    fn weights(faces: &[&FontFace]) -> Vec<(f32, f32)> {
        faces.iter().map(|f| f.rule.weight).collect()
    }

    #[test]
    fn field_face_is_the_first_available_app_face_with_a_file() {
        let dir = std::env::temp_dir().join(format!("bake-field-face-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for f in ["r.ttf", "m.ttf", "latin.ttf"] {
            std::fs::write(dir.join(f), b"x").unwrap();
        }
        let body = |s: &str| s.to_string();
        let s = FontFaceSet::from_manifest_css(
            &[
                body("font-family: Geist; src: url(./r.ttf); font-weight: 400"),
                body("font-family: Geist; src: url(./m.ttf); font-weight: 500"),
                body("font-family: Missing; src: url(./none.ttf)"),
                body("font-family: Ranged; src: url(./latin.ttf); unicode-range: U+0041-005A"),
            ],
            &dir,
        );
        let fams = |l: &[&str]| l.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        let f = s.field_face(&fams(&["Geist", "sans-serif"]), 500.0, false, (true, true)).unwrap();
        assert_eq!((f.path.file_name().unwrap().to_str().unwrap(), f.family.as_str(), f.weight), ("m.ttf", "Geist", 500.0));
        assert!(!f.synthetic_bold && !f.synthetic_oblique);
        // Asked for 700 italic: the 500 face, bold and oblique synthesized (unless font-synthesis: none).
        let f = s.field_face(&fams(&["'Geist'"]), 700.0, true, (true, true)).unwrap();
        assert!(f.synthetic_bold && f.synthetic_oblique && f.weight == 500.0);
        assert!(!s.field_face(&fams(&["Geist"]), 700.0, true, (false, false)).unwrap().synthetic_bold);
        // No app family, a platform family first, a face without a file, a face without U+0020.
        assert_eq!(s.field_face(&fams(&["Arial"]), 400.0, false, (true, true)), None);
        assert_eq!(s.field_face(&fams(&["Arial", "Geist"]), 400.0, false, (true, true)), None);
        assert_eq!(s.field_face(&fams(&["Missing", "Ranged"]), 400.0, false, (true, true)), None);
        assert_eq!(s.field_face(&fams(&["Ranged", "Geist"]), 400.0, false, (true, true)).unwrap().family, "Geist");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn weight_matching_follows_css_fonts_4() {
        let s = set(&[
            "font-family: F; src: url(a.ttf); font-weight: 300",
            "font-family: F; src: url(b.ttf); font-weight: 400",
            "font-family: F; src: url(c.ttf); font-weight: 600",
            "font-family: F; src: url(d.ttf); font-weight: 900",
        ]);
        let m = |w| weights(&s.match_family("f", w, false, 100.0))[0].0;
        assert_eq!(m(400.0), 400.0);
        // 400..=500 absent: up to 500 first, then below, then above.
        let s2 = set(&["font-family: F; src: url(a.ttf); font-weight: 300", "font-family: F; src: url(c.ttf); font-weight: 600"]);
        assert_eq!(weights(&s2.match_family("F", 450.0, false, 100.0)), [(300.0, 300.0)]);
        assert_eq!(m(450.0), 400.0);
        assert_eq!(m(500.0), 400.0);
        // > 500: above first.
        assert_eq!(m(700.0), 900.0);
        assert_eq!(m(1000.0), 900.0);
        // < 400: below first.
        assert_eq!(m(350.0), 300.0);
        assert_eq!(m(100.0), 300.0);
        // A variable range contains the request.
        let v = set(&["font-family: V; src: url(v.woff2); font-weight: 100 900", "font-family: V; src: url(b.ttf); font-weight: 700"]);
        assert_eq!(weights(&v.match_family("V", 700.0, false, 100.0)), [(700.0, 700.0), (100.0, 900.0)]);
        assert_eq!(weights(&v.match_family("V", 350.0, false, 100.0)), [(100.0, 900.0)]);
        assert_eq!(used_weight(v.match_family("V", 350.0, false, 100.0)[0], 350.0), 350.0);
        assert_eq!(used_weight(v.match_family("V", 950.0, false, 100.0)[0], 950.0), 900.0);
    }

    #[test]
    fn style_then_stretch() {
        let s = set(&[
            "font-family: F; src: url(n.ttf)",
            "font-family: F; src: url(i.ttf); font-style: italic",
            "font-family: F; src: url(o.ttf); font-style: oblique 10deg",
            "font-family: F; src: url(c.ttf); font-stretch: 75%",
        ]);
        let file = |f: &FontFace| match &f.sources[0] {
            FaceSource::File { path, .. } => path.file_name().unwrap().to_string_lossy().into_owned(),
            FaceSource::Local(n) => n.clone(),
        };
        assert_eq!(s.match_family("F", 400.0, true, 100.0).iter().map(|f| file(f)).collect::<Vec<_>>(), ["i.ttf"]);
        assert_eq!(s.match_family("F", 400.0, false, 100.0).iter().map(|f| file(f)).collect::<Vec<_>>(), ["n.ttf"]);
        assert_eq!(s.match_family("F", 400.0, false, 80.0).iter().map(|f| file(f)).collect::<Vec<_>>(), ["c.ttf"]);
        // Only oblique and normal: italic takes the oblique face.
        let o = set(&["font-family: G; src: url(n.ttf)", "font-family: G; src: url(o.ttf); font-style: oblique"]);
        assert_eq!(o.match_family("G", 400.0, true, 100.0).iter().map(|f| file(f)).collect::<Vec<_>>(), ["o.ttf"]);
        assert!(synthetic_oblique(o.match_family("G", 400.0, false, 100.0)[0], true));
        assert!(synthetic_bold(o.match_family("G", 700.0, false, 100.0)[0], 700.0));
    }

    #[test]
    fn unicode_range_segments_and_chain() {
        let s = set(&[
            "font-family: M; src: url(latin.ttf); unicode-range: U+0-7F",
            "font-family: M; src: url(digits.ttf); unicode-range: U+30-39",
            "font-family: Only Digits; src: url(d.ttf); unicode-range: U+30-39",
        ]);
        let chain = s.chain(&["\"M\"".into(), "Segoe UI".into(), "sans-serif".into()], 400.0, false, 100.0);
        assert_eq!(chain.len(), 4);
        // Last declared first: the digits face wins for digits.
        let ChainEntry::Face(first) = &chain[0] else { panic!() };
        assert!(first.covers(0x35) && !first.covers(0x41));
        assert_eq!(chain[2], ChainEntry::Platform("Segoe UI".into()));
        assert_eq!(FontFaceSet::first_available(&chain), Some(1));
        let digits = s.chain(&["Only Digits".into(), "Arial".into()], 400.0, false, 100.0);
        assert_eq!(FontFaceSet::first_available(&digits), Some(1));
        assert!(s.has_family("'only digits'"));
    }

    #[test]
    fn resolve_for_host_backends() {
        let s = set(&[
            "font-family: M; src: url(latin.ttf); unicode-range: U+0-7F",
            "font-family: M; src: url(digits.ttf); unicode-range: U+30-39",
            "font-family: V; src: url(v.woff2); font-weight: 100 500",
        ]);
        assert_eq!(s.resolve(&["Arial".into(), "serif".into()], 400.0, false, (true, true)), None);
        let r = s.resolve(&["Nope".into(), "\"M\"".into(), "serif".into()], 400.0, false, (true, true)).unwrap();
        assert_eq!(r[0], Resolved::Platform { family: 0 });
        assert!(matches!(r[1], Resolved::Face { face: 1, .. }));
        assert!(matches!(r[2], Resolved::Face { face: 0, .. }));
        assert_eq!(r[3], Resolved::Platform { family: 2 });
        let v = s.resolve(&["V".into()], 700.0, true, (true, true)).unwrap();
        assert_eq!(v, [Resolved::Face { face: 2, weight: 500.0, synthetic_bold: true, synthetic_oblique: true }]);
        let none = s.resolve(&["V".into()], 700.0, true, (false, false)).unwrap();
        assert_eq!(none, [Resolved::Face { face: 2, weight: 500.0, synthetic_bold: false, synthetic_oblique: false }]);
    }

    #[test]
    fn registry_unions_bundles() {
        let a = vec!["font-family: RegA; src: url(a.ttf)".to_string()];
        let b = vec!["font-family: RegB; src: url(b.ttf)".to_string()];
        let g0 = app_generation();
        assert!(register_bundle(Path::new("/reg/a"), &a));
        assert!(!register_bundle(Path::new("/reg/a"), &a));
        assert!(register_bundle(Path::new("/reg/b"), &b));
        assert!(!register_bundle(Path::new("/reg/c"), &[]));
        let set = app_faces();
        assert!(set.has_family("RegA") && set.has_family("RegB"));
        assert!(app_generation() >= g0 + 2);
        let FaceSource::File { path, .. } = &set.faces()[set.faces().iter().position(|f| f.rule.family == "RegB").unwrap()].sources[0] else { panic!() };
        assert_eq!(path, Path::new("/reg/b/b.ttf"));
    }
}
