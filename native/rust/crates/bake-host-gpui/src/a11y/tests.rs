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
fn a_native_header_and_tab_bar_list_their_parts_where_the_window_shows_them() {
    let mut host = crate::host::BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        let header = host.doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_HEADER);
        host.doc.set_custom_payload(
            header,
            r#"{"title":"Contacts","rightItems":[{"id":"star","systemImage":"star.fill"}]}"#,
        );
        host.doc.insert_node(root, header, std::ptr::null_mut());
        let bar = host.doc.create_custom_node(bake_core::custom_view::CUSTOM_TYPE_TABBAR);
        host.doc.set_custom_payload(
            bar,
            r#"{"selected":"inbox","tabs":[{"id":"home","label":"Home"},{"id":"inbox","label":"Inbox"}]}"#,
        );
        host.doc.insert_node(root, bar, std::ptr::null_mut());
    }
    host.commit_current();
    let tree = host.a11y_tree().expect("live a11y tree");

    let title = tree.find_by_role("heading", Some("Contacts"));
    assert_eq!(title.len(), 1, "the header's title");
    let star = tree.find_by_role("button", Some("star"));
    assert_eq!(star.len(), 1, "the header's item, by its id");
    assert_eq!(star[0].actions, ["invoke"]);
    assert!(
        star[0].frame.w > 0.0 && star[0].frame.y < 100.0,
        "in the bar: {:?}",
        star[0].frame
    );

    let tabs = tree.find_by_role("tab", None);
    let seen: Vec<_> = tabs
        .iter()
        .map(|tab| (tab.label.as_str(), tab.selected))
        .collect();
    assert_eq!(seen, [("Home", false), ("Inbox", true)]);
    for tab in &tabs {
        let bottom = tab.frame.y + tab.frame.h;
        assert!(
            tab.frame.w > 0.0 && bottom <= 844.0 && bottom > 744.0,
            "at the window's foot: {:?}",
            tab.frame
        );
    }
    // A part's key is not a node's: the host presses it as the bar's part.
    assert!(tabs.iter().all(|tab| super::is_chrome_part_key(tab.node_key)));
    assert!(!super::is_chrome_part_key(tree.node_key));
    // With no app running there is nobody to hear a press: nothing happens, and nothing breaks.
    assert!(!host.a11y_perform_action(tabs[0].node_key, "invoke", None));
    assert!(!host.a11y_perform_action(tabs[0].node_key, "setValue", Some("x")));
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
