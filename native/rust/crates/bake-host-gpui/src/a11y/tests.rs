use bake_core::style::Frame;
use bake_core::tags::Tag;

#[test]
fn frames_are_where_the_window_shows_a_node_after_the_page_scrolls() {
    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        host.doc
            .set_stylesheet("page.css", "#gap { height: 300px } #tall { height: 2000px } [role=button] { height: 40px }");
        for id in ["gap", "tall"] {
            let filler = host.doc.create_node(Tag::View);
            host.doc.set_attr(filler, "id", Some(id));
            host.doc.insert_node(root, filler, std::ptr::null_mut());
        }
        let button = host.doc.create_node(Tag::View);
        host.doc.set_attr(button, "role", Some("button"));
        host.doc.set_attr(button, "aria-label", Some("Save"));
        host.doc.set_attr(button, "data-testid", Some("save"));
        host.doc.insert_node(root, button, (&(*root).children)[1]);
    }
    host.commit_current();
    let top = |host: &crate::host::BakeDesktopHost| {
        let tree = host.a11y_tree().expect("live a11y tree");
        tree.find_by_test_id("save").expect("the button").frame.y
    };
    let unscrolled = top(&host);
    assert!(
        unscrolled >= 300.0,
        "the button is below the 300px gap: {unscrolled}"
    );

    unsafe { host.doc.core.set_scroll_offset(host.doc.core.root, 0.0, 120.0) };
    assert_eq!(top(&host), unscrolled - 120.0);
}

#[test]
fn a_node_the_window_does_not_show_is_offscreen_until_the_page_scrolls_to_it() {
    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        host.doc
            .set_stylesheet("page.css", "#gap { height: 1500px } #tall { height: 2000px } [role=button] { height: 40px }");
        for id in ["gap", "tall"] {
            let filler = host.doc.create_node(Tag::View);
            host.doc.set_attr(filler, "id", Some(id));
            host.doc.insert_node(root, filler, std::ptr::null_mut());
        }
        let button = host.doc.create_node(Tag::View);
        host.doc.set_attr(button, "role", Some("button"));
        host.doc.set_attr(button, "aria-label", Some("Save"));
        host.doc.set_attr(button, "data-testid", Some("save"));
        host.doc.insert_node(root, button, (&(*root).children)[1]);
    }
    host.commit_current();
    let save = |host: &crate::host::BakeDesktopHost| {
        let tree = host.a11y_tree().expect("live a11y tree");
        assert!(!tree.offscreen, "the page is what the window shows");
        tree.find_by_test_id("save").expect("the button").clone()
    };
    assert!(save(&host).offscreen, "below the fold: {:?}", save(&host).frame);

    unsafe { host.doc.core.set_scroll_offset(host.doc.core.root, 0.0, 1200.0) };
    assert!(
        !save(&host).offscreen,
        "scrolled into the window: {:?}",
        save(&host).frame
    );

    unsafe { host.doc.core.set_scroll_offset(host.doc.core.root, 0.0, 2600.0) };
    assert!(save(&host).offscreen, "scrolled past: {:?}", save(&host).frame);
}

#[test]
fn offscreen_is_no_part_of_a_box_inside_the_window() {
    let window = Frame {
        x: 0.0,
        y: 0.0,
        w: 400.0,
        h: 800.0,
    };
    let f = |x, y, w, h| Frame { x, y, w, h };
    assert!(!super::is_offscreen(f(10.0, 10.0, 50.0, 20.0), window));
    assert!(
        !super::is_offscreen(f(10.0, 790.0, 50.0, 20.0), window),
        "partly shown"
    );
    assert!(
        !super::is_offscreen(f(-40.0, 10.0, 50.0, 20.0), window),
        "partly shown"
    );
    assert!(
        super::is_offscreen(f(10.0, 800.0, 50.0, 20.0), window),
        "just below"
    );
    assert!(
        super::is_offscreen(f(10.0, -20.0, 50.0, 20.0), window),
        "just above"
    );
    assert!(
        super::is_offscreen(f(500.0, 10.0, 50.0, 20.0), window),
        "to the right"
    );
    assert!(super::is_offscreen(f(10.0, 10.0, 0.0, 20.0), window), "no size");
}

/// A page of `page_css`, with one `#box` that holds one `#inner`.
fn boxed_page(page_css: &str) -> crate::host::BakeDesktopHost {
    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        host.doc.set_stylesheet("page.css", page_css);
        let outer = host.doc.create_node(Tag::View);
        host.doc.set_attr(outer, "id", Some("box"));
        host.doc.insert_node(root, outer, std::ptr::null_mut());
        let inner = host.doc.create_node(Tag::View);
        host.doc.set_attr(inner, "id", Some("inner"));
        host.doc.insert_node(outer, inner, std::ptr::null_mut());
    }
    host.commit_current();
    host
}

#[test]
fn the_page_scrolls_when_it_is_taller_than_the_window_and_no_other_way() {
    let tall = boxed_page("#box { height: 2000px }");
    let tree = tall.a11y_tree().expect("live a11y tree");
    assert!(tree.scrolls_y, "2000px of page in an 844px window");
    assert!(!tree.scrolls_x);
    // The page's frame is the window's, however tall the page is or far it is scrolled.
    let window = Frame {
        x: 0.0,
        y: 0.0,
        w: 390.0,
        h: 844.0,
    };
    assert_eq!(tree.frame, window);
    let mut tall = tall;
    unsafe { tall.doc.core.set_scroll_offset(tall.doc.core.root, 0.0, 500.0) };
    assert_eq!(tall.a11y_tree().expect("scrolled tree").frame, window);
    assert!(
        !tree.find_by_test_id("box").expect("the box").scrolls_y,
        "a plain box"
    );

    let short = boxed_page("#box { height: 200px }");
    let tree = short.a11y_tree().expect("live a11y tree");
    assert!(!tree.scrolls_y && !tree.scrolls_x, "the page fits the window");
}

#[test]
fn css_header_and_tab_bar_expose_banner_heading_buttons_and_fixed_tabs() {
    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    host.load_stylesheet(
        ".hdr { position: sticky; top: 0; left: 0; right: 0; display: flex; flex-direction: row; align-items: center; min-height: 44px; padding: 10px 16px; box-sizing: border-box; } \
         .title { flex: 1; font-size: 17px; } \
         .btn { min-width: 32px; height: 32px; } \
         .tabs { position: fixed; left: 0; right: 0; bottom: 0; display: flex; flex-direction: row; height: 57px; box-sizing: border-box; } \
         .tab { flex: 1 1 0; }",
    );
    unsafe {
        let root = host.doc.root;
        let header = host.doc.create_node(bake_core::tags::Tag::View);
        host.doc.set_class_list(header, "hdr");
        host.doc.set_attr(header, "role", Some("banner"));
        let title = host.doc.create_node(bake_core::tags::Tag::Text);
        host.doc.set_class_list(title, "title");
        host.doc.set_attr(title, "role", Some("heading"));
        host.doc.set_attr(title, "aria-level", Some("1"));
        host.doc.set_text(title, "Contacts");
        let star = host.doc.create_node(bake_core::tags::Tag::View);
        host.doc.set_class_list(star, "btn");
        host.doc.set_attr(star, "role", Some("button"));
        host.doc.set_attr(star, "aria-label", Some("star"));
        host.doc.set_handlers(star, bake_core::style_keys::HANDLER_PRESS);
        host.doc.insert_node(header, title, std::ptr::null_mut());
        host.doc.insert_node(header, star, std::ptr::null_mut());
        host.doc.insert_node(root, header, std::ptr::null_mut());

        let bar = host.doc.create_node(bake_core::tags::Tag::View);
        host.doc.set_class_list(bar, "tabs");
        host.doc.set_attr(bar, "role", Some("tablist"));
        for (name, selected) in [("Home", "false"), ("Inbox", "true")] {
            let tab = host.doc.create_node(bake_core::tags::Tag::View);
            host.doc.set_class_list(tab, "tab");
            host.doc.set_attr(tab, "role", Some("tab"));
            host.doc.set_attr(tab, "aria-label", Some(name));
            host.doc.set_attr(tab, "aria-selected", Some(selected));
            host.doc.set_handlers(tab, bake_core::style_keys::HANDLER_PRESS);
            host.doc.insert_node(bar, tab, std::ptr::null_mut());
        }
        host.doc.insert_node(root, bar, std::ptr::null_mut());
    }
    host.commit_current();
    assert!(host.doc.has_visible_banner());
    let tree = host.a11y_tree().expect("live a11y tree");

    let title = tree.find_by_role("heading", Some("Contacts"));
    assert_eq!(title.len(), 1, "the header's title");
    assert_eq!(title[0].heading_level, 1);
    let star = tree.find_by_role("button", Some("star"));
    assert_eq!(star.len(), 1, "the header's button");
    assert_eq!(star[0].actions, ["invoke", "focus"]);
    assert!(star[0].frame.w > 0.0 && star[0].frame.y < 100.0);

    let tabs = tree.find_by_role("tab", None);
    let seen: Vec<_> = tabs.iter().map(|t| (t.label.as_str(), t.selected)).collect();
    assert_eq!(seen, [("Home", false), ("Inbox", true)]);
    for tab in &tabs {
        let bottom = tab.frame.y + tab.frame.h;
        assert!(
            tab.frame.w > 0.0 && (bottom - 844.0).abs() <= 1.0,
            "at the root's foot: {:?}",
            tab.frame
        );
    }
}

#[test]
fn a_scroll_box_scrolls_along_the_axis_its_content_overflows() {
    let css = "#box { height: 100px; width: 200px; overflow: auto } #inner { height: 500px; flex-shrink: 0 }";
    let host = boxed_page(css);
    let tree = host.a11y_tree().expect("live a11y tree");
    let scroller = tree.find_by_test_id("box").expect("the box");
    assert!(scroller.scrolls_y, "500px in a 100px box");
    assert!(!scroller.scrolls_x);
    assert!(!tree.scrolls_y, "the page itself fits");

    let css = "#box { height: 100px; overflow: auto } #inner { height: 50px }";
    let fits = boxed_page(css);
    let tree = fits.a11y_tree().expect("live a11y tree");
    assert!(
        !tree.find_by_test_id("box").expect("the box").scrolls_y,
        "nothing is out of view"
    );
}

#[test]
fn invoke_is_a_fallback_for_enabled_press_and_pointer_targets_only() {
    use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS, HANDLER_SCROLL};

    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let doc = &mut host.doc;
        for (id, role, handlers) in [
            ("press", "group", HANDLER_PRESS),
            ("pointer", "group", HANDLER_POINTER),
            ("disabled", "group", HANDLER_POINTER),
            ("scroll", "group", HANDLER_SCROLL),
            ("button", "button", HANDLER_PRESS),
        ] {
            let node = doc.create_node(Tag::View);
            doc.set_attr(node, "data-testid", Some(id));
            doc.set_attr(node, "role", Some(role));
            if id == "disabled" {
                doc.set_attr(node, "aria-disabled", Some("true"));
            }
            doc.set_handlers(node, handlers);
            doc.insert_node(doc.root, node, std::ptr::null_mut());
        }
    }
    host.commit_current();
    let tree = host.a11y_tree().unwrap();
    let actions = |id| tree.find_by_test_id(id).unwrap().actions.as_slice();
    assert_eq!(actions("press"), ["invoke"]);
    assert_eq!(actions("pointer"), ["invoke"]);
    assert!(actions("disabled").is_empty());
    assert!(actions("scroll").is_empty());
    assert_eq!(actions("button"), ["invoke", "focus"]);
}
