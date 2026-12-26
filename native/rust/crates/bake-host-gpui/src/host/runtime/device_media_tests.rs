//! The first frame of a `.baked` screen shows what the device says of motion and pointers, also after a reload.
use super::*;
use bake_core::baked::encode_baked_from_doc;
use bake_core::tags::Tag;
use bake_css::{DeviceMedia, Pointing};

const PAGE: &str = "
    .box { width: 10px; height: 10px; transition: width 1s }
    @media (hover: none) { .box { width: 20px } }
    @media (prefers-reduced-motion: reduce) { .box { height: 30px } }";
const BUNDLE: &[u8] = b"__bn.takeHydrationTree(); __bn.commit();";
const CALM_TABLET: DeviceMedia =
    DeviceMedia { reduced_motion: true, primary: Pointing::TOUCH, any: Pointing::TOUCH };

/// Built with a mouse, as `bake build` does.
fn source() -> BundleSource {
    let baked = unsafe {
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        doc.load_stylesheet(PAGE);
        let node = doc.create_node(Tag::View);
        doc.set_class_list(node, "box");
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(400., 300.);
        encode_baked_from_doc(&doc, PAGE, 0, compute_hbc_identity(BUNDLE), 400., 300.)
    };
    BundleSource {
        bundle_bytes: BUNDLE.to_vec(),
        source_url: "app.js".into(),
        baked_bytes: Some(baked),
        bundle_dir: None,
        screen: None,
        screen_params: None,
    }
}

fn size(host: &BakeDesktopHost) -> (f32, f32) {
    let frame = unsafe { (*(&(*host.doc.root).children)[0]).applied.frame.expect("a frame") };
    (frame.w, frame.h)
}

#[test]
fn a_first_screen_and_a_reload_show_the_values_of_the_device() {
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    assert!(host.set_device_media(CALM_TABLET));
    host.load_bundle(&source()).unwrap();
    assert!(host.baked_loaded);
    assert_eq!(size(&host), (20., 30.));
    assert!(!host.has_active_motion(), "no transition from the look it was built with");

    host.reload_bundle(&source()).unwrap();
    assert!(host.baked_loaded);
    assert_eq!(size(&host), (20., 30.), "a reload keeps them");
    assert!(!host.has_active_motion());
}

#[test]
fn an_open_window_follows_a_change_and_the_same_value_is_none() {
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    host.load_bundle(&source()).unwrap();
    assert_eq!(size(&host), (10., 10.));
    assert!(host.set_device_media(CALM_TABLET));
    host.commit_current();
    assert_eq!(size(&host), (20., 30.));
    assert!(!host.has_active_motion());
    assert!(!host.set_device_media(CALM_TABLET));
}

#[test]
fn the_tick_commits_a_new_motion_setting_once_and_nothing_for_the_same() {
    let mut host = BakeDesktopHost::new(400., 300., 1.);
    host.load_bundle(&source()).unwrap();
    host.take_visual_dirty();
    let before = (host.doc.host.commit_count(), host.doc.layout_runs);
    assert!(!host.follow_reduced_motion(false));
    assert_eq!((host.doc.host.commit_count(), host.doc.layout_runs), before);
    assert_eq!(unsafe { (*host.doc.root).dirty }, 0, "no restyle");
    assert!(!host.take_visual_dirty(), "no frame");

    assert!(host.follow_reduced_motion(true));
    assert_eq!(size(&host), (10., 30.));
    let after = host.doc.host.commit_count();
    assert!(after > before.0);
    assert!(!host.follow_reduced_motion(true));
    assert_eq!(host.doc.host.commit_count(), after);
}
