//! A value the app sets while a syllable is open ends the syllable (#771). The expected text is what a controlled
//! React field shows in Chromium for the same keys. The keys are the calls an OS keyboard makes through GPUI.
use super::*;

/// A controlled field that sends every edit back as its value. `late` arrives outside a key, as from a timer.
fn field(late: &str) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 2.0);
    let js = format!(
        r#"
        var input = __bn.create({input});
        __bn.style(input, {w}, 200, 0);
        __bn.style(input, {h}, 36, 0);
        __bn.attr(input, "value", "");
        __bn.insert(__bn.root(), input, null);
        __bn.commit();
        var inputKey = __bn.key(input);
        globalThis.__bnDispatch = function(key, type, payload, extra) {{
            if (key !== inputKey) return 0;
            if (type === "compositionstart" || type === "compositionend") console.log(type);
            if (type === "input") {{
                __bn.attr(input, "value", extra);
                __bn.commit();
            }}
            return 1;
        }};
        globalThis.__bnHostEvent = function(name) {{
            if (name !== "__bakeVisibility") return;
            console.log("late value");
            __bn.attr(input, "value", "{late}");
            __bn.commit();
        }};
        "#,
        input = Tag::TextInput as u32,
        w = StyleKey::Width as u32,
        h = StyleKey::Height as u32,
    );
    host.boot_hermes_and_eval(js.as_bytes(), "composed-text.js")
        .expect("eval the field");
    let _ = host.build_scene(400.0, 300.0, 2.0);
    host.handle_click(50.0, 18.0);
    assert!(host.focused_is_text_input(), "the click focuses the field");
    host
}

/// The keyboard replaces the open syllable, or starts one at the caret.
fn compose(host: &mut BakeDesktopHost, syllable: &str) {
    assert!(host.ime_replace_and_mark_text_in_range(None, syllable, Some(1..1)));
}

/// The app's value arrives between two keys.
fn set_late_value(host: &mut BakeDesktopHost) {
    host.set_visibility(false);
    let arrived = host
        .logs()
        .iter()
        .filter(|(_, m)| m == "late value")
        .count();
    assert_eq!(arrived, 1, "the late value arrives once");
}

fn text(host: &BakeDesktopHost) -> String {
    host.focused_text_edit_state()
        .expect("the field has focus")
        .0
}

fn events(host: &BakeDesktopHost) -> Vec<String> {
    let told = ["compositionstart", "compositionend", "late value"];
    host.logs()
        .iter()
        .filter(|(_, m)| told.contains(&m.as_str()))
        .map(|(_, m)| m.clone())
        .collect()
}

#[test]
fn a_late_value_of_the_same_length_ends_the_open_syllable() {
    let mut host = field("ㅎ");
    compose(&mut host, "ㅎ");
    compose(&mut host, "하");
    set_late_value(&mut host);
    assert_eq!(text(&host), "ㅎ");
    compose(&mut host, "한");
    assert_eq!(
        text(&host),
        "ㅎ한",
        "the next key must not replace the app's value"
    );
    assert_eq!(
        events(&host),
        ["compositionstart", "late value", "compositionstart"]
    );
}

#[test]
fn a_late_value_ends_the_open_second_syllable() {
    let mut host = field("한ㄱ");
    compose(&mut host, "한");
    assert!(host.ime_replace_text_in_range(None, "한"));
    compose(&mut host, "ㄱ");
    compose(&mut host, "그");
    set_late_value(&mut host);
    assert_eq!(text(&host), "한ㄱ");
    compose(&mut host, "글");
    assert_eq!(
        text(&host),
        "한ㄱ글",
        "the next key must not replace the app's value"
    );
}

#[test]
fn a_late_clear_does_not_bring_the_syllable_back() {
    let mut host = field("");
    compose(&mut host, "한");
    set_late_value(&mut host);
    assert_eq!(text(&host), "");
    compose(&mut host, "ㄱ");
    assert_eq!(text(&host), "ㄱ");
}

#[test]
fn a_late_value_equal_to_the_text_keeps_the_syllable_open() {
    let mut host = field("하");
    compose(&mut host, "하");
    set_late_value(&mut host);
    compose(&mut host, "한");
    assert_eq!(text(&host), "한");
    assert_eq!(events(&host), ["compositionstart", "late value"]);
}

#[test]
fn an_end_from_the_keyboard_is_told_only_while_the_syllable_is_open() {
    let mut host = field("ㅎ");
    compose(&mut host, "하");
    set_late_value(&mut host);
    assert!(host.ime_marked_text_range().is_none());
    assert!(
        !host.ime_unmark_text(),
        "the app's value has already ended it"
    );
    compose(&mut host, "가");
    assert!(host.ime_unmark_text(), "the user ends this one");
    assert_eq!(text(&host), "ㅎ가");
    assert_eq!(
        events(&host),
        [
            "compositionstart",
            "late value",
            "compositionstart",
            "compositionend"
        ]
    );
}
