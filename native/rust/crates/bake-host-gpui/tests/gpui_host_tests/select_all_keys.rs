//! A measurement for #747, not for merging: where Up and Down put the caret after a select-all.
//! Chromium 159: Up gives 0 on macOS and 20 on Windows. Down gives 27 on both.
use super::*;

#[test]
fn up_and_down_after_select_all() {
    let mac = cfg!(target_os = "macos");
    let mut stops = Vec::new();
    for name in ["ArrowUp", "ArrowDown"] {
        let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
        let js = format!(
            r#"
            var input = __bn.create({input});
            __bn.style(input, {w}, 120, 0);
            __bn.style(input, {h}, 120, 0);
            __bn.attr(input, "multiline", "true");
            __bn.attr(input, "value", "abcdef\nabcdef\nabcdef\nabcdef");
            __bn.insert(__bn.root(), input, null);
            __bn.commit();
            globalThis.__bnDispatch = function() {{ return 0; }};
            "#,
            input = Tag::TextInput as u32,
            w = StyleKey::Width as u32,
            h = StyleKey::Height as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "select-all-keys.js").expect("eval");
        let _ = host.build_scene(400.0, 300.0, 2.0);
        host.handle_click(10.0, 10.0);
        let cursor = |host: &BakeDesktopHost| host.focused_text_edit_state().expect("focus").1.cursor;
        for step in ["Home", "ArrowRight"] {
            assert!(host.handle_key_down(step, false));
        }
        let start = cursor(&host);
        assert!(host.handle_key_down("ArrowDown", false));
        let down = cursor(&host);
        assert!(host.handle_key_down_with_modifiers("a", false, !mac, false, mac));
        let all = host.ime_selected_text_range().expect("focus").0;
        assert!(host.handle_key_down(name, false));
        println!("MEASURED {} start {start} down {down} all {all:?} {name} {}", std::env::consts::OS, cursor(&host));
        assert_eq!((start, down, all), (1, 8, 0..27), "the case itself");
        stops.push(cursor(&host));
    }
    assert_eq!(stops, [if mac { 0 } else { 20 }, 27], "Up and Down as in Chromium on this system");
}
