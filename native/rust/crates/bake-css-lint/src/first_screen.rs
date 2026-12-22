//! `--first-screen`: which baked first screens show nothing.
//!
//! stdin `{width, height, screens: [{name, file}]}`, `file` the path of a `.baked` file; stdout
//! `[{name, light, dark}]`, one entry for each screen in the same order. Each color scheme is
//! `{visible, later}`: whether the screen shows something, and what is there but does not count.
//! A file that cannot be read or loaded is an error.

use bake_core::doc::{FirstScreen, Later, judge_first_screen};
use serde_json::{Value, json};
use std::error::Error;

fn answer(screen: FirstScreen) -> Value {
    let name = |later| match later {
        Later::Image => "image",
        Later::NativeView => "nativeView",
        Later::WebView => "webView",
        Later::Video => "video",
        Later::Canvas => "canvas",
        Later::SvgText => "svgText",
    };
    json!({ "visible": screen.visible, "later": screen.later.into_iter().map(name).collect::<Vec<_>>() })
}

pub fn first_screens(input: &str) -> Result<Value, Box<dyn Error>> {
    let data: Value = serde_json::from_str(input)?;
    let side = |key: &str| {
        data[key].as_f64().filter(|v| *v > 0.0).map(|v| v as f32).ok_or(format!("{key} must be a number above 0"))
    };
    let size = (side("width")?, side("height")?);
    let screens = data["screens"].as_array().ok_or("screens must be an array")?;
    screens
        .iter()
        .map(|screen| {
            let name = screen["name"].as_str().ok_or("a screen needs a name")?;
            let file = screen["file"].as_str().ok_or_else(|| format!("screen {name:?} needs a file"))?;
            let baked = std::fs::read(file).map_err(|e| format!("{file}: {e}"))?;
            let judge = |dark| {
                judge_first_screen(&baked, size, dark)
                    .map(answer)
                    .map_err(|e| format!("{file}: {}", e.as_cstr().to_string_lossy()))
            };
            Ok(json!({ "name": name, "light": judge(false)?, "dark": judge(true)? }))
        })
        .collect::<Result<Vec<_>, Box<dyn Error>>>()
        .map(Value::Array)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bake_core::baked::encode_baked_from_doc;
    use bake_core::doc::Doc;
    use bake_core::tags::Tag;
    use bake_host::MockHostConfig;

    /// A `.baked` file with an image and a text in white, on a page that is white unless `css` says otherwise.
    fn baked(name: &str, css: &str) -> std::path::PathBuf {
        let mut doc = Doc::new_with_host(MockHostConfig::default(), MockHostConfig::ROOT_ID);
        let css = format!("html {{ background-color: #fff; color: #fff }} {css}");
        let bytes = unsafe {
            let text = doc.create_node(Tag::Text);
            doc.set_text(text, "Hello");
            doc.insert_node(doc.root, text, std::ptr::null_mut());
            let image = doc.create_node(Tag::Image);
            doc.insert_node(doc.root, image, std::ptr::null_mut());
            encode_baked_from_doc(&doc, &css, 0, 0, 390.0, 844.0)
        };
        let file = std::env::temp_dir().join(format!("bake-first-screen-{}-{name}.baked", std::process::id()));
        std::fs::write(&file, bytes).unwrap();
        file
    }

    #[test]
    fn every_screen_is_answered_in_both_color_schemes() {
        let files = [
            baked("blank", ""),
            baked("dark-only", "@media (prefers-color-scheme: dark) { html { background-color: #000 } }"),
            baked("shown", "html { color: #000 }"),
        ];
        let input = json!({
            "width": 390, "height": 844,
            "screens": files.iter().zip(["blank", "dark-only", "shown"])
                .map(|(file, name)| json!({ "name": name, "file": file })).collect::<Vec<_>>(),
        });
        let out = first_screens(&input.to_string());
        for file in files {
            std::fs::remove_file(file).unwrap();
        }
        let scheme = |visible: bool| json!({ "visible": visible, "later": ["image"] });
        assert_eq!(
            out.unwrap(),
            json!([
                { "name": "blank", "light": scheme(false), "dark": scheme(false) },
                { "name": "dark-only", "light": scheme(false), "dark": scheme(true) },
                { "name": "shown", "light": scheme(true), "dark": scheme(true) },
            ])
        );
    }

    #[test]
    fn an_unreadable_file_or_bad_input_is_an_error() {
        let run = |input: Value| first_screens(&input.to_string()).unwrap_err().to_string();
        let missing = json!({ "width": 1, "height": 1, "screens": [{ "name": "a", "file": "no/such.baked" }] });
        assert!(run(missing).starts_with("no/such.baked: "));
        let not_baked = json!({ "width": 1, "height": 1, "screens": [{ "name": "a", "file": "Cargo.toml" }] });
        assert!(run(not_baked).starts_with("Cargo.toml: baked "));
        assert!(run(json!({ "width": 0, "height": 1, "screens": [] })).contains("width"));
        assert!(run(json!({ "width": 1, "height": 1 })).contains("screens"));
    }
}
