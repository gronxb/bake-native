//! What a stylesheet gives `html`, `body` and `#root` is in the scene of the desktop host: the boxes, their order and
//! their colors, beside Chromium (`bake-core/tests/fixtures/page-draw-chromium.txt` has the same pages as pixels).

use bake_core::baked::{compute_hbc_identity, encode_baked_from_doc};
use bake_core::doc::Doc;
use bake_core::node::Node;
use bake_core::tags::Tag;
use bake_host_gpui::BakeDesktopHost;
use bake_host_gpui::native_host::GpuiNativeHost;

const WINDOW: (f32, f32) = (200.0, 120.0);
const BLUE: &str = "width: 60px; height: 30px; background: #00f";
const BEHIND: &str = "position: absolute; z-index: -1; left: 0; top: 0; width: 100px; height: 60px; background: #f0f";

type Painted = ([f32; 4], u32);

const BLUE_BOX: Painted = ([10.0, 10.0, 60.0, 30.0], 0xff00_00ff);
const BEHIND_BOX: Painted = ([0.0, 0.0, 100.0, 60.0], 0xffff_00ff);

fn add(host: &mut BakeDesktopHost, parent: Option<*mut Node>, style: &str) -> *mut Node {
    unsafe {
        let doc = host.document_mut();
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(style));
        doc.insert_node(parent.unwrap_or(doc.root), node, std::ptr::null_mut());
        node
    }
}

fn page(css: &str, kids: &[&str]) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(WINDOW.0, WINDOW.1, 1.0);
    host.load_stylesheet(css);
    for style in kids {
        add(&mut host, None, style);
    }
    host
}

/// The boxes from back to front: place in the root, and color.
fn painted(host: &mut BakeDesktopHost) -> Vec<Painted> {
    let scene = host.build_scene(WINDOW.0, WINDOW.1, 1.0);
    scene.records.iter().map(|r| ([r.bounds.x, r.bounds.y, r.bounds.w, r.bounds.h], r.bg_argb)).collect()
}

#[test]
fn the_page_paints_its_boxes_in_the_order_of_chromium() {
    let (html, inner) = ([0.0, 0.0, 200.0, 60.0], [10.0, 10.0, 180.0, 40.0]);
    let colors = "body { margin: 10px; background: #0a0 } #root { height: 40px; background: #fd0 }";
    for (rule, expected) in [
        // `body` paints its own color, because the window takes the gradient of `html`.
        (
            "html { background: linear-gradient(#f00, #0f0) }",
            vec![(html, 0), BEHIND_BOX, (inner, 0xff00_aa00), (inner, 0xffff_dd00), BLUE_BOX],
        ),
        // `#root` is a stacking context: the box is over its background and under its content.
        (
            "html { background: linear-gradient(#f00, #0f0) } #root { isolation: isolate }",
            vec![(html, 0), (inner, 0xff00_aa00), (inner, 0xffff_dd00), BEHIND_BOX, BLUE_BOX],
        ),
        // Without a background on `html` the color of `body` is the window's.
        ("", vec![BEHIND_BOX, (inner, 0xffff_dd00), BLUE_BOX]),
    ] {
        let mut host = page(&format!("{colors} {rule}"), &[BLUE, BEHIND]);
        assert_eq!(painted(&mut host), expected, "{rule}");
        let scene = host.build_scene(WINDOW.0, WINDOW.1, 1.0);
        let gradients: Vec<bool> = scene.records.iter().map(|r| r.gradient.is_active()).collect();
        let expected: Vec<bool> = expected.iter().map(|&(_, color)| color == 0).collect();
        assert_eq!(gradients, expected, "{rule}");
        assert_eq!(unsafe { (*host.document().root).computed.background_color }, if rule.is_empty() { 0xff00_aa00 } else { 0 });
    }
}

#[test]
fn a_border_and_rounded_corners_of_the_page_are_painted() {
    let mut host = page("body { margin: 10px } #root { height: 40px; border: 4px solid #0a0; border-radius: 6px }", &[BLUE]);
    let scene = host.build_scene(WINDOW.0, WINDOW.1, 1.0);
    let [root, blue] = &scene.records[..] else { panic!("{} records", scene.records.len()) };
    assert_eq!((root.bounds.x, root.bounds.y, root.bounds.w, root.bounds.h), (10.0, 10.0, 180.0, 48.0));
    assert_eq!((root.border_widths, root.border_colors, root.radius), ([4.0; 4], [0xff00_aa00; 4], [6.0; 4]));
    assert_eq!((blue.bounds.x, blue.bounds.y), (14.0, 14.0));
}

/// The system's dark look changes the rules of the page while it is shown.
#[test]
fn a_box_comes_changes_and_goes_with_its_rule() {
    let mut host = page(
        "body { margin: 10px } #root { height: 40px }
         @media (prefers-color-scheme: dark) { #root { background: #123456 } }
         @media (prefers-color-scheme: dark) and (min-width: 300px) { #root { background: #654321 } }",
        &[BLUE],
    );
    let views = |host: &BakeDesktopHost| host.document().host.render_state().iter().flatten().count();
    assert_eq!(painted(&mut host), [BLUE_BOX]);
    let without = views(&host);
    for (dark, width, color) in [
        (true, 200.0, Some(0xff12_3456)),
        (true, 300.0, Some(0xff65_4321)),
        (false, 300.0, None),
        (true, 200.0, Some(0xff12_3456)),
        (false, 200.0, None),
    ] {
        host.set_environment(dark, 1.0, false, "en");
        let scene = host.build_scene(width, WINDOW.1, 1.0);
        let boxes: Vec<Painted> =
            scene.records.iter().map(|r| ([r.bounds.x, r.bounds.y, r.bounds.w, r.bounds.h], r.bg_argb)).collect();
        let mut expected = vec![BLUE_BOX];
        if let Some(color) = color {
            expected.insert(0, ([10.0, 10.0, width - 20.0, 40.0], color));
        }
        assert_eq!(boxes, expected, "dark {dark}, width {width}");
        assert_eq!(views(&host), without + usize::from(color.is_some()));
    }
}

/// A root that is smaller than its window and does not start at the window's corner: the boxes stay in the root, move
/// with its page, and take no press.
#[test]
fn the_boxes_stay_in_an_offset_root_and_scroll_with_its_page() {
    let css = "html { border: 2px solid #333 } body { margin: 0 } #root { background: #fd0 }";
    let mut host = page(css, &[BLUE, "height: 200px"]);
    host.set_root_window_origin(40.0, 60.0);
    let (html, root) = ([0.0, 0.0, 200.0, 234.0], [2.0, 2.0, 196.0, 230.0]);
    let blue = [2.0, 2.0, 60.0, 30.0];
    let at = |[x, y, w, h]: [f32; 4], scrolled: f32| [x, y - scrolled, w, h];
    for scrolled in [0.0, 50.0] {
        if scrolled > 0.0 {
            assert!(host.handle_scroll(150.0, 20.0, 0.0, scrolled), "the wheel over the box of the page scrolls the page");
        }
        let boxes = painted(&mut host);
        assert_eq!(boxes[0], (at(html, scrolled), 0));
        assert_eq!(boxes[1], (at(root, scrolled), 0xffff_dd00));
        assert_eq!(boxes[2], (at(blue, scrolled), 0xff00_00ff));
    }
    assert_eq!(host.a11y_tree().expect("a tree").children.len(), 2, "a screen reader finds no box of the page");
}

/// The first screen comes from a `.baked` file, before any JavaScript.
#[test]
fn the_first_screen_paints_the_boxes_once() {
    let css = "body { margin: 10px } #root { height: 40px; background: #fd0 }";
    let baked = unsafe {
        let mut doc = Doc::new_with_host(GpuiNativeHost::new(), GpuiNativeHost::ROOT_ID);
        doc.load_stylesheet(css);
        let node = doc.create_node(Tag::View);
        doc.set_attr(node, "style", Some(BLUE));
        doc.insert_node(doc.root, node, std::ptr::null_mut());
        doc.commit(WINDOW.0, WINDOW.1);
        encode_baked_from_doc(&doc, css, 100, compute_hbc_identity(&[]), WINDOW.0, WINDOW.1)
    };
    let mut host = BakeDesktopHost::new(WINDOW.0, WINDOW.1, 1.0);
    host.load_baked_first_frame(&baked, None).unwrap();
    assert_eq!(painted(&mut host), [([10.0, 10.0, 180.0, 40.0], 0xffff_dd00), BLUE_BOX]);
}

/// A child with `opacity` is mixed with what lies behind it. That is the background of `#root`, as it is the background
/// of a view around it.
#[test]
fn a_faded_child_is_mixed_with_the_background_of_the_page() {
    let card = "width: 60px; height: 30px; background: #fff; opacity: 0.5";
    let behind = |host: &mut BakeDesktopHost| {
        let scene = host.build_scene(WINDOW.0, WINDOW.1, 1.0);
        let faded = scene.records.iter().find(|r| r.opacity < 1.0).expect("the faded card");
        faded.opacity_group.map(|group| group.backdrop_argb)
    };
    for (background, expected) in [("#123456", Some(0xff12_3456)), ("linear-gradient(#f00, #0f0)", None)] {
        let mut own = page(&format!("body {{ margin: 0 }} #root {{ background: {background} }}"), &[card]);
        let mut wrapped = page("body { margin: 0 }", &[]);
        let wrapper = add(&mut wrapped, None, &format!("background: {background}"));
        add(&mut wrapped, Some(wrapper), card);
        assert_eq!(behind(&mut wrapped), expected, "a view with {background}");
        assert_eq!(behind(&mut own), expected, "#root with {background}");
    }
    // Something between the background and the child does not count, around a view as in `#root`.
    let isolated = "background: #123456; isolation: isolate; height: 120px";
    let mut own = page(&format!("body {{ margin: 0 }} #root {{ {isolated} }}"), &[BEHIND, card]);
    let mut wrapped = page("body { margin: 0 }", &[]);
    let wrapper = add(&mut wrapped, None, isolated);
    for style in [BEHIND, card] {
        add(&mut wrapped, Some(wrapper), style);
    }
    assert_eq!([behind(&mut own), behind(&mut wrapped)], [Some(0xff12_3456); 2]);
}

/// The title bar has the color of the page at the top edge: of the innermost box that is as wide as the root and starts
/// there, else of the window. A page without a color leaves it to the app's own view.
#[test]
fn the_title_bar_takes_the_color_at_the_top_edge() {
    let dark = "height: 120px; background: #123456";
    let gradient = "html { background: linear-gradient(#f00, #0f0) }";
    let (green, yellow) = (0xff00_aa00_u32, 0xffff_dd00);
    let mut wrong = Vec::new();
    for (rule, kid, expected) in [
        ("#root { background: #fd0 }", BLUE, yellow),
        // The window has the color of `body`, and `#root` lies over it.
        ("body { background: #0a0 } #root { background: #fd0; height: 120px }", BLUE, yellow),
        ("body { background: #0a0 } #root { background: #fd0; margin-top: 10px }", BLUE, green),
        ("body { background: #0a0; padding: 10px } #root { background: #fd0 }", BLUE, green),
        // A box that ends at the edge or above it has no color there.
        ("body { background: #0a0 } #root { background: #fd0; height: 0 }", BLUE, green),
        ("body { background: #0a0 } #root { background: #fd0; height: 20px; margin-top: -20px }", BLUE, green),
        ("body { background: #0a0 } #root { background: #fd0; height: 60px; margin-top: -20px }", BLUE, yellow),
        // A column in the middle of the window.
        ("body { background: #0a0 } #root { background: #fd0; width: 100px; margin: 0 auto }", BLUE, green),
        ("html { background: #0a0 } body { background: #fd0 }", BLUE, yellow),
        (format!("{gradient} body {{ background: #0a0 }}").as_str(), BLUE, green),
        (format!("{gradient} body {{ background: #0a0 }} #root {{ background: #fd0 }}").as_str(), BLUE, yellow),
        ("html { border-top: 2px solid #333 }", dark, 0xff12_3456),
        ("#root { border-top: 2px solid #333 }", dark, 0xff12_3456),
        ("body { background: #0a0 } #root { background: #fd0; visibility: hidden }", BLUE, green),
    ] {
        let mut host = page(&format!("body {{ margin: 0 }} {rule}"), &[kid]);
        host.commit_current();
        let color = host.detect_page_background_argb();
        if color != expected {
            wrong.push(format!("{rule}: {color:x}, not {expected:x}"));
        }
    }
    assert!(wrong.is_empty(), "{wrong:#?}");
    // The page scrolls under the title bar, and the color stays.
    let css = "body { margin: 0; height: 300px; background: #0a0 }
               #root { margin-top: 10px; height: 40px; background: #fd0 }";
    let mut host = page(css, &[BLUE]);
    host.commit_current();
    assert_eq!(host.detect_page_background_argb(), green);
    assert!(host.handle_scroll(150.0, 100.0, 0.0, 20.0), "the page scrolls");
    assert_eq!(host.detect_page_background_argb(), green, "with #root scrolled to the top edge");
}
