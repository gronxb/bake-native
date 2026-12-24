//! On macOS, text in an installed font (`Georgia`) or a generic family (`serif`, `monospace`)
//! is measured in that font, not in the default one, with its weight and slant.
//!
//!   cargo test -p bake-host-gpui --test mac_font_family
//!
//! It checks layout only: the width of each text, from the host's own measure with the text system
//! of a real, hidden window. It needs a logged-in desktop session.

#[cfg(not(target_os = "macos"))]
fn main() {
    println!("mac_font_family: skipped, it needs macOS");
}

#[cfg(target_os = "macos")]
fn main() {
    mac::run();
}

#[cfg(target_os = "macos")]
mod mac {
    use std::sync::Arc;

    use bake_core::tags::Tag;
    use bake_host_gpui::BakeDesktopHost;
    use gpui::{
        App, AppContext, Application, Context, Font, IntoElement, Render, SharedString, TextRun, Window,
        WindowOptions, WindowTextSystem, div, font, px,
    };

    const SIZE: f32 = 40.0;
    const NARROW: &str = "iiiiiiiiii";
    const WIDE: &str = "WWWWWWWWWW";
    /// Georgia has no Hangul: the system draws it.
    const HANGUL: &str = "한글";
    const TEXTS: [&str; 3] = [NARROW, WIDE, HANGUL];
    /// Class and its style.
    const FAMILIES: [(&str, &str); 9] = [
        ("system", "font-family: system-ui"),
        ("georgia", "font-family: Georgia"),
        ("fallback", "font-family: 'No Such Font', Georgia"),
        ("serif", "font-family: serif, Georgia"),
        ("mono", "font-family: monospace"),
        ("menlo", "font-family: Menlo, monospace"),
        ("bold", "font-family: Georgia; font-weight: 700"),
        ("italic", "font-family: Georgia; font-style: italic"),
        ("system-bold", "font-family: system-ui; font-weight: 700"),
    ];

    struct Empty;

    impl Render for Empty {
        fn render(&mut self, _: &mut Window, _: &mut Context<Self>) -> impl IntoElement {
            div()
        }
    }

    // `open_window` wants a view, but the check ends the process before one is shown.
    #[allow(unreachable_code)]
    pub fn run() {
        Application::new().run(|cx: &mut App| {
            let options = WindowOptions {
                show: false,
                focus: false,
                ..Default::default()
            };
            let opened = cx.open_window(options, |window, cx| {
                let failures = check(window.text_system());
                for failure in &failures {
                    println!("FAIL {failure}");
                }
                println!("mac_font_family: {} failed", failures.len());
                if !failures.is_empty() {
                    std::process::exit(1);
                }
                std::process::exit(0);
                cx.new(|_| Empty)
            });
            println!("FAIL no window: {:?}", opened.err());
            std::process::exit(1);
        });
    }

    /// The width of `text` in that installed font, from the OS, without the host.
    fn installed_width(ts: &WindowTextSystem, wanted: Font, text: &'static str) -> f32 {
        let run = TextRun {
            len: text.len(),
            font: wanted,
            color: gpui::black(),
            background_color: None,
            underline: None,
            strikethrough: None,
        };
        f32::from(
            ts.shape_line(SharedString::from(text), px(SIZE), &[run], None)
                .width,
        )
    }

    /// Each class with the widths of TEXTS as the host lays them out.
    fn host_widths(ts: &Arc<WindowTextSystem>) -> Vec<(&'static str, [f32; 3])> {
        let mut host = BakeDesktopHost::new(2000.0, 2000.0, 1.0);
        host.ensure_text_system(ts.clone());
        let mut css = format!(".row {{ align-items: flex-start }} .text {{ font-size: {SIZE}px }}");
        let mut js = String::from("var texts = [], row = __bn.create(");
        js += &format!(
            "{}); __bn.className(row, 'row'); __bn.insert(__bn.root(), row, null);",
            Tag::View as u32
        );
        for (class, style) in FAMILIES {
            css += &format!(".{class} {{ {style} }}");
            for text in TEXTS {
                js += &format!(
                    "var t = __bn.create({}); __bn.className(t, 'text {class}'); __bn.text(t, '{text}'); \
                     __bn.insert(row, t, null); texts.push(t);",
                    Tag::Text as u32
                );
            }
        }
        js += "__bn.commit(); texts.forEach(function (t) { console.log('width=' + __bn.rect(t).width); });";
        host.load_stylesheet(&css);
        host.boot_hermes_and_eval(js.as_bytes(), "mac_font_family.js")
            .expect("the script runs");
        let widths: Vec<f32> = host
            .logs()
            .iter()
            .filter_map(|(_, message)| message.strip_prefix("width=")?.parse().ok())
            .collect();
        assert_eq!(widths.len(), FAMILIES.len() * TEXTS.len(), "one width per text");
        FAMILIES
            .iter()
            .zip(widths.chunks(TEXTS.len()))
            .map(|((class, _), w)| (*class, [w[0], w[1], w[2]]))
            .collect()
    }

    fn check(ts: &Arc<WindowTextSystem>) -> Vec<String> {
        let near = |a: f32, b: f32| (a - b).abs() <= 1.0;
        let widths = host_widths(ts);
        for (class, [narrow, wide, hangul]) in &widths {
            println!("{class:12} {NARROW} {narrow:7.2}  {WIDE} {wide:7.2}  {HANGUL} {hangul:7.2}");
        }
        let of = |name: &str| widths.iter().find(|(class, _)| *class == name).unwrap().1;
        let os = |wanted: Font| [NARROW, WIDE].map(|text| installed_width(ts, wanted.clone(), text));
        let same = |class: &str, os: [f32; 2]| {
            let [narrow, wide, _] = of(class);
            near(narrow, os[0]) && near(wide, os[1])
        };
        let georgia = os(font("Georgia"));
        let times = os(font("Times"));
        println!("From the OS: Georgia {georgia:?}, Times {times:?}");
        let [system_narrow, system_wide, _] = of("system");

        let mut failures = Vec::new();
        let mut expect = |holds: bool, what: &str| {
            if !holds {
                failures.push(what.to_owned());
            }
        };
        // Without these the rest says nothing.
        expect(!near(system_narrow, system_wide), "control: the system font is proportional");
        expect(!near(georgia[1], system_wide), "control: Georgia is installed and is not the system font");
        expect(!near(times[1], georgia[1]), "control: Times is installed and is not Georgia");

        expect(same("georgia", georgia), "georgia: as wide as in Georgia");
        expect(same("fallback", georgia), "fallback: as wide as in Georgia");
        expect(same("serif", times), "serif, Georgia: as wide as in Times");
        for class in ["mono", "menlo"] {
            let [narrow, wide, _] = of(class);
            expect(near(narrow, wide), &format!("{class}: i and W are equally wide"));
        }

        let bold = os(font("Georgia").bold());
        let italic = os(font("Georgia").italic());
        expect(!near(bold[1], georgia[1]), "control: bold Georgia has other widths");
        expect(!near(italic[1], georgia[1]), "control: italic Georgia has other widths");
        expect(same("bold", bold), "bold: as wide as in bold Georgia");
        expect(same("italic", italic), "italic: as wide as in italic Georgia");
        expect(!near(of("system-bold")[1], system_wide), "system-bold: wider than regular");

        // About one em for each of the two letters, whatever font the system takes.
        expect(of("georgia")[2] > SIZE * 1.5, "georgia: Hangul has the width of real letters");
        failures
    }
}
