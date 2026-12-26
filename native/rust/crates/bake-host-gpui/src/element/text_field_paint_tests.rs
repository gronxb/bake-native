use super::*;
use crate::BakeDesktopHost;
use crate::scene::{FieldFace, PaintContent};
use bake_core::tags::Tag;

fn face(families: &[&str]) -> FieldFace {
    FieldFace {
        families: std::sync::Arc::new(families.iter().map(|f| f.to_string()).collect()),
        italic: false,
        synthesis_weight: true,
        synthesis_style: true,
        smoothing: bake_css::CssFontSmoothing::Auto,
        bg_argb: 0,
    }
}

fn font<'a>(face: &'a FieldFace, app_fonts: &'a Rc<RefCell<AppFontRegistry>>, own_engine: bool) -> FieldFont<'a> {
    let mut font = FieldFont {
        families: &face.families,
        italic: face.italic,
        default_font: Some("Default"),
        app_fonts,
        size: 20.0,
        weight: 400,
        letter_spacing: 0.0,
        variant_numeric: 0,
        scale: 1.0,
        gpui: None,
        pieces: None,
    };
    font.gpui = (!own_engine).then(|| font.default_gpui_font());
    font
}

#[test]
fn a_part_of_the_text_is_measured_by_the_engine_chosen_for_the_whole() {
    let face = face(&["Default", "Korean"]);
    let fonts = Rc::default();
    // Without a window, the other engine is the estimate, whatever the part would choose alone.
    let other = font(&face, &fonts, false);
    for part in ["abc", "한", "abc한"] {
        assert_eq!(other.measure(None, part), estimate_text_width(part, 20.0, 400), "{part}");
    }
}

/// On macOS the default font is drawn by GPUI, and a second `@font-face` by our engine, only when the text needs it.
#[cfg(target_os = "macos")]
#[test]
fn a_letter_of_the_second_font_moves_the_whole_text_to_our_engine() {
    let core = core_with_fonts();
    let css = |family: &str, file: &str| format!("font-family: {family}; src: url(fonts/{file}); font-weight: 100 900;");
    let bodies = [css("Default", "Geist-Variable.ttf"), css("Korean", "GeistMono-Variable.ttf")];
    let fonts = Rc::new(RefCell::new(AppFontRegistry::from_manifest_css(&bodies, &core)));
    let face = face(&["Default", "Korean"]);
    assert!(font(&face, &fonts, true).choose("abc", false, None).gpui.is_some());
    let chosen = font(&face, &fonts, true).choose("abc한", false, None);
    assert!(chosen.gpui.is_none());
    assert_ne!(chosen.measure(None, "abc"), estimate_text_width("abc", 20.0, 400));
}

/// On macOS our engine draws every letter in the `@font-face`, so it gets a field only when that font comes first.
#[cfg(target_os = "macos")]
#[test]
fn a_font_of_the_system_before_the_first_font_face_leaves_the_field_to_gpui() {
    let core = core_with_fonts();
    let css = |family: &str| format!("font-family: {family}; src: url(fonts/GeistMono-Variable.ttf); font-weight: 100 900;");
    let fonts = Rc::new(RefCell::new(AppFontRegistry::from_manifest_css(&[css("Default"), css("Web")], &core)));
    let gpui = |families: &[&str], default_font: Option<&str>, text: &str| {
        let face = face(families);
        let field = FieldFont { default_font, ..font(&face, &fonts, true) };
        field.choose(text, false, None).gpui.is_some()
    };
    for text in ["abc", "한글", "abc한"] {
        for system in ["system-ui", "-apple-system", "sans-serif", "serif", "monospace", "ui-monospace"] {
            assert!(gpui(&[system, "Web"], None, text), "{system}, {text}");
            assert!(gpui(&["No Such Font", system, "Web"], None, text), "{system}, {text}");
            assert!(!gpui(&["Web", system], None, text), "{system}, {text}");
        }
        assert!(!gpui(&["No Such Font", "Web"], None, text), "{text}");
        assert_eq!(gpui(&["Default", "Web"], Some("Default"), text), text.is_ascii(), "a declared default font, {text}");
    }
}

/// GPUI draws the default font as fast as before fields had fonts, and knows no other.
#[cfg(target_os = "windows")]
#[test]
fn gpui_draws_a_field_in_the_default_font_and_our_engine_one_in_a_font_of_its_own() {
    let _host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    assert!(bake_text::TextSystem::installed().is_some());
    let css = |family: &str| format!("font-family: {family}; src: url(fonts/Geist-Variable.ttf); font-weight: 100 900;");
    let core = core_with_fonts();
    let registry = |bodies: &[String]| Rc::new(RefCell::new(AppFontRegistry::from_manifest_css(bodies, &core)));
    let gpui = |families: &[&str], fonts: &Rc<RefCell<AppFontRegistry>>, text: &str| {
        let face = face(families);
        let chosen = font(&face, fonts, true).choose(text, false, None);
        assert_eq!(chosen.longest_piece().is_none(), chosen.gpui.is_some(), "only our engine needs pieces");
        chosen.gpui.is_some()
    };
    for fonts in [registry(&[]), registry(&[css("Own")])] {
        for text in ["abc", "한글"] {
            for default in [&[][..], &["system-ui"], &["-apple-system", "BlinkMacSystemFont", "Georgia"], &["Default"], &["ui-sans-serif", "Arial"]] {
                assert!(gpui(default, &fonts, text), "{default:?}, {text}");
            }
            for named in [&["Georgia"][..], &["Georgia", "system-ui"], &["No Such Font", "system-ui"], &["monospace"], &["Own", "Default"]] {
                assert!(!gpui(named, &fonts, text), "{named:?}, {text}");
            }
        }
    }
    // An `@font-face` behind the default font is for letters that the default has not.
    let behind = ["system-ui", "Own"];
    assert!(gpui(&behind, &registry(&[css("Own")]), "abc"));
    assert!(!gpui(&behind, &registry(&[css("Own")]), "한글"));
    assert!(gpui(&behind, &registry(&[]), "한글"), "before the font is registered");
}

/// The field keeps whether it names another font. Each step changes one thing that the engine depends on, and the engine
/// with it: a style, a font that is registered or taken away, the default font of the window.
#[cfg(target_os = "windows")]
#[test]
fn a_field_changes_its_engine_with_everything_it_depends_on() {
    let _alone = crate::text_measure::alone();
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    let style = |host: &mut BakeDesktopHost, family: &str| {
        // By name, so that a style can come back: `load_stylesheet` skips a text that is already loaded.
        unsafe { host.doc.set_stylesheet("style.css", &format!("input {{ font-family: {family}; font-size: 20px }}")) };
    };
    style(&mut host, "system-ui, RegistrationProbe");
    let js = format!("var i = __bn.create({}); __bn.attr(i, 'value', '한글'); __bn.insert(__bn.root(), i, null); __bn.commit();", Tag::TextInput as u32);
    host.boot_hermes_and_eval(js.as_bytes(), "engine.js").expect("eval the page");
    type Step<'a> = (&'a str, &'a dyn Fn(&mut BakeDesktopHost), bool);
    let steps: [Step<'_>; 8] = [
        ("the default font", &|_| (), false),
        ("a font is registered", &|host| register_probe(host), true),
        ("it is gone", &|host| host.set_bundle_dir(None), false),
        ("another style", &|host| style(host, "Georgia"), true),
        ("its font is the default", &|host| host.set_default_font_family(Some("Georgia".to_owned())), false),
        ("another default font", &|host| host.set_default_font_family(Some("Arial".to_owned())), true),
        ("no default font", &|host| host.set_default_font_family(None), true),
        ("the first style", &|host| style(host, "system-ui, RegistrationProbe"), false),
    ];
    for (what, change, own) in steps {
        change(&mut host);
        for frame in 0..2 {
            let (fonts, default_font) = (host.app_fonts(), host.default_font_family().map(str::to_owned));
            let scene = host.build_scene(400.0, 300.0, 1.0);
            let rec = scene.records.iter().find(|r| matches!(r.content, PaintContent::Control { .. })).expect("the field");
            let p = ControlPaintParams { default_font: default_font.as_deref(), ..params_of(rec, &fonts) };
            assert!(p.pieces.is_some(), "the field keeps the answer");
            assert_eq!(field_font(&p, p.value, 1.0).gpui.is_none(), own, "{what}, frame {frame}");
            // The same rule asked anew.
            let anew = ControlPaintParams { pieces: None, ..p };
            assert_eq!(field_font(&anew, anew.value, 1.0).gpui.is_none(), own, "{what}, asked anew");
        }
    }
}

/// A field with an `@font-face` behind the default font has our engine only while it holds a letter outside ASCII.
#[cfg(target_os = "windows")]
#[test]
fn the_kept_answer_is_right_for_each_text() {
    let _host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    let fonts = Rc::new(RefCell::new(probe_fonts()));
    let kept = KeptPieces::default();
    for (families, own) in [(&["Default", "RegistrationProbe"][..], [false, true, false]), (&["RegistrationProbe"], [true; 3]), (&["Default"], [false; 3])] {
        let face = face(families);
        for (text, own) in ["abc", "한글", "abc"].into_iter().zip(own) {
            assert_eq!(font(&face, &fonts, true).choose(text, false, Some(&kept)).gpui.is_none(), own, "{families:?}, {text}");
        }
    }
}

/// Registers the font `RegistrationProbe` in a host that has been drawn before.
fn register_probe(host: &mut BakeDesktopHost) {
    let core = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
    host.set_bundle_dir(Some(core.join("tests/fixtures/font-registration")));
    #[cfg(target_os = "macos")]
    {
        *host.app_fonts().borrow_mut() = probe_fonts();
    }
}

/// The folder that a `url(fonts/…)` of these tests starts from. The two fonts are named as files, because CI runs the
/// macOS jobs for each file that a test names (`tools/ci-macos-files.test.ts`), and for a folder that is every file in it.
fn core_with_fonts() -> std::path::PathBuf {
    let files = ["../../../../packages/core/fonts/Geist-Variable.ttf", "../../../../packages/core/fonts/GeistMono-Variable.ttf"];
    let [sans, mono] = files.map(|file| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(file));
    assert!(sans.is_file() && mono.is_file());
    sans.ancestors().nth(2).expect("the folder of the package").to_owned()
}

fn probe_fonts() -> AppFontRegistry {
    let core = core_with_fonts();
    let css = "font-family: RegistrationProbe; src: url(fonts/Geist-Variable.ttf); font-weight: 100 900;".to_owned();
    AppFontRegistry::from_manifest_css(&[css], &core)
}

/// The place of a line's letters in its height comes from these numbers, asked once in each frame. Only differences are
/// checked: the scale they are rounded at belongs to the process, and other tests set it.
/// The letters are large because Arial and the fallback, Times New Roman, round to the same numbers at 20 px.
#[test]
fn the_metrics_of_a_field_follow_its_size_its_font_and_a_font_registered_later() {
    let _alone = crate::text_measure::alone();
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    let fonts = host.app_fonts();
    let metrics = |family: &str, size: f32| {
        let face = face(&[family]);
        let field = FieldFont { size, ..font(&face, &fonts, true) };
        field.line_metrics()
    };
    let before = metrics("RegistrationProbe", 200.0);
    register_probe(&mut host);
    let after = metrics("RegistrationProbe", 200.0);
    assert!(after.is_some());
    assert_ne!(after, before, "a font registered later");
    assert_ne!(after, metrics("RegistrationProbe", 400.0), "another size");
    assert_ne!(after, metrics("No Such Font", 200.0), "another font");
    host.set_bundle_dir(None);
    assert_ne!(metrics("RegistrationProbe", 200.0), after, "without the font again");
}

/// The pictures of the letters of a `<Text>` and a field in one font, for the painter to put in their places.
mod pictures {
    use super::*;
    use crate::element::text_paint::RasterLine;

    fn page(family: &str) -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_stylesheet(&format!(".probe {{ font-family: {family}; font-size: 20px; text-shadow: 2px 3px 4px red }}"));
        let js = format!(
            "var t = __bn.create({}); __bn.className(t, 'probe'); __bn.text(t, 'font probe'); __bn.insert(__bn.root(), t, null);
             var i = __bn.create({}); __bn.className(i, 'probe'); __bn.attr(i, 'value', 'font probe'); __bn.insert(__bn.root(), i, null);
             __bn.commit(); globalThis.__bnDispatch = function () {{ return 0; }};",
            Tag::Text as u32,
            Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "pictures.js").expect("eval the page");
        host
    }

    /// Calls `f` with what our engine gets for the `<Text>`, and then for the field.
    fn drawn<R>(host: &mut BakeDesktopHost, f: impl Fn(&RasterLine<'_>) -> R) -> [R; 2] {
        let fonts = host.app_fonts();
        let scene = host.build_scene(400.0, 300.0, 1.0);
        let rec = |field: bool| {
            let mut all = scene.records.iter();
            all.find(|r| if field { matches!(r.content, PaintContent::Control { .. }) } else { matches!(r.content, PaintContent::Text { .. }) })
                .expect("both are drawn")
        };
        let control = params_of(rec(true), &fonts);
        let field = piece_params(&control, control.value, Bounds::default(), control.color_argb, None);
        let PaintContent::Text { text, font_family, font_size, font_weight, color_argb, .. } = &rec(false).content else {
            unreachable!()
        };
        let text = TextPaintParams {
            rec: rec(false),
            text,
            font_family,
            font_size: *font_size,
            font_weight: *font_weight,
            color_argb: *color_argb,
            own_engine: None,
            ..field
        };
        let field = piece_params(&control, control.value, Bounds::default(), control.color_argb, None);
        [&text, &field].map(|params| f(&RasterLine { params, text: params.text, has_ell: false, scale: 1.0, quarter_x: 0 }))
    }

    /// The same picture is the same object: nothing was drawn again.
    fn pictures(host: &mut BakeDesktopHost, cache: &RefCell<SvgImageCache>) -> [Option<std::sync::Arc<gpui::RenderImage>>; 2] {
        let fonts = host.app_fonts();
        drawn(host, |line| line.picture(0xFF11_1111, &fonts, cache).map(|picture| picture.0))
    }

    fn same(a: &Option<std::sync::Arc<gpui::RenderImage>>, b: &Option<std::sync::Arc<gpui::RenderImage>>) -> bool {
        matches!((a, b), (Some(a), Some(b)) if std::sync::Arc::ptr_eq(a, b))
    }

    #[test]
    fn a_font_registered_later_gives_a_text_a_new_picture() {
        a_font_registered_later_gives_a_new_picture(0);
    }

    #[test]
    fn a_font_registered_later_gives_a_field_a_new_picture() {
        a_font_registered_later_gives_a_new_picture(1);
    }

    fn a_font_registered_later_gives_a_new_picture(which: usize) {
        let _alone = crate::text_measure::alone();
        let (mut host, cache) = (page("RegistrationProbe"), RefCell::default());
        let bytes = |picture: &Option<std::sync::Arc<gpui::RenderImage>>| picture.as_ref().and_then(|p| p.as_bytes(0).map(<[u8]>::to_vec));
        let before = pictures(&mut host, &cache);
        register_probe(&mut host);
        let after = pictures(&mut host, &cache);
        assert!(after[which].is_some());
        assert_ne!(bytes(&after[which]), bytes(&before[which]), "the letters of the new font");
        assert!(same(&after[which], &pictures(&mut host, &cache)[which]), "nothing has changed since");
        host.set_bundle_dir(None);
        assert_ne!(bytes(&pictures(&mut host, &cache)[which]), bytes(&after[which]), "without the font again");
    }

    #[test]
    fn a_font_registered_later_gives_a_new_shadow() {
        let _alone = crate::text_measure::alone();
        let (mut host, cache) = (page("RegistrationProbe"), RefCell::default());
        let fonts = host.app_fonts();
        let shadows = |host: &mut BakeDesktopHost| {
            drawn(host, |line| {
                let shadow = line.params.rec.css_effects.text_shadow.first().expect("the style has one");
                line.shadow(shadow, &fonts, &cache).map(|shadow| shadow.image)
            })
        };
        let before = shadows(&mut host);
        register_probe(&mut host);
        let after = shadows(&mut host);
        let bytes = |picture: &Option<std::sync::Arc<gpui::RenderImage>>| picture.as_ref().and_then(|p| p.as_bytes(0).map(<[u8]>::to_vec));
        let again = shadows(&mut host);
        for i in 0..2 {
            assert!(after[i].is_some());
            assert_ne!(bytes(&after[i]), bytes(&before[i]), "the shadow of the new font's letters");
            assert!(same(&after[i], &again[i]), "nothing has changed since");
        }
        host.set_bundle_dir(None);
    }

    /// The fonts of the process and the fonts of the app are two sets, and a new picture is needed after either.
    #[test]
    fn each_set_of_fonts_gives_a_new_picture_alone() {
        let _alone = crate::text_measure::alone();
        let (mut host, cache) = (page("RegistrationProbe"), RefCell::default());
        register_probe(&mut host);
        let first = pictures(&mut host, &cache);
        *host.app_fonts().borrow_mut() = probe_fonts();
        let of_the_app = pictures(&mut host, &cache);
        assert!(of_the_app.iter().all(Option::is_some));
        assert!((0..2).all(|i| !same(&of_the_app[i], &first[i])), "the fonts of the app");
        #[cfg(target_os = "windows")]
        {
            let core = core_with_fonts();
            crate::text_measure::install(Some(&core));
            let of_the_process = pictures(&mut host, &cache);
            assert!(of_the_process.iter().all(Option::is_some));
            assert!((0..2).all(|i| !same(&of_the_process[i], &of_the_app[i])), "the fonts of the process");
        }
        host.set_bundle_dir(None);
    }

    #[test]
    fn two_font_lists_share_a_picture_only_when_their_names_are_equal() {
        // Fonts registered by another test between two keys would tell them apart as well.
        let _alone = crate::text_measure::alone();
        let mut host = page("Georgia");
        let fonts = host.app_fonts();
        let key = |list: &[&str], host: &mut BakeDesktopHost| {
            let list = std::sync::Arc::new(list.iter().map(|name| name.to_string()).collect::<Vec<_>>());
            drawn(host, |line| {
                let params = TextPaintParams { font_family: &list, ..*line.params };
                RasterLine { params: &params, ..*line }.key(0, &fonts)
            })
        };
        let lists: [&[&str]; 7] = [&["A", "B"], &["B", "A"], &["A, B"], &["AB"], &["A"], &["A", "B", ""], &[]];
        for (i, a) in lists.iter().enumerate() {
            for (j, b) in lists.iter().enumerate() {
                assert_eq!(key(a, &mut host) == key(b, &mut host), i == j, "{a:?}, {b:?}");
            }
        }
    }

    #[test]
    fn the_names_of_a_font_list_are_not_copied_for_a_line() {
        let mut host = page("Georgia, 'Malgun Gothic'");
        let fonts = host.app_fonts();
        let kept = drawn(&mut host, |line| std::sync::Arc::ptr_eq(&line.key(0, &fonts).families, line.params.font_family));
        assert_eq!(kept, [true; 2]);
    }
}

/// Long lines with the engine that draws them on Windows, in letters of 20 px.
#[cfg(target_os = "windows")]
mod long_lines {
    use super::*;
    use crate::fonts::RasterizedLine;
    use crate::fonts::testing::{measure_line_width_with_backend, raster_line_with_backend};
    use crate::text_field::Scroll;

    const ONE_PIECE: Longest = Longest {
        letters: usize::MAX,
        width: f32::INFINITY,
    };
    const UNITS: [&str; 7] =
        ["AVAVA", "To Va, We. ", "https://a.b/?q=AV", "e\u{301}te\u{301}", "👨\u{200D}👩\u{200D}👧", "한국어 문장 ", "fi ffl office "];

    struct Engine {
        cache: bake_text::TextCache,
        scale: f32,
    }

    impl Engine {
        fn new(scale: f32) -> Self {
            let backend = bake_text_windows::DirectWriteBackend::with_fonts(&[] as &[&str], Default::default());
            let cache = bake_text::TextCache::new(std::sync::Arc::new(backend.expect("DirectWrite")));
            Self { cache, scale }
        }

        fn measure(&self, s: &str) -> f32 {
            measure_line_width_with_backend(&self.cache, s, &[], None, 20.0, 400, false, 0, f64::from(self.scale))
        }

        fn raster(&self, s: &str, quarter: u8) -> Option<RasterizedLine> {
            let black = 0xFF00_0000;
            raster_line_with_backend(
                &self.cache, s, false, &[], None, 20.0, 400, false, true, true, black, black, self.scale, quarter, 0.0, false, 0,
            )
        }

        fn line<'a>(&'a self, text: &'a str, width: f32, longest_piece: Longest) -> FieldLines<'a, impl Fn(&str) -> f32 + 'a> {
            let style = FieldStyle {
                width,
                height: 40.0,
                line_height: 25.0,
                align: 0,
                multiline: false,
                longest_piece: Some(longest_piece),
            };
            FieldLines::of(text, style, |s: &str| self.measure(s))
        }

        /// Where the painter starts a picture, in device px.
        fn start(&self, in_line: f32) -> f32 {
            ((8.3 + quarter_px(in_line, self.scale)) * self.scale * 4.0).round() * 0.25
        }

        /// The bytes of a line as the painter places its pictures, and how many there are.
        fn draw(&self, text: &str, longest: Longest) -> (Vec<Vec<u8>>, usize) {
            let mut rows = vec![vec![0u8; (2300.0 * self.scale) as usize]; (60.0 * self.scale) as usize];
            let line = self.line(text, 2200.0, longest);
            let pieces = line.visible_pieces(0, Scroll::default());
            for (piece, at) in &pieces {
                let x = self.start(at.x);
                let picture = self.raster(piece, ((x - x.floor()) * 4.0).floor() as u8).expect("a picture");
                let left = (x.floor() + picture.offset_x * self.scale).round() as i32;
                let top = ((40.0 + picture.offset_y) * self.scale).round() as i32;
                for (px, py, pixel) in picture.image.enumerate_pixels() {
                    let at = &mut rows[(top + py as i32) as usize][(left + px as i32) as usize];
                    *at = (*at).max(pixel[3]);
                }
            }
            (rows, pieces.len())
        }
    }

    #[test]
    fn what_is_visible_of_a_long_line_has_its_pictures() {
        const WIDTH: f32 = 300.0;
        for scale in [1.0, 2.0, 4.0, 5.0] {
            let engine = Engine::new(scale);
            assert!(engine.raster(&"W".repeat(10_000), 0).is_none(), "one picture of the whole line is too wide");
            for (letters, unit) in [(200, "Wm"), (2_000, "https://a.b/?q="), (10_000, "W"), (10_000, "한"), (500, "⸻"), (10_000, "some words ")] {
                let text: String = unit.chars().cycle().take(letters).collect();
                let name = format!("{letters} of {unit} at {scale}");
                let line = engine.line(&text, WIDTH, longest_piece(20.0, 0.0, scale));
                let end = line.reveal(Scroll::default(), text.len());
                assert!(end.x > 500.0);
                for scroll in [Scroll::default(), end] {
                    let (mut from, mut to) = (f32::INFINITY, 0.0_f32);
                    for (piece, at) in line.visible_pieces(0, scroll) {
                        let picture = engine.raster(piece, 0).unwrap_or_else(|| panic!("{name}: a piece is lost"));
                        let left = at.x + picture.offset_x;
                        assert!(from.is_infinite() || left - to < 12.0, "{name}: a hole at {to}");
                        from = from.min(left);
                        to = to.max(left + picture.width);
                    }
                    assert!(from <= scroll.x + 4.0, "{name}: starts at {from}, scrolled to {}", scroll.x);
                    assert!(to >= scroll.x + WIDTH - 12.0, "{name}: ends at {to}");
                }
            }
        }
    }

    #[test]
    fn a_line_just_below_the_limit_keeps_every_byte_of_its_picture() {
        for scale in [1.0, 2.0] {
            let engine = Engine::new(scale);
            for unit in UNITS {
                // The longest line that is not wider than the limit, and one unit more.
                let count = (1..).take_while(|n| engine.measure(&unit.repeat(*n)) <= longest_piece(20.0, 0.0, scale).width).last().expect("a line");
                let (below, above) = (unit.repeat(count), unit.repeat(count + 1));
                let now = engine.draw(&below, longest_piece(20.0, 0.0, scale));
                assert!(now == engine.draw(&below, ONE_PIECE) && now.1 == 1, "{unit} at {scale}");
                assert!(engine.draw(&above, longest_piece(20.0, 0.0, scale)).1 > 1, "{unit} at {scale}");
            }
        }
    }

    #[test]
    fn a_cut_does_not_move_the_caret() {
        for scale in [1.0, 2.0] {
            let engine = Engine::new(scale);
            for (unit, letters) in UNITS.into_iter().flat_map(|unit| [(unit, 200), (unit, 2_000)]) {
                let text = unit.repeat(letters / unit.chars().count());
                let line = engine.line(&text, 300.0, longest_piece(20.0, 0.0, scale));
                for at in text.char_indices().map(|(at, _)| at).chain([text.len()]).step_by(37) {
                    let off = line.caret(at).x - engine.measure(&text[..at]);
                    assert!(off.abs() <= 0.05, "{letters} of {unit} at {scale}: the caret at {at} is {off} px off");
                }
            }
        }
    }

    #[test]
    fn a_cut_moves_the_letters_after_it_by_an_eighth_of_a_device_px_at_most() {
        for scale in [1.0, 2.0] {
            let engine = Engine::new(scale);
            for unit in UNITS {
                // About 2100 px, in one piece and in two or more.
                let text = unit.repeat((21_000.0 / engine.measure(&unit.repeat(10))) as usize);
                let two = Longest {
                    letters: text.chars().count() * 2 / 3,
                    width: 1500.0,
                };
                let ((whole, one), (cut, more)) = (engine.draw(&text, ONE_PIECE), engine.draw(&text, two));
                assert!(one == 1 && more > 1, "{unit}");
                let line = engine.line(&text, 2200.0, two);
                let pieces = line.visible_pieces(0, Scroll::default());
                for (_, at) in &pieces {
                    let moved = engine.start(at.x) - engine.start(0.0) - at.x * scale;
                    // The sum is of f32 numbers of about 4000.
                    assert!(moved.abs() <= 0.125 + 1e-3, "{unit} at {scale}: moved by {moved} device px");
                }
                let first = ((8.3 + pieces[1].1.x - 2.0) * scale) as usize;
                assert!(whole.iter().zip(&cut).all(|(a, b)| a[..first] == b[..first]), "{unit} at {scale}: before the cut");
            }
        }
    }
}

/// The painter of a line has rules of its own for alignment and direction. A field has used both already when it found
/// the place, so the painter must not hear of them.
#[test]
fn a_placeholder_and_a_field_from_right_to_left_are_drawn_from_the_left_edge_of_their_place() {
    for (css, value, placeholder, text) in [
        ("", "", "Name", "Name"),
        ("text-align: center", "", "Name", "Name"),
        ("text-align: right; direction: rtl", "", "שלום", "שלום"),
        ("text-align: center; direction: rtl", "abc שלום", "Name", "abc שלום"),
        ("text-align: right; direction: rtl", "abc", "Name", "abc"),
    ] {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_stylesheet(&format!("input {{ width: 300px; height: 40px; {css} }}"));
        let js = format!(
            "var i = __bn.create({}); __bn.attr(i, 'value', {value:?}); __bn.attr(i, 'placeholder', {placeholder:?}); __bn.insert(__bn.root(), i, null); __bn.commit();",
            Tag::TextInput as u32
        );
        host.boot_hermes_and_eval(js.as_bytes(), "placeholder.js").expect("eval the page");
        let app_fonts = host.app_fonts();
        let scene = host.build_scene(400.0, 300.0, 1.0);
        let field = scene.records.iter().find(|r| matches!(r.content, PaintContent::Control { .. })).expect("the field");
        let p = params_of(field, &app_fonts);
        assert_eq!(p.text_align, ["", "center", "right"].iter().position(|a| !a.is_empty() && css.contains(a)).unwrap_or(0) as u8);

        let shown = ShownText::new(p.value, p.secure);
        let (drawn, _, color) = text_and_color(&p, &shown, 0xFF11_1111);
        // The browser default of a placeholder, which the core resolves (`a_placeholder_without_a_color_has_the_browser_default`).
        assert_eq!((drawn, color), (text, if value.is_empty() { 0xFF75_7575 } else { 0xFF11_1111 }), "{css}");
        let style = FieldStyle { width: 300.0, height: 40.0, line_height: 25.0, align: p.text_align, multiline: false, longest_piece: None };
        let lines = FieldLines::of(drawn, style, |s| s.chars().count() as f32 * 10.0);
        let room = 300.0 - text.chars().count() as f32 * 10.0;
        let at = lines.line_box(0);
        assert_eq!(at.x, [0.0, room * 0.5, room][p.text_align as usize], "{css}: the field finds the place");

        let bounds = Bounds { origin: point(px(at.x), px(at.y)), size: size(px(at.w), px(at.h)) };
        let to_painter = piece_params(&p, drawn, bounds, color, None);
        assert_eq!((to_painter.text, to_painter.bounds), (text, bounds), "{css}");
        assert_eq!((to_painter.text_align, to_painter.rtl, to_painter.insets), (0, false, [0.0; 4]), "{css}");
        assert_eq!((to_painter.max_lines, to_painter.ellipsis, to_painter.text_decoration), (1, false, 0), "{css}");
    }
}

/// A piece fills the line that the field gives it. Which line that is, is measured in Chromium 159.0.8154.6 on Windows
/// with `system-ui` at 20px, whose normal line is 27px high.
#[test]
fn a_piece_is_as_high_as_the_line_of_its_field() {
    const NORMAL: f32 = 0.0;
    let mut normal = None;
    for (multiline, css, height) in [
        (false, "", NORMAL),
        (false, "height: 60px; line-height: 32px", NORMAL),
        (false, "height: 60px; line-height: 14px", NORMAL),
        (false, "line-height: 14px", NORMAL),
        (false, "line-height: 20px", NORMAL),
        (false, "line-height: 21px", 21.0),
        (false, "line-height: 32px", 32.0),
        (false, "line-height: 2", 40.0),
        (true, "", NORMAL),
        (true, "height: 60px; line-height: 32px", 32.0),
        (true, "line-height: 14px", 14.0),
    ] {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_stylesheet(&format!("input {{ width: 300px; font-size: 20px; {css} }}"));
        let kind = if multiline { "__bn.attr(i, 'multiline', 'true');" } else { "" };
        let js = format!("var i = __bn.create({}); {kind} __bn.attr(i, 'value', 'abc'); __bn.insert(__bn.root(), i, null); __bn.commit();", Tag::TextInput as u32);
        host.boot_hermes_and_eval(js.as_bytes(), "line-height.js").expect("eval the page");
        let app_fonts = host.app_fonts();
        let scene = host.build_scene(400.0, 300.0, 1.0);
        let field = scene.records.iter().find(|r| matches!(r.content, PaintContent::Control { .. })).expect("the field");
        let p = params_of(field, &app_fonts);
        let expected = if height == NORMAL { *normal.get_or_insert(p.line.height) } else { height };
        assert_eq!(p.line.height, expected, "multiline {multiline} {{ {css} }}");
        assert_eq!(piece_params(&p, "abc", Bounds::default(), 0, None).line_height, expected, "multiline {multiline} {{ {css} }}");
    }
    #[cfg(target_os = "windows")]
    assert_eq!(normal, Some(27.0));
}

/// The record of a field as the painter gets it.
fn params_of<'a>(rec: &'a crate::scene::PaintRecord, app_fonts: &'a Rc<RefCell<AppFontRegistry>>) -> ControlPaintParams<'a> {
    let PaintContent::Control {
        kind, fraction, accent, value, lines, pieces, placeholder, checked, disabled, secure, focused, cursor_utf8,
        selection_utf8, marked_utf8, color_argb, placeholder_color_argb, font_variant_numeric, face, font_size, line,
        font_weight, text_align, letter_spacing, insets, scroll, dark_mode, focus_visible: _,
    } = &rec.content
    else {
        panic!("not a field")
    };
    ControlPaintParams {
        rec,
        bounds: Bounds::default(),
        clamped_r: [0.0; 4],
        corners: Corners::all(px(0.0)),
        has_bg: false,
        has_border: false,
        default_font: None,
        app_fonts,
        kind: *kind,
        fraction: *fraction,
        accent: *accent,
        value,
        lines: lines.as_deref(),
        pieces: pieces.as_deref(),
        placeholder,
        checked: *checked,
        disabled: *disabled,
        secure: *secure,
        focused: *focused,
        cursor_utf8: *cursor_utf8,
        selection_utf8: *selection_utf8,
        marked_utf8: *marked_utf8,
        color_argb: *color_argb,
        placeholder_color_argb: placeholder_color_argb.unwrap_or_default(),
        font_variant_numeric: *font_variant_numeric,
        face,
        font_size: *font_size,
        line: *line,
        font_weight: *font_weight,
        text_align: *text_align,
        letter_spacing: *letter_spacing,
        insets: *insets,
        scroll: *scroll,
        dark_mode: *dark_mode,
    }
}

#[test]
fn a_field_has_its_own_text_shadow_and_none_from_the_page() {
    for (css, shadows) in [
        ("body { text-shadow: 1px 1px red }", 0),
        ("body { text-shadow: 1px 1px red } input { text-shadow: 2px 2px blue }", 1),
        (".page { text-shadow: 1px 1px red } input { text-shadow: inherit }", 1),
    ] {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.load_stylesheet(css);
        let js = format!(
            "var page = __bn.create({}); __bn.className(page, 'page'); __bn.insert(__bn.root(), page, null); var input = __bn.create({}); __bn.attr(input, 'value', 'abc'); __bn.insert(page, input, null); __bn.commit();",
            Tag::View as u32,
            Tag::TextInput as u32
        );
        host.boot_hermes_and_eval(js.as_bytes(), "text-shadow.js").expect("eval the page");
        let scene = host.build_scene(400.0, 300.0, 1.0);
        let field = scene.records.iter().find(|r| matches!(r.content, PaintContent::Control { .. })).expect("the field");
        assert_eq!(field.css_effects.text_shadow.len(), shadows, "{css}");
    }
}

// The numbers are of Chromium on Windows.
#[cfg(target_os = "windows")]
#[path = "text_field_line_tests.rs"]
mod line;
