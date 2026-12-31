//! An image of the baked first screen can load before Hermes starts. `onLoad` and `onError` still
//! hear it, once.
use super::*;
use bake_core::baked::encode_baked_from_doc;
use bake_core::style_keys::HANDLER_LOAD;
use bake_core::tags::Tag;
use std::time::{Duration, Instant};

/// Drawn at once, on the main thread.
const SVG: &str = "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='6' height='4'/>";
/// Decoded on a thread, 1 x 1.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const BROKEN: &str = "data:image/png;base64,AAAA";

const LISTEN: &str = r#"
    globalThis.__bnDispatch = function(key, type, n, extra) {
        if (key === __bn.key(image)) {
            console.log("heard:" + type + (type === "load" ? extra.naturalWidth + "x" + extra.naturalHeight : ""));
        }
        return 0;
    };
    __bn.commit();
"#;

fn adopting_bundle() -> Vec<u8> {
    format!("var image = __bn.takeHydrationTree().children[0].h; {LISTEN}").into_bytes()
}

/// A host that shows the baked first screen, one image with `src`. Hermes has not started.
fn first_screen(src: &str) -> BakeDesktopHost {
    let baked = unsafe {
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        let image = doc.create_node(Tag::Image);
        doc.set_image_source(image, src);
        doc.set_handlers(image, HANDLER_LOAD);
        doc.insert_node(doc.root, image, std::ptr::null_mut());
        encode_baked_from_doc(&doc, "", 0, compute_hbc_identity(&adopting_bundle()), 400., 300.)
    };
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    host.load_baked_first_frame(&baked, Some(&adopting_bundle())).unwrap();
    host
}

fn settle(host: &mut BakeDesktopHost) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while host.decoded_image_notified.is_empty() {
        assert!(Instant::now() < deadline, "SETUP: the image is still loading");
        std::thread::sleep(Duration::from_millis(1));
        host.drain_host_commands();
    }
    host.commit_current();
}

fn start_hermes(host: &mut BakeDesktopHost) {
    host.boot_hermes_and_eval(&adopting_bundle(), "app.js").unwrap();
    settle(host);
}

fn heard(host: &BakeDesktopHost) -> Vec<String> {
    host.logs().iter().filter_map(|(_, m)| m.strip_prefix("heard:").map(str::to_owned)).collect()
}

/// The control: the same screen hears a load that comes after Hermes.
#[test]
fn a_load_after_hermes_starts_is_heard() {
    let mut host = first_screen(PNG);
    start_hermes(&mut host);
    assert_eq!(heard(&host), ["load1x1"]);
}

#[test]
fn a_picture_drawn_with_the_first_screen_is_heard_once() {
    let mut host = first_screen(SVG);
    start_hermes(&mut host);
    host.commit_current();
    assert_eq!(heard(&host), ["load6x4"]);
}

#[test]
fn a_picture_decoded_before_hermes_starts_is_heard_once() {
    let mut host = first_screen(PNG);
    settle(&mut host);
    start_hermes(&mut host);
    host.commit_current();
    assert_eq!(heard(&host), ["load1x1"]);
}

#[test]
fn an_error_before_hermes_starts_is_heard_once() {
    let mut host = first_screen(BROKEN);
    settle(&mut host);
    start_hermes(&mut host);
    host.commit_current();
    assert_eq!(heard(&host), ["error"]);
}

#[test]
fn a_reload_forgets_the_early_picture_of_the_old_document() {
    let mut host = first_screen(SVG);
    let bundle = format!(
        "var image = __bn.create({}); __bn.image(image, {SVG:?}); __bn.handlers(image, {HANDLER_LOAD}); \
         __bn.insert(__bn.root(), image); {LISTEN}",
        Tag::Image as u32
    );
    host.reload_bundle(&BundleSource {
        bundle_bytes: bundle.into_bytes(),
        source_url: "new.js".into(),
        baked_bytes: None,
        bundle_dir: None,
        screen: None,
        screen_params: None,
    })
    .unwrap();
    settle(&mut host);
    assert_eq!(heard(&host), ["load6x4"]);
}
