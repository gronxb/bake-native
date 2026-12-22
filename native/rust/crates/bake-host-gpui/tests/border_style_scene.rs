//! Issue #299 — GPUI scene calibration for W3C `border-style: none` default vs RN compat
//! `borderStyle: 'solid'`.

use bake_core::css_bridge::BORDER_STYLE_SOLID;
use bake_core::style_keys::StyleKey;
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;

#[test]
fn gpui_scene_omits_border_without_border_style_and_paints_solid_under_rn_compat() {
    let js = format!(
        r#"
        const root = __bn.root();

        // 1. Non-compat View: borderWidth: 4 without borderStyle -> no border drawn, 0 border space.
        const plain = __bn.create({view});
        __bn.style(plain, {width}, 100, 0);
        __bn.style(plain, {height}, 30, 0);
        __bn.style(plain, {bg}, 0xFF112233, 0);
        __bn.style(plain, {bw}, 4, 0);
        __bn.style(plain, {bc}, 0xFFFF0000, 0);
        const plainChild = __bn.create({view});
        __bn.style(plainChild, {height}, 10, 0);
        __bn.style(plainChild, {bg}, 0xFF112234, 0);
        __bn.insert(plain, plainChild, null);
        __bn.insert(root, plain, null);

        // 2. RN compat View: RN_VIEW_COMPAT_DEFAULTS + borderWidth: 4 -> solid black 4px border.
        const compat = __bn.create({view});
        __bn.style(compat, {width}, 100, 0);
        __bn.style(compat, {height}, 30, 0);
        __bn.style(compat, {bg}, 0xFF445566, 0);
        __bn.style(compat, {bs}, {solid}, 0);
        __bn.style(compat, {bc}, 0xFF000000, 0);
        __bn.style(compat, {bw}, 4, 0);
        const compatChild = __bn.create({view});
        __bn.style(compatChild, {height}, 10, 0);
        __bn.style(compatChild, {bg}, 0xFF445567, 0);
        __bn.insert(compat, compatChild, null);
        __bn.insert(root, compat, null);

        __bn.commit();
        "#,
        view = Tag::View as u32,
        width = StyleKey::Width as u32,
        height = StyleKey::Height as u32,
        bg = StyleKey::BackgroundColor as u32,
        bw = StyleKey::BorderWidth as u32,
        bc = StyleKey::BorderColor as u32,
        bs = StyleKey::BorderStyle as u32,
        solid = BORDER_STYLE_SOLID as u32,
    );

    let mut host = BakeDesktopHost::new(400.0, 400.0, 1.0);
    host.boot_hermes_and_eval(js.as_bytes(), "border-style-scene.js")
        .expect("eval");
    host.commit_current();

    let scene = host.build_scene(400.0, 400.0, 1.0);
    let plain_rec = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF11_2233)
        .expect("plain view record");
    let plain_child = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF11_2234)
        .expect("plain child record");
    assert_eq!(plain_rec.border_widths, [0.0; 4]);
    assert_eq!(plain_rec.border_colors, [0; 4]);
    assert!(!plain_rec.border.visible);
    assert_eq!(plain_child.bounds.x - plain_rec.bounds.x, 0.0);
    assert_eq!(plain_child.bounds.y - plain_rec.bounds.y, 0.0);
    assert_eq!(plain_child.bounds.w, 100.0);

    let compat_rec = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF44_5566)
        .expect("compat view record");
    let compat_child = scene
        .records
        .iter()
        .find(|r| r.bg_argb == 0xFF44_5567)
        .expect("compat child record");
    assert_eq!(compat_rec.border_widths, [4.0; 4]);
    assert_eq!(compat_rec.border_styles, [BORDER_STYLE_SOLID; 4]);
    assert_eq!(compat_rec.border_colors, [0xFF00_0000; 4]);
    assert!(compat_rec.border.visible);
    assert_eq!(compat_child.bounds.x - compat_rec.bounds.x, 4.0);
    assert_eq!(compat_child.bounds.y - compat_rec.bounds.y, 4.0);
    assert_eq!(compat_child.bounds.w, 92.0);
}
