//! A page that is on screen follows a change of the system's dark mode when its colors come from
//! `color-scheme` and `light-dark()`, as in Chromium. The blank starter is written this way.
//! The checks read what the host received in a commit, not the computed style.

#![allow(unsafe_op_in_unsafe_fn)]

mod support;
use bake_core::tags::Tag;
use bake_host::MockViewId;
use support::{MockDoc, mock_doc};

const PAGE: &str = "
    body { margin: 0 }
    .page { min-height: 100vh; background-color: light-dark(#fffcf8, #1c1917); color: light-dark(#27211d, #fffaf5) }
    .button { background-color: light-dark(#f2eae3, #39332f) }";

/// The page's background, the button's background and the color of the text inside the button,
/// which it inherits from the page.
type Colors = [u32; 3];
const LIGHT: Colors = [0xffff_fcf8, 0xfff2_eae3, 0xff27_211d];
const DARK: Colors = [0xff1c_1917, 0xff39_332f, 0xffff_faf5];
const WHITE_CANVAS: u32 = 0xffff_ffff;
const DARK_CANVAS: u32 = 0xff12_1212;

/// One document for the whole switch: the hosts call `set_environment` and commit at the same size.
unsafe fn switched(root_rule: &str, schemes: &[bool]) -> Vec<(Colors, u32)> {
    let mut doc = mock_doc();
    doc.load_stylesheet(&format!("{root_rule}{PAGE}"));
    let page = doc.create_node(Tag::View);
    doc.set_class_list(page, "page");
    let button = doc.create_node(Tag::View);
    doc.set_class_list(button, "button");
    let label = doc.create_node(Tag::Text);
    doc.set_text(label, "Increment");
    doc.insert_node(button, label, std::ptr::null_mut());
    doc.insert_node(page, button, std::ptr::null_mut());
    doc.insert_node(doc.root, page, std::ptr::null_mut());

    let background = |doc: &MockDoc, view: usize| doc.host.views[&MockViewId(view)].visual.expect("visual").bg_argb;
    schemes
        .iter()
        .map(|&dark| {
            doc.set_environment(dark, 2.0, false, "en");
            doc.commit(390.0, 844.0);
            let text = doc.host.views[&MockViewId((*label).view as usize)].text_runs.as_ref().expect("text").runs[0].argb;
            let colors = [background(&doc, (*page).view as usize), background(&doc, (*button).view as usize), text];
            (colors, doc.canvas_argb())
        })
        .collect()
}

#[test]
fn a_running_page_follows_the_system_to_dark_and_back() {
    let (light, dark) = ((LIGHT, WHITE_CANVAS), (DARK, DARK_CANVAS));
    unsafe {
        let root = ":root { color-scheme: light dark }";
        assert_eq!(switched(root, &[false, true, false]), [light, dark, light]);
        assert_eq!(switched(root, &[true, false, true]), [dark, light, dark]);
    }
}

#[test]
fn a_running_page_without_a_color_scheme_stays_light() {
    // Calibration: `light-dark()` follows the page's color-scheme, not the system by itself.
    let light = (LIGHT, WHITE_CANVAS);
    unsafe {
        assert_eq!(switched("", &[false, true, false]), [light, light, light]);
    }
}
