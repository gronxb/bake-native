//! Each node of the tree is where the window shows it: on the page, in a modal, and in layers
//! inside layers. Only layers that no modal covers are looked up: the others need not be in the tree.

use bake_core::style::Frame;
use bake_core::tags::Tag;

use super::node_key_of;
use crate::host::BakeDesktopHost;
use crate::scene::SceneFrame;

const PAGE: (f32, f32) = (400.0, 800.0);
const TITLE_BAR: f32 = 34.0;

/// Runs `script`, which adds layers with `layer(name, parent, level, passThrough, top)`. Each layer
/// is a box of its own with a button `name`. The page has the button "page".
fn host_with(script: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(PAGE.0, PAGE.1, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } bake-modal { position: fixed; left: 0; width: 200px; height: 300px; margin: 0; padding: 0; border: 0 } \
         .button { display: block; width: 80px; height: 40px; background-color: #336699 }",
    );
    let js = format!(
        r#"
        function button(parent, name) {{
            var n = __bn.create({view});
            __bn.className(n, "button");
            __bn.attr(n, "role", "button");
            __bn.attr(n, "aria-label", name);
            __bn.insert(parent, n, null);
        }}
        function layer(name, parent, level, passThrough, top) {{
            var n = __bn.create({modal});
            __bn.attr(n, "style", "top:" + top + "px");
            __bn.attr(n, "data-bake-level", String(level));
            if (passThrough) __bn.attr(n, "data-bake-pass", "true");
            else __bn.attr(n, "aria-modal", "true");
            button(n, name);
            __bn.insert(parent, n, null);
            __bn.commit();
            __bn.showModal(n);
            __bn.commit();
            return n;
        }}
        var page = __bn.root();
        button(page, "page");
        {script}
        "#,
        view = Tag::View as u32,
        modal = Tag::Modal as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_layers.js").expect("eval");
    host
}

fn painted(scene: &SceneFrame, key: u64) -> Option<Frame> {
    scene.records.iter().find(|r| node_key_of(r.node_ptr) == key).map(|r| r.world_aabb())
}

/// Checks the button of each name against what is painted, in window coordinates. The window layers
/// are painted from the window's top, the rest from the page's top.
fn check(script: &str, title_bar: f32, in_window: &[&str], on_page: &[&str]) {
    let mut host = host_with(script);
    let height = PAGE.1 + title_bar;
    host.sync_window_size(PAGE.0, height, 1.0, title_bar > 0.0);
    let tree = host.a11y_tree_in_window(title_bar).expect("a tree");
    let window_scene = host.build_modal_scene(PAGE.0, height);
    let page_scene = host.build_scene_split(PAGE.0, PAGE.1, 1.0, false);
    for (names, scene, top) in [(in_window, &window_scene, 0.0), (on_page, &page_scene, title_bar)] {
        for name in names {
            let node = tree.find_by_role("button", Some(name))[0];
            let shown = painted(scene, node.node_key).unwrap_or_else(|| panic!("{name} is not painted"));
            assert_eq!(
                (node.frame.x, node.frame.y + title_bar),
                (shown.x, shown.y + top),
                "{name}, title bar {title_bar}"
            );
        }
    }
}

const OVERLAY_IN_MODAL: &str = r#"
    var modal = layer("modal", page, 1, false, 100);
    layer("overlay", modal, 2, true, 250);
"#;
const MODAL_IN_MODAL: &str = r#"
    var outer = layer("outer", page, 1, false, 100);
    layer("inner", outer, 2, false, 250);
"#;
const THREE_DEEP: &str = r#"
    var outer = layer("outer", page, 1, false, 100);
    var middle = layer("middle", outer, 2, true, 200);
    layer("inner", middle, 3, false, 300);
"#;
const BESIDE: &str = r#"
    layer("below", page, 1, true, 50);
    layer("modal", page, 2, false, 100);
    layer("above", page, 3, true, 250);
"#;

#[test]
fn an_overlay_inside_a_modal_is_where_the_window_shows_it() {
    check(OVERLAY_IN_MODAL, TITLE_BAR, &["modal", "overlay"], &[]);
}

#[test]
fn a_modal_inside_a_modal_is_where_the_window_shows_it() {
    check(MODAL_IN_MODAL, TITLE_BAR, &["inner"], &[]);
}

#[test]
fn a_layer_three_deep_is_where_the_window_shows_it() {
    check(THREE_DEEP, TITLE_BAR, &["inner"], &[]);
}

#[test]
fn overlays_beside_a_modal_are_where_the_window_shows_them() {
    check(BESIDE, TITLE_BAR, &["modal", "above"], &[]);
}

#[test]
fn without_a_modal_the_page_and_its_overlays_do_not_move() {
    check(r#"layer("overlay", page, 1, true, 250);"#, TITLE_BAR, &[], &["page", "overlay"]);
}

#[test]
fn without_a_title_bar_every_layer_stays_where_it_is_laid_out() {
    for script in [OVERLAY_IN_MODAL, MODAL_IN_MODAL, THREE_DEEP, BESIDE] {
        let host = host_with(script);
        let laid_out = host.a11y_tree().expect("a tree");
        let shown = host.a11y_tree_in_window(0.0).expect("a tree");
        assert_eq!(shown.to_json_value(), laid_out.to_json_value());
    }
    check(THREE_DEEP, 0.0, &["inner"], &[]);
}
