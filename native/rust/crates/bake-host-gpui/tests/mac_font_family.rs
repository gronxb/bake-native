//! #607: on macOS, text in an installed font (`Georgia`) or a generic family (`serif`, `monospace`)
//! is measured in that font, not in the default one.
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
        App, AppContext, Application, Context, IntoElement, Render, SharedString, TextRun, Window,
        WindowOptions, WindowTextSystem, div, font, px,
    };

    const SIZE: f32 = 40.0;
    const NARROW: &str = "iiiiiiiiii";
    const WIDE: &str = "WWWWWWWWWW";
    /// Class and its `font-family`; the first text has none.
    const FAMILIES: [(&str, &str); 6] = [
        ("default", ""),
        ("georgia", "Georgia"),
        ("fallback", "'No Such Font', Georgia"),
        ("serif", "serif"),
        ("mono", "monospace"),
        ("menlo", "Menlo, monospace"),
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

    /// The width of `text` in the installed font `family`, from the OS, without the host.
    fn installed_width(ts: &WindowTextSystem, family: &str, text: &'static str) -> f32 {
        let run = TextRun {
            len: text.len(),
            font: font(SharedString::from(family.to_owned())),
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

    /// (class, width of NARROW, width of WIDE) as the host lays them out.
    fn host_widths(ts: &Arc<WindowTextSystem>) -> Vec<(&'static str, f32, f32)> {
        let mut host = BakeDesktopHost::new(2000.0, 2000.0, 1.0);
        host.ensure_text_system(ts.clone());
        let mut css = format!(".row {{ align-items: flex-start }} .text {{ font-size: {SIZE}px }}");
        let mut js = String::from("var texts = [], row = __bn.create(");
        js += &format!(
            "{}); __bn.className(row, 'row'); __bn.insert(__bn.root(), row, null);",
            Tag::View as u32
        );
        for (class, family) in FAMILIES {
            if !family.is_empty() {
                css += &format!(".{class} {{ font-family: {family} }}");
            }
            for text in [NARROW, WIDE] {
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
        assert_eq!(widths.len(), FAMILIES.len() * 2, "one width per text");
        FAMILIES
            .iter()
            .zip(widths.chunks(2))
            .map(|((class, _), w)| (*class, w[0], w[1]))
            .collect()
    }

    fn check(ts: &Arc<WindowTextSystem>) -> Vec<String> {
        let near = |a: f32, b: f32| (a - b).abs() <= 1.0;
        let widths = host_widths(ts);
        for (class, narrow, wide) in &widths {
            println!("{class:9} {NARROW} {narrow:7.2}  {WIDE} {wide:7.2}");
        }
        let of = |name: &str| {
            let (_, narrow, wide) = widths.iter().find(|(class, ..)| *class == name).unwrap();
            (*narrow, *wide)
        };
        let georgia = (
            installed_width(ts, "Georgia", NARROW),
            installed_width(ts, "Georgia", WIDE),
        );
        println!("Georgia from the OS: {georgia:?}");
        let default = of("default");

        let mut failures = Vec::new();
        let mut expect = |holds: bool, what: &str| {
            if !holds {
                failures.push(what.to_owned());
            }
        };
        // Without these two the rest says nothing.
        expect(
            !near(default.0, default.1),
            "control: the default font is proportional",
        );
        expect(
            !near(georgia.1, default.1),
            "control: Georgia is installed and differs from the default font",
        );

        for class in ["georgia", "fallback"] {
            let (narrow, wide) = of(class);
            expect(
                near(narrow, georgia.0) && near(wide, georgia.1),
                &format!("{class}: as wide as in Georgia"),
            );
        }
        for class in ["mono", "menlo"] {
            let (narrow, wide) = of(class);
            expect(
                near(narrow, wide),
                &format!("{class}: i and W are equally wide"),
            );
        }
        expect(
            !near(of("serif").1, default.1),
            "serif: not the default font",
        );
        failures
    }
}
