//! Universal UI in a desktop root that is smaller than its window and does not start at the window's
//! corner: the controls of a `<Host>` are drawn, pressed, typed in and named, and a `<Picker>` asks for
//! its menu, where the window shows them. macOS and Windows draw these elements with `ui.css`.

use bake_core::custom_view::CUSTOM_TYPE_SELECT;
use bake_core::style::Frame;
use bake_core::style_keys::{HANDLER_POINTER, HANDLER_PRESS};
use bake_core::tags::Tag;
use bake_host_gpui::select_menu::compute_menu_anchor;
use bake_host_gpui::{BakeDesktopHost, TITLEBAR_HEIGHT};

const UI: &str = include_str!("../../../../../packages/core/src/ui/ui.css");
const APP: &str = "body { margin: 0 } .screen { padding: 16px } .gap { gap: 8px }";

/// The root's size. Its window is larger.
const ROOT: (f32, f32) = (320.0, 260.0);
/// `#007aff`, the filled button of `ui.css`.
const BUTTON_BLUE: u32 = 0xFF00_7AFF;

/// The page `<Host><Column><Button/><TextInput/><TextInput/><Picker/></Column></Host>`, with the elements
/// both renderers make of it. Each press on the button moves focus to the next field, as
/// `KeyboardController.setFocusTo('next')` does, and a pointer press reports every control's frame.
fn page(origin: (f32, f32)) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(ROOT.0, ROOT.1, 1.0);
    host.set_root_window_origin(origin.0, origin.1);
    host.load_stylesheet(&format!("{UI}{APP}"));
    let js = format!(
        r#"
        var names = {{}};
        function add(parent, node, name, classes) {{
            __bn.className(node, classes);
            __bn.insert(parent, node, null);
            names[__bn.key(node)] = name;
            return node;
        }}
        function field(parent, name) {{
            var node = add(parent, __bn.create({input}), name, "bake-ui-textinput");
            __bn.attr(node, "aria-label", name);
            return node;
        }}
        var screen = add(__bn.root(), __bn.create({view}), "screen", "screen");
        var ui = add(screen, __bn.create({view}), "host", "bake-ui-host");
        var column = add(ui, __bn.create({view}), "column", "bake-ui-column gap");

        var save = add(column, __bn.create({view}), "save", "bake-ui-button bake-ui-button-filled");
        __bn.attr(save, "role", "button");
        __bn.handlers(save, {button_handlers});
        var label = __bn.create({text});
        __bn.text(label, "Save");
        __bn.insert(save, label, null);

        var fields = [field(column, "Name"), field(column, "City")];

        var picker = add(column, __bn.create({view}), "picker", "bake-ui-picker");
        var menu = add(picker, __bn.createCustom({select}), "Theme", "bake-ui-picker-menu");
        __bn.attr(menu, "aria-label", "Theme");
        __bn.attr(menu, "value", "light");
        __bn.customPayload(menu, JSON.stringify({{
            options: [{{ value: "light", label: "Light" }}, {{ value: "dark", label: "Dark" }}],
            value: "light"
        }}));

        var controls = {{ save: save, Name: fields[0], City: fields[1], Theme: menu }};
        var next = 0;
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (type === "pointerdown") {{
                console.log("pointer=" + extra.clientX + "," + extra.clientY);
                for (var name in controls) {{
                    var f = __bn.measureInWindow(controls[name]);
                    console.log("frame:" + name + "=" + [f.x, f.y, f.width, f.height].join(","));
                }}
            }} else if (type === "press" && names[key] === "save") {{
                console.log("press=" + names[key]);
                __bn.focus(fields[next++], false);
                __bn.commit();
            }} else if (type === "input") {{
                console.log("input=" + names[key]);
            }} else if (type === "change") {{
                console.log("change=" + names[key] + ":" + extra);
            }}
            return 1;
        }};
        __bn.commit();
        "#,
        view = Tag::View as u32,
        text = Tag::Text as u32,
        input = Tag::TextInput as u32,
        select = CUSTOM_TYPE_SELECT,
        button_handlers = HANDLER_PRESS | HANDLER_POINTER,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "universal_ui_offset_root.js")
        .expect("eval");
    host
}

/// The last value logged as `<key>=<value>`.
fn logged(host: &BakeDesktopHost, key: &str) -> Option<String> {
    let prefix = format!("{key}=");
    let last = host.logs().iter().rev();
    last.filter_map(|(_, m)| m.strip_prefix(&prefix))
        .next()
        .map(str::to_owned)
}

fn numbers(text: &str) -> Vec<f32> {
    text.split(',')
        .map(|n| n.parse().expect("a number"))
        .collect()
}

/// The frame JavaScript measures for a control, in the window.
fn window_frame(host: &BakeDesktopHost, name: &str) -> Frame {
    let n = numbers(&logged(host, &format!("frame:{name}")).expect("a measured frame"));
    Frame {
        x: n[0],
        y: n[1],
        w: n[2],
        h: n[3],
    }
}

/// `frame` of the root's own coordinates, in the window.
fn in_window(frame: Frame, origin: (f32, f32)) -> Frame {
    Frame {
        x: frame.x + origin.0,
        y: frame.y + origin.1,
        ..frame
    }
}

#[track_caller]
fn assert_same_place(actual: Frame, expected: Frame, what: &str) {
    let off = [
        actual.x - expected.x,
        actual.y - expected.y,
        actual.w - expected.w,
        actual.h - expected.h,
    ];
    assert!(
        off.iter().all(|d| d.abs() < 0.01),
        "{what}: {actual:?}, not {expected:?}"
    );
}

/// A mouse click at a window point. The window's element takes the root's origin off it.
fn click(host: &mut BakeDesktopHost, window: (f32, f32), origin: (f32, f32)) {
    let (x, y) = (window.0 - origin.0, window.1 - origin.1);
    host.handle_pointer_down(x, y);
    host.handle_pointer_up(x, y);
    host.handle_click(x, y);
}

fn center(frame: Frame) -> (f32, f32) {
    (frame.x + frame.w / 2.0, frame.y + frame.h / 2.0)
}

/// The typed text of the focused field.
fn focused_text(host: &BakeDesktopHost) -> Option<String> {
    host.focused_text_edit_state().map(|(text, _)| text)
}

fn controls_work_at(origin: (f32, f32)) {
    let mut host = page(origin);
    let scene = host.build_scene(ROOT.0, ROOT.1, 1.0);
    let button = scene
        .records
        .iter()
        .find(|r| r.bg_argb == BUTTON_BLUE)
        .expect("the button is drawn")
        .bounds;

    // The press lands on the drawn button, and JavaScript gets window coordinates.
    let point = center(in_window(button, origin));
    click(&mut host, point, origin);
    assert_eq!(logged(&host, "press").as_deref(), Some("save"));
    let pointer = numbers(&logged(&host, "pointer").expect("a pointer event"));
    assert!(
        (pointer[0] - point.0).abs() < 0.01 && (pointer[1] - point.1).abs() < 0.01,
        "{pointer:?}"
    );
    assert_same_place(
        window_frame(&host, "save"),
        in_window(button, origin),
        "the button",
    );

    // Every control is inside the root.
    for name in ["save", "Name", "City", "Theme"] {
        let f = window_frame(&host, name);
        assert!(f.w > 0.0 && f.h > 0.0, "{name} has a size: {f:?}");
        assert!(
            f.x >= origin.0 && f.x + f.w <= origin.0 + ROOT.0,
            "{name}: {f:?}"
        );
        assert!(
            f.y >= origin.1 && f.y + f.h <= origin.1 + ROOT.1,
            "{name}: {f:?}"
        );
    }

    // The press moved focus to the first field, the next one moves it on; typing reaches each.
    assert!(host.focused_is_text_input());
    host.insert_text_at_cursor("Kim");
    assert_eq!(logged(&host, "input").as_deref(), Some("Name"));
    click(&mut host, point, origin);
    host.insert_text_at_cursor("Seoul");
    assert_eq!(logged(&host, "input").as_deref(), Some("City"));
    assert_eq!(focused_text(&host).as_deref(), Some("Seoul"));

    // So does a click at the place JavaScript measures.
    let name = center(window_frame(&host, "Name"));
    click(&mut host, name, origin);
    assert_eq!(focused_text(&host).as_deref(), Some("Kim"));

    // Screen readers get the same names and places.
    let tree = host
        .a11y_tree_in_window(origin.1)
        .expect("an accessibility tree");
    for (role, label, measured) in [
        ("button", "Save", "save"),
        ("textbox", "Name", "Name"),
        ("textbox", "City", "City"),
        ("combobox", "Theme", "Theme"),
    ] {
        let found = tree.find_by_role(role, Some(label));
        assert_eq!(found.len(), 1, "one {role} named {label}");
        assert_same_place(
            in_window(found[0].frame, origin),
            window_frame(&host, measured),
            label,
        );
    }

    // The picker asks for its menu at its own place, and the choice reaches JavaScript.
    let picker = window_frame(&host, "Theme");
    click(&mut host, center(picker), origin);
    let menu = host
        .take_pending_select_menu()
        .expect("the click asks for the menu");
    assert_same_place(in_window(menu.frame, origin), picker, "the menu's control");
    let labels: Vec<&str> = menu.options.iter().map(|o| o.label.as_str()).collect();
    assert_eq!(labels, ["Light", "Dark"]);
    assert!(host.commit_select_menu_selection(
        menu.node_key,
        menu.layout_id,
        menu.document_epoch,
        "dark",
        "Dark"
    ));
    assert_eq!(logged(&host, "change").as_deref(), Some("Theme:dark"));
}

#[test]
fn universal_controls_work_in_a_root_away_from_the_window_corner() {
    controls_work_at((24.0, 186.0));
}

#[test]
fn universal_controls_work_below_the_title_bar() {
    controls_work_at((0.0, TITLEBAR_HEIGHT));
}

#[test]
fn a_picker_menu_opens_under_its_control_below_the_title_bar() {
    let origin = (0.0, TITLEBAR_HEIGHT);
    let mut host = page(origin);
    let scene = host.build_scene(ROOT.0, ROOT.1, 1.0);
    let button = scene
        .records
        .iter()
        .find(|r| r.bg_argb == BUTTON_BLUE)
        .expect("the button is drawn");
    let point = center(in_window(button.bounds, origin));
    click(&mut host, point, origin);
    let picker = window_frame(&host, "Theme");
    click(&mut host, center(picker), origin);
    let menu = host
        .take_pending_select_menu()
        .expect("the click asks for the menu");

    // A window whose content starts at (100, 50) on a screen of two pixels per unit.
    let anchor = compute_menu_anchor(menu.frame, origin.1, 2.0, (100, 50));
    let px = |v: f32| (f64::from(v) * 2.0).round() as i32;
    assert_eq!(
        (anchor.exclude_left, anchor.exclude_top),
        (100 + px(picker.x), 50 + px(picker.y))
    );
    assert_eq!(
        (anchor.x, anchor.y),
        (anchor.exclude_left, anchor.exclude_top + px(picker.h))
    );
}
