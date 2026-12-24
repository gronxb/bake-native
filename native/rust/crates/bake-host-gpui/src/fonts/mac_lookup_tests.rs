//! Against the fonts every Mac has: Georgia, Times, Helvetica, Menlo and Apple Color Emoji.

use super::*;

struct Fonts {
    set: FontFaceSet,
    mac: MacFonts,
    default_font: Option<&'static str>,
}

impl Fonts {
    /// `Brand` is the parity font: Latin letters, no Greek and no Hangul.
    fn new() -> Self {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/e2e/parity5");
        let css = r#"font-family: "Brand"; src: url("fonts/BakeParitySans-Regular.ttf");"#;
        let set = FontFaceSet::from_manifest_css(&[css.into()], &dir);
        Self { set, mac: MacFonts::default(), default_font: None }
    }

    fn with<R>(&mut self, list: &str, weight: u16, italic: bool, f: impl FnOnce(&mut MacFonts, Wanted<'_>) -> R) -> R {
        let families: Vec<String> = list.split(", ").map(str::to_owned).collect();
        let wanted = Wanted { set: &self.set, families: &families, default_font: self.default_font, weight, italic };
        f(&mut self.mac, wanted)
    }

    fn styled(&mut self, list: &str, text: &str, weight: u16, italic: bool) -> f32 {
        self.with(list, weight, italic, |mac, wanted| mac.line_width(wanted, text, 40.0, false, 0).unwrap())
    }

    fn width(&mut self, list: &str, text: &str) -> f32 {
        self.styled(list, text, 400, false)
    }

    fn picture(&mut self, list: &str, text: &str) -> RasterizedLine {
        self.picture_in(list, text, BLACK)
    }

    fn picture_in(&mut self, list: &str, text: &str, argb: u32) -> RasterizedLine {
        let paint = LinePaint {
            size: 40.0,
            argb,
            smoothing: CssFontSmoothing::Antialiased,
            scale: 2.0,
            quarter_x: 0,
            letter_spacing: 0.0,
            rtl: false,
            numeric: 0,
        };
        self.with(list, 400, false, |mac, wanted| mac.raster_line(wanted, text, paint).unwrap())
    }

    fn differs(&mut self, list: &str, text: &str) -> bool {
        self.with(list, 400, false, |mac, wanted| mac.differs_from_default(wanted, Some(text), false))
    }
}

const WIDE: &str = "WWWWWWWWWW";
const NARROW: &str = "iiiiiiiiii";
const BLACK: u32 = 0xFF00_0000;
/// A yellow face with dark eyes.
const EMOJI: &str = "😀";
/// An installed font, a generic one and a bundled one. None has the emoji.
const LISTS: [&str; 3] = ["Georgia", "sans-serif", "Brand"];

fn is_yellow(&image::Rgba([b, g, r, a]): &image::Rgba<u8>) -> bool {
    a == 255 && r > 200 && g > 140 && b < 120
}

#[test]
fn each_name_is_tried_in_turn() {
    let mut f = Fonts::new();
    let georgia = f.width("Georgia", WIDE);
    assert_ne!(georgia, f.width("system-ui", WIDE));
    for list in ["georgia", "No Such Font, Georgia", "Georgia, serif", "ui-serif, Georgia"] {
        assert_eq!(f.width(list, WIDE), georgia, "{list}");
    }
    assert_eq!(f.width("No Such Font", WIDE), f.width("system-ui", WIDE));
    assert_ne!(f.width("system-ui, Georgia", WIDE), georgia);
}

#[test]
fn a_generic_name_has_the_font_chromium_gives_it() {
    let mut f = Fonts::new();
    for (generic, family) in [("serif", "Times"), ("sans-serif", "Helvetica"), ("monospace", "Menlo")] {
        assert_eq!(f.width(generic, WIDE), f.width(family, WIDE), "{generic}");
        assert_ne!(f.width(generic, WIDE), f.width("system-ui", WIDE), "{generic}");
    }
    assert_eq!(f.width("serif, Georgia", WIDE), f.width("Times", WIDE));
    assert_eq!(f.width("monospace", WIDE), f.width("monospace", NARROW));
}

#[test]
fn weight_and_italic_pick_a_face_of_the_family() {
    let mut f = Fonts::new();
    for family in ["Georgia", "serif"] {
        let regular = f.width(family, WIDE);
        assert_ne!(f.styled(family, WIDE, 700, false), regular, "{family} bold");
        assert_ne!(f.styled(family, "office", 400, true), f.width(family, "office"), "{family} italic");
        // Neither has a medium face: CSS takes the regular one.
        assert_eq!(f.styled(family, WIDE, 500, false), regular, "{family} medium");
    }
    assert_ne!(f.styled("system-ui", WIDE, 700, false), f.width("system-ui", WIDE));
}

#[test]
fn a_character_the_bundled_font_lacks_comes_from_the_next_name() {
    let mut f = Fonts::new();
    assert_ne!(f.width("Georgia", "Ω"), f.width("system-ui", "Ω"));
    assert_eq!(f.width("Brand, Georgia", "Ω"), f.width("Georgia", "Ω"));
    assert_eq!(f.width("Brand, Georgia", WIDE), f.width("Brand", WIDE));
    assert_eq!(f.picture("Brand, Georgia", "Ω").image, f.picture("Georgia", "Ω").image);
    assert!(f.differs("Brand, Georgia", "a"));
}

#[test]
fn hangul_after_georgia_comes_from_the_system() {
    let mut f = Fonts::new();
    let both = f.width("Georgia", "WW한글");
    assert!(both > f.width("Georgia", "WW") + 40.0, "two Hangul letters are about 80 px wide: {both}");
    let picture = f.picture("Georgia", "한글");
    assert!(picture.image.pixels().any(|p| p.0[3] > 200));
    assert!((picture.advance - f.width("Georgia", "한글")).abs() < 0.5);
}

#[test]
fn an_emoji_keeps_its_own_colours() {
    let mut f = Fonts::new();
    for list in LISTS {
        let picture = f.picture(list, EMOJI);
        let opaque = picture.image.pixels().filter(|p| p.0[3] == 255);
        let colours: std::collections::HashSet<_> = opaque.map(|p| p.0).collect();
        assert!(colours.len() > 1, "{list}: {} colours", colours.len());
        assert!(picture.image.pixels().any(is_yellow), "{list}");
    }
}

#[test]
fn letters_beside_an_emoji_are_in_the_text_colour() {
    let mut f = Fonts::new();
    for list in LISTS {
        let picture = f.picture_in(list, &format!("AV{EMOJI}"), 0xFF00_00FF);
        // The picture is 2 pixels a CSS px and starts at its offset. The emoji has room on its left.
        let letters_end = ((f.width(list, "AV") - picture.offset_x) * 2.0) as u32 - 2;
        let mut letters = 0;
        for (x, _, pixel) in picture.image.enumerate_pixels() {
            if x < letters_end && pixel.0[3] > 0 {
                assert_eq!(pixel.0[..3], [255, 0, 0], "{list} at {x}");
                letters += 1;
            }
        }
        assert!(letters > 100, "{list}: {letters} pixels of the letters");
        let yellow = picture.image.enumerate_pixels().filter(|(x, _, p)| *x >= letters_end && is_yellow(p));
        assert!(yellow.count() > 100, "{list}");
    }
}

#[test]
fn an_emoji_takes_the_opacity_of_the_text_colour() {
    let mut f = Fonts::new();
    for list in LISTS {
        let full = f.picture(list, EMOJI).image;
        let half = f.picture_in(list, EMOJI, 0x8000_0000).image;
        assert_eq!(full.dimensions(), half.dimensions(), "{list}");
        let mut solid = 0;
        for (full, half) in full.pixels().zip(half.pixels()).filter(|(full, _)| full.0[3] == 255) {
            assert_eq!(half.0[3], 128, "{list}");
            for channel in 0..3 {
                assert!(full.0[channel].abs_diff(half.0[channel]) <= 1, "{list}: {full:?} {half:?}");
            }
            solid += 1;
        }
        assert!(solid > 1000, "{list}: {solid} solid pixels");
        assert!(f.picture_in(list, EMOJI, 0).image.pixels().all(|p| p.0[3] == 0), "{list}");
    }
}

#[test]
fn text_is_painted_in_the_font_it_is_measured_in() {
    let mut f = Fonts::new();
    let system = f.picture("system-ui", "Rag");
    for list in ["Georgia", "monospace"] {
        let picture = f.picture(list, "Rag");
        assert_ne!(picture.image, system.image, "{list}");
        assert!((picture.advance - f.width(list, "Rag")).abs() < 0.5, "{list}");
    }
}

#[test]
fn text_in_the_default_font_stays_with_gpui() {
    let mut f = Fonts::new();
    for list in ["system-ui", "-apple-system, Georgia", "No Such Font"] {
        assert!(!f.differs(list, "Ω 한글"), "{list}");
    }
    assert!(f.differs("Georgia, system-ui", "a"));
    f.default_font = Some("Brand");
    assert!(!f.differs("Brand, Georgia", "a → b"));
    assert!(f.differs("Brand, Georgia", "Ω"));
    assert!(!f.differs("Brand, Georgia", "한글"));
}

#[test]
fn a_known_text_is_not_shaped_again() {
    let mut f = Fonts::new();
    f.width("Brand, Georgia", "Ωmega");
    let shaped = f.mac.ct.shape_count;
    let lists = f.mac.list_count;
    f.width("Brand, Georgia", "Ωmega");
    assert_eq!((f.mac.ct.shape_count, f.mac.list_count), (shaped, lists));
}

#[test]
fn another_default_font_drops_the_kept_answers() {
    let mut f = Fonts::new();
    let system = f.width("No Such Font", WIDE);
    f.default_font = Some("Georgia");
    assert_eq!(f.width("No Such Font", WIDE), f.width("Georgia", WIDE));
    f.default_font = None;
    assert_eq!(f.width("No Such Font", WIDE), system);
}
