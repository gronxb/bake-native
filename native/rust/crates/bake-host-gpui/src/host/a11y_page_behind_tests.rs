//! A page behind an open modal: what is announced, and what an action of assistive technology does
//! that still holds a node of it. The announcements follow Chromium 159, measured with the web
//! `<Modal>` and the Windows event for a changed live region.

use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;

use super::BakeDesktopHost;

#[test]
fn ordinary_frames_build_only_the_accessibility_tree_the_window_requests() {
    use super::scene_sync::AX_BUILDS;
    let mut host = BakeDesktopHost::new(320., 480., 1.);
    unsafe {
        let panel = host.doc.create_node(Tag::View);
        let status = host.doc.create_node(Tag::View);
        let root = host.doc.root;
        host.doc.insert_node(root, panel, std::ptr::null_mut());
        host.doc.insert_node(panel, status, std::ptr::null_mut());
        host.doc.set_attr(status, "aria-label", Some("Saved"));
        host.commit_current();
        AX_BUILDS.set(0);
        for _ in 0..60 {
            assert!(host.a11y_tree_in_window(0.).is_some());
            host.commit_current();
        }
        assert_eq!(AX_BUILDS.get(), 60);
        // The same node can opt in again, with the same text.
        for count in 1..=2 {
            host.doc.set_attr(status, "aria-live", Some("polite"));
            host.commit_current();
            assert_eq!(host.a11y_announcements().len(), count);
            host.doc.set_attr(status, "aria-live", None);
            host.commit_current();
        }
    }
}

/// A page with a button, a text field, a scroll box and two live regions. `open()` shows a modal
/// with a live region, `close()` removes it. `say(name, text)` changes a region.
fn host() -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } .box { width: 100px; height: 40px } .scroll { width: 100px; height: 40px; overflow-y: scroll } .tall { height: 400px; flex-shrink: 0 }",
    );
    let js = format!(
        r#"
        var root = __bn.root(), names = {{}}, texts = {{}}, modal;
        function add(parent, tag, name, cls) {{
            var n = __bn.create(tag);
            __bn.className(n, cls || "box");
            __bn.attr(n, "aria-label", name);
            __bn.attr(n, "data-testid", name);
            __bn.insert(parent, n, null);
            names[__bn.key(n)] = name;
            return n;
        }}
        function live(parent, name) {{
            var n = add(parent, {view}, name);
            __bn.attr(n, "aria-live", "polite");
            texts[name] = n;
            say(name, name + " start");
            return n;
        }}
        function say(name, text) {{ __bn.attr(texts[name], "aria-label", text); __bn.commit(); }}
        var button = add(root, {view}, "Covered");
        __bn.attr(button, "role", "button");
        __bn.handlers(button, {press});
        add(root, {input}, "Field");
        add(add(root, {scroll}, "Scroll", "scroll"), {view}, "Tall", "tall");
        live(root, "page");
        live(root, "kept");
        function open() {{
            modal = __bn.create({modal});
            __bn.attr(modal, "data-bake-level", "1");
            __bn.attr(modal, "aria-modal", "true");
            live(modal, "modal");
            __bn.insert(root, modal, null);
            __bn.showModal(modal);
            __bn.commit();
        }}
        function close() {{ __bn.remove(root, modal); __bn.commit(); }}
        globalThis.__bnDispatch = function(key, type) {{
            if (type === "press" || type === "focus") console.log("ev=" + type + "@" + names[key]);
            return 1;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        input = Tag::TextInput as u32,
        scroll = Tag::ScrollView as u32,
        modal = Tag::Modal as u32,
        press = HANDLER_POINTER | HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "a11y_page_behind.js").expect("eval");
    host.build_scene(320.0, 480.0, 1.0);
    host
}

/// Runs `js` and returns what it made the host announce.
fn announced(host: &mut BakeDesktopHost, js: &str) -> Vec<String> {
    let before = host.a11y_announcements().len();
    host.runtime.as_ref().expect("a runtime").eval_bundle(js.as_bytes(), "step.js").expect("step");
    host.commit_current();
    host.a11y_announcements()[before..].iter().map(|a| a.text.clone()).collect()
}

#[test]
fn a_page_behind_a_modal_announces_nothing_and_comes_back_silently() {
    let mut host = host();
    assert_eq!(announced(&mut host, "say('page', 'one')"), ["one"]);
    announced(&mut host, "open()");
    assert!(announced(&mut host, "say('page', 'two')").is_empty(), "behind the modal");
    assert_eq!(announced(&mut host, "say('modal', 'inside')"), ["inside"]);
    assert!(announced(&mut host, "close()").is_empty(), "neither the changed nor the unchanged region");
    assert_eq!(announced(&mut host, "say('page', 'three')"), ["three"]);
    assert_eq!(announced(&mut host, "say('kept', 'changed')"), ["changed"]);
}

#[test]
fn a_page_text_that_changes_as_the_modal_closes_is_silent() {
    let mut host = host();
    announced(&mut host, "open()");
    assert!(announced(&mut host, "say('page', 'at close'); close()").is_empty());
}

#[test]
fn a_region_added_behind_the_modal_comes_up_silently() {
    let mut host = host();
    announced(&mut host, "open()");
    assert!(announced(&mut host, "live(root, 'late')").is_empty());
    assert!(announced(&mut host, "close()").is_empty());
    assert_eq!(announced(&mut host, "say('late', 'now')"), ["now"]);
}

#[test]
fn a_new_region_with_text_is_still_announced() {
    let mut host = host();
    announced(&mut host, "open()");
    announced(&mut host, "close()");
    assert_eq!(announced(&mut host, "live(root, 'saved')"), ["saved start"]);
}

#[test]
fn an_action_on_a_covered_node_does_nothing_until_the_modal_closes() {
    let mut host = host();
    let tree = host.a11y_tree().expect("a tree");
    let key = |name: &str| tree.find_by_test_id(name).unwrap_or_else(|| panic!("{name}")).node_key;
    let actions = [
        (key("Covered"), "invoke", None),
        (key("Covered"), "focus", None),
        (key("Field"), "setValue", Some("typed")),
        (key("Scroll"), "scrollDown", None),
    ];
    let events = |host: &BakeDesktopHost| host.logs().iter().filter(|(_, m)| m.starts_with("ev=")).count();
    announced(&mut host, "open()");
    let before = events(&host);
    let focused = host.doc.input.focused;
    for (node, action, value) in actions {
        assert!(!host.a11y_perform_action(node, action, value), "{action} behind the modal");
    }
    assert_eq!(events(&host), before, "the page hears nothing");
    assert_eq!(host.doc.input.focused, focused);

    announced(&mut host, "close()");
    for (node, action, value) in actions {
        assert!(host.a11y_perform_action(node, action, value), "{action} after closing");
    }
    let field = host.a11y_tree().unwrap().find_by_test_id("Field").unwrap().value.clone();
    assert_eq!(field, "typed");
}
