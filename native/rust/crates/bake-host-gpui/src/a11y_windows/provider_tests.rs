//! What a UI Automation client reads from the COM providers for a password field, a range
//! input's step and a native header, on a live document.

use bake_core::tags::Tag;
use windows::Win32::System::Variant::VT_BSTR;
use windows::Win32::UI::Accessibility::{
    IInvokeProvider, IRangeValueProvider, IRawElementProviderFragment,
    IRawElementProviderFragmentRoot, IRawElementProviderSimple, IValueProvider,
    NavigateDirection_FirstChild, NavigateDirection_NextSibling, UIA_AriaRolePropertyId,
    UIA_HeadingLevelPropertyId, UIA_InvokePatternId, UIA_IsEnabledPropertyId,
    UIA_IsPasswordPropertyId, UIA_NamePropertyId, UIA_PROPERTY_ID, UIA_RangeValuePatternId,
    UIA_ValuePatternId,
};
use windows_core::{BSTR, Interface};

use super::mapping::test_node;
use super::providers::test_root_provider;
use super::tree::FlattenedUiaTree;
use crate::host::BakeDesktopHost;

#[test]
fn invoking_a_provider_releases_the_tree_before_waking_the_window() {
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::task::{Context, Wake, Waker};

    use super::providers::{BakeUiaNodeProvider, WinA11yShared};

    struct Window {
        shared: Arc<WinA11yShared>,
        readable: AtomicBool,
    }
    impl Wake for Window {
        fn wake(self: Arc<Self>) {
            self.readable.store(self.shared.tree.try_lock().is_ok(), Ordering::SeqCst);
        }
    }

    let host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    let shared = Arc::new(WinA11yShared {
        hwnd: 0,
        content_y_offset: 0.0,
        scale_factor: 1.0,
        host_handle: host.host_handle(),
        open_select_key: Arc::new(AtomicU64::new(0)),
        tree: Mutex::new(Arc::new(FlattenedUiaTree::from_root(&test_node(7, "button")))),
    });
    let window = Arc::new(Window {
        shared: shared.clone(),
        readable: AtomicBool::new(false),
    });
    let waker = Waker::from(window.clone());
    let wake = host.wake_signal();
    let mut wait = std::pin::pin!(wake.notified_or(std::future::pending()));
    assert!(wait.as_mut().poll(&mut Context::from_waker(&waker)).is_pending());

    let invoke: IInvokeProvider = BakeUiaNodeProvider { shared, node_key: 7 }.into();
    unsafe { invoke.Invoke().unwrap() };
    assert!(window.readable.load(Ordering::SeqCst));
}

fn providers(host: &BakeDesktopHost) -> IRawElementProviderFragmentRoot {
    let tree = host.a11y_tree().expect("a live tree");
    test_root_provider(FlattenedUiaTree::from_root(&tree), host.host_handle())
}

/// A text property, or the empty string when the provider gives none.
fn text(node: &IRawElementProviderSimple, property: UIA_PROPERTY_ID) -> String {
    let value = unsafe { node.GetPropertyValue(property) }.unwrap();
    unsafe {
        let inner = &value.Anonymous.Anonymous;
        if inner.vt == VT_BSTR {
            inner.Anonymous.bstrVal.to_string()
        } else {
            String::new()
        }
    }
}

fn flag(node: &IRawElementProviderSimple, property: UIA_PROPERTY_ID) -> bool {
    bool::try_from(&unsafe { node.GetPropertyValue(property) }.unwrap()).unwrap()
}

/// Every node under the root, in document order.
fn all_nodes(root: &IRawElementProviderFragmentRoot) -> Vec<IRawElementProviderSimple> {
    fn walk(node: IRawElementProviderFragment, out: &mut Vec<IRawElementProviderSimple>) {
        out.push(node.cast().unwrap());
        let mut child = unsafe { node.Navigate(NavigateDirection_FirstChild) }.ok();
        while let Some(c) = child {
            child = unsafe { c.Navigate(NavigateDirection_NextSibling) }.ok();
            walk(c, out);
        }
    }
    let root: IRawElementProviderFragment = root.cast().unwrap();
    let mut out = Vec::new();
    let mut child = unsafe { root.Navigate(NavigateDirection_FirstChild) }.ok();
    while let Some(c) = child {
        child = unsafe { c.Navigate(NavigateDirection_NextSibling) }.ok();
        walk(c, &mut out);
    }
    out
}

fn named(nodes: &[IRawElementProviderSimple], role: &str, name: &str) -> IRawElementProviderSimple {
    let found: Vec<_> = nodes
        .iter()
        .filter(|n| text(n, UIA_AriaRolePropertyId) == role && text(n, UIA_NamePropertyId) == name)
        .collect();
    assert_eq!(found.len(), 1, "one {role} named {name}");
    found[0].clone()
}

#[test]
fn a_password_field_says_it_is_one_and_never_gives_its_text() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        for (kind, label, value) in [
            ("password", "Password", "hunter2"),
            ("text", "Email", "a@b.c"),
        ] {
            let field = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(field, "type", Some(kind));
            host.doc.set_attr(field, "aria-label", Some(label));
            host.doc.set_attr(field, "value", Some(value));
            host.doc.insert_node(root, field, std::ptr::null_mut());
        }
    }
    host.commit_current();
    let nodes = all_nodes(&providers(&host));

    let password = named(&nodes, "textbox", "Password");
    assert!(flag(&password, UIA_IsPasswordPropertyId));
    let value: IValueProvider = unsafe { password.GetPatternProvider(UIA_ValuePatternId) }
        .unwrap()
        .cast()
        .unwrap();
    let shown = unsafe { value.Value() }.unwrap().to_string();
    assert_eq!(shown, "\u{2022}".repeat(7));
    for node in &nodes {
        assert!(!text(node, UIA_NamePropertyId).contains("hunter2"));
    }

    let email = named(&nodes, "textbox", "Email");
    assert!(!flag(&email, UIA_IsPasswordPropertyId));
    let value: IValueProvider = unsafe { email.GetPatternProvider(UIA_ValuePatternId) }
        .unwrap()
        .cast()
        .unwrap();
    assert_eq!(unsafe { value.Value() }.unwrap().to_string(), "a@b.c");

    // A value set through the pattern is typed into the field, and still not readable.
    let value: IValueProvider = unsafe { password.GetPatternProvider(UIA_ValuePatternId) }
        .unwrap()
        .cast()
        .unwrap();
    unsafe { value.SetValue(&BSTR::from("pw")) }.unwrap();
    host.drain_host_commands();
    let tree = host.a11y_tree().unwrap();
    let field = tree.find_by_role("textbox", Some("Password"))[0];
    assert!(field.secure);
    assert_eq!(field.value, "\u{2022}\u{2022}");
    let typed = unsafe {
        (*host.doc.input.focused)
            .control
            .as_ref()
            .unwrap()
            .value
            .clone()
    };
    assert_eq!(typed, "pw");
}

#[test]
fn a_range_input_reports_its_step_as_the_small_change() {
    let mut host = BakeDesktopHost::new(390.0, 844.0, 1.0);
    unsafe {
        let root = host.doc.root;
        for (label, step) in [
            ("Speed", Some("0.5")),
            ("Volume", None),
            ("Zoom", Some("any")),
        ] {
            let slider = host.doc.create_node(Tag::View);
            host.doc.set_attr(slider, "role", Some("slider"));
            host.doc.set_attr(slider, "aria-label", Some(label));
            host.doc.set_attr(slider, "aria-valuemin", Some("0"));
            host.doc.set_attr(slider, "aria-valuemax", Some("4"));
            host.doc.set_attr(slider, "step", step);
            host.doc.set_attr(slider, "aria-valuenow", Some("2"));
            host.doc.insert_node(root, slider, std::ptr::null_mut());
        }
    }
    host.commit_current();
    let nodes = all_nodes(&providers(&host));
    let range = |name: &str| -> IRangeValueProvider {
        let node = named(&nodes, "slider", name);
        unsafe { node.GetPatternProvider(UIA_RangeValuePatternId) }
            .unwrap()
            .cast()
            .unwrap()
    };
    let read = |r: &IRangeValueProvider| unsafe {
        (
            r.Minimum().unwrap(),
            r.Maximum().unwrap(),
            r.Value().unwrap(),
            r.SmallChange().unwrap(),
            r.LargeChange().unwrap(),
        )
    };
    assert_eq!(read(&range("Speed")), (0.0, 4.0, 2.0, 0.5, 4.0));
    assert_eq!(read(&range("Volume")), (0.0, 4.0, 2.0, 1.0, 4.0));
    assert_eq!(read(&range("Zoom")), (0.0, 4.0, 2.0, 1.0, 4.0));
}

#[test]
fn a_css_header_gives_its_title_as_a_heading_and_its_buttons_invoke() {
    let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
    host.load_stylesheet(
        "body { margin: 0 } \
         .hdr { position: sticky; top: 0; left: 0; right: 0; display: flex; flex-direction: row; align-items: center; min-height: 44px; padding: 10px 16px; box-sizing: border-box; } \
         .title { flex: 1; font-size: 17px; } \
         .item { min-width: 32px; height: 32px; }",
    );
    let js = format!(
        r#"
        var root = __bn.root();
        var header = __bn.create({view});
        __bn.className(header, "hdr");
        __bn.attr(header, "role", "banner");
        var title = __bn.create({text});
        __bn.className(title, "title");
        __bn.attr(title, "role", "heading");
        __bn.attr(title, "aria-level", "1");
        __bn.text(title, "Contacts");
        __bn.insert(header, title, null);
        var star = __bn.create({view});
        __bn.className(star, "item");
        __bn.attr(star, "role", "button");
        __bn.attr(star, "aria-label", "star");
        __bn.handlers(star, {press});
        __bn.insert(header, star, null);
        var add = __bn.create({view});
        __bn.className(add, "item");
        __bn.attr(add, "role", "button");
        __bn.attr(add, "aria-label", "add");
        __bn.attr(add, "aria-disabled", "true");
        __bn.insert(header, add, null);
        __bn.insert(root, header, null);
        var starKey = __bn.key(star);
        globalThis.__bnDispatch = function(key, type) {{
            if (key === starKey && type === "press") {{
                console.log("ev=press:star");
                return 1;
            }}
            return 0;
        }};
        __bn.commit();
        "#,
        view = bake_core::tags::Tag::View as u32,
        text = bake_core::tags::Tag::Text as u32,
        press = bake_core::style_keys::HANDLER_PRESS,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "uia_header.js")
        .expect("eval");
    host.build_scene(400.0, 800.0, 1.0);
    let nodes = all_nodes(&providers(&host));

    let title = named(&nodes, "heading", "Contacts");
    let level =
        i32::try_from(&unsafe { title.GetPropertyValue(UIA_HeadingLevelPropertyId) }.unwrap())
            .unwrap();
    assert_eq!(level, 80051, "HeadingLevel1");
    assert!(!flag(
        &named(&nodes, "button", "add"),
        UIA_IsEnabledPropertyId
    ));

    let star = named(&nodes, "button", "star");
    assert!(flag(&star, UIA_IsEnabledPropertyId));
    let invoke: IInvokeProvider = unsafe { star.GetPatternProvider(UIA_InvokePatternId) }
        .unwrap()
        .cast()
        .unwrap();
    unsafe { invoke.Invoke() }.unwrap();
    let (processed, _) = host.drain_host_commands();
    assert_eq!(processed, 1);
    let events: Vec<&str> = host
        .logs()
        .iter()
        .filter_map(|(_, m)| m.strip_prefix("ev="))
        .collect();
    assert_eq!(events, ["press:star"]);
}
