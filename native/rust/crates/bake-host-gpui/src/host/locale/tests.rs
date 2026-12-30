use std::path::{Path, PathBuf};

use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
use bake_core::tags::Tag;

use super::system_languages;
use crate::host::BakeDesktopHost;
use crate::host::handle::BundleSource;

const BUNDLE: &[u8] = br#"
    var app = globalThis.__bakeAppLocale;
    console.log([app.tag, app.dir, app.host, globalThis.__bnIntlLocale, typeof globalThis.__bakeSetLocale].join());
"#;

struct App(PathBuf);

impl App {
    /// A bundle with `locales` and a baked first screen, under a name of its own.
    fn new(name: &str, locales: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("bake-locale-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let app = format!("{name}-{}", std::process::id());
        let manifest = format!(
            r#"{{"app":"{app}","locales":{locales},"defaultScreen":"home","screens":{{"home":{{"file":"frame.baked"}}}}}}"#
        );
        std::fs::write(dir.join("manifest.json"), manifest).unwrap();
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        let baked = unsafe {
            let doc = host.document_mut();
            let text = doc.create_node(Tag::Text);
            doc.set_text(text, "Home");
            doc.insert_node(doc.root, text, std::ptr::null_mut());
            encode_baked_from_doc(doc, "", 0, compute_hbc_identity(BUNDLE), 400.0, 300.0)
        };
        std::fs::write(dir.join("frame.baked"), baked).unwrap();
        Self(dir)
    }

    fn open(&self, given: Option<&str>, system: &[&str]) -> BakeDesktopHost {
        self.open_with(given, system, None)
    }

    fn open_with(
        &self,
        given: Option<&str>,
        system: &[&str],
        baked_bytes: Option<Vec<u8>>,
    ) -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
        host.set_language(given.map(str::to_owned));
        host.language.system = Some(system.iter().map(|tag| (*tag).to_owned()).collect());
        host.load_bundle(&BundleSource {
            bundle_bytes: BUNDLE.to_vec(),
            source_url: "app.js".to_owned(),
            baked_bytes,
            bundle_dir: Some(self.0.clone()),
            screen: None,
            screen_params: None,
        })
        .unwrap();
        host
    }
}

impl Drop for App {
    fn drop(&mut self) {
        super::forget_saved(&self.0);
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A new launch reads the saved choices again.
fn restart(app: &App) {
    let manifest = super::read_manifest(&app.0).unwrap();
    bake_core::locale::forget_saved_locale(&super::saved_locale_key(&manifest).unwrap());
}

fn said(host: &BakeDesktopHost) -> String {
    host.logs()
        .last()
        .map(|(_, line)| line.clone())
        .unwrap_or_default()
}

#[test]
fn the_language_of_the_system_reaches_js_and_only_the_first_opens_a_baked_screen() {
    let app = App::new("system", r#"["ko","en"]"#);
    let ko = app.open(None, &["ko-KR"]);
    assert_eq!(said(&ko), "ko,ltr,,ko-KR,function");
    assert!(ko.baked_loaded);

    let en = app.open(None, &["en-GB", "ko"]);
    assert_eq!(said(&en), "en,ltr,,en-GB,function");
    assert!(!en.baked_loaded);

    // The app templates read the frame themselves: the rule holds there too.
    let baked = std::fs::read(app.0.join("frame.baked")).ok();
    assert!(app.open_with(None, &["ko"], baked.clone()).baked_loaded);
    let en = app.open_with(None, &["en"], baked);
    assert_eq!(en.locale(), Some("en"));
    assert!(!en.baked_loaded);
}

#[test]
fn the_direction_is_the_one_of_the_language_and_not_of_the_system() {
    let arabic = App::new("rtl", r#"["en","ar"]"#).open(None, &["ar-EG"]);
    assert_eq!(said(&arabic), "ar,rtl,,ar-EG,function");
    assert!(arabic.is_right_to_left() && arabic.document().rtl);

    let english = App::new("ltr", r#"["en"]"#).open(None, &["ar-EG"]);
    assert_eq!(said(&english), "en,ltr,,en,undefined");
    assert!(!english.is_right_to_left() && !english.document().rtl);
}

#[test]
fn the_saved_choice_counts_from_the_next_launch_and_for_its_own_app() {
    let (shop, bank) = (
        App::new("shop", r#"["ko","en"]"#),
        App::new("bank", r#"["ko","en"]"#),
    );
    let run = |host: &BakeDesktopHost, js: &str| {
        host.runtime
            .as_ref()
            .unwrap()
            .eval_bundle(js.as_bytes(), "choice.js")
            .unwrap();
    };
    let first = shop.open(None, &["ko"]);
    run(&first, "__bakeSetLocale('en')");
    // This launch keeps its language, in a second window too.
    assert_eq!(shop.open(None, &["ko"]).locale(), Some("ko"));

    restart(&shop);
    assert_eq!(shop.open(None, &["ko"]).locale(), Some("en"));
    assert_eq!(bank.open(None, &["ko"]).locale(), Some("ko"));

    super::forget_saved(&shop.0);
    assert_eq!(shop.open(None, &["ko"]).locale(), Some("ko"));
    run(&first, "__bakeSetLocale('en')");
    restart(&shop);
    assert_eq!(shop.open(None, &["ko"]).locale(), Some("en"));
    run(&first, "__bakeSetLocale('')");
    restart(&shop);
    assert_eq!(shop.open(None, &["ko"]).locale(), Some("ko"));
}

#[test]
fn the_language_of_the_host_app_comes_first_and_leaves_intl_alone() {
    let app = App::new("host", r#"["ko","en"]"#);
    let en = app.open(Some("en-US"), &["ko-KR"]);
    assert_eq!(said(&en), "en,ltr,DesktopAppConfig.language,ko-KR,function");
    let unmatched = app.open(Some("fr"), &["en-US"]);
    assert_eq!(unmatched.locale(), Some("en"));
}

#[test]
fn this_machine_has_a_language() {
    let tags = system_languages();
    assert!(
        !tags.is_empty() && tags.iter().all(|tag| !tag.contains('\0')),
        "{tags:?}"
    );
    assert!(!Path::new(&tags[0]).is_absolute());
}

/// A row starts at the right edge, and so does a logical margin; the device's language alone moves nothing.
#[test]
fn an_arabic_screen_is_laid_out_from_the_right() {
    let left_edges = |name: &str, locales: &str| {
        let app = App::new(name, locales);
        let css = "body { margin: 0 } .row { flex-direction: row; width: 400px; height: 60px } .box { width: 40px; height: 60px } .gap { margin-inline-start: 20px }";
        std::fs::write(app.0.join("app.css"), css).unwrap();
        let mut host = app.open(None, &["ar-EG"]);
        let js = r#"
            var row = __bn.create(0), first = __bn.create(0), second = __bn.create(0);
            __bn.className(row, "row");
            __bn.className(first, "box");
            __bn.className(second, "box gap");
            __bn.insert(row, first, null);
            __bn.insert(row, second, null);
            __bn.insert(__bn.root(), row, null);
            __bn.commit();
        "#;
        host.runtime
            .as_ref()
            .unwrap()
            .eval_bundle(js.as_bytes(), "row.js")
            .unwrap();
        host.commit_current();
        let dump: serde_json::Value = serde_json::from_str(&host.layout_dump_json()).unwrap();
        let nodes = dump["nodes"]
            .as_array()
            .or(dump["tree"]["nodes"].as_array())
            .unwrap()
            .clone();
        let boxes = nodes.iter().filter(|node| node["rect"][2] == 40);
        boxes
            .map(|node| node["rect"][0].as_f64().unwrap())
            .collect::<Vec<_>>()
    };
    assert_eq!(left_edges("row-ar", r#"["en","ar"]"#), [360.0, 300.0]);
    assert_eq!(left_edges("row-en", r#"["en"]"#), [0.0, 60.0]);
}
