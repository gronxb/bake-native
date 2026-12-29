//! When a text field sends `change`.
//!
//! As in a browser and on the mobile hosts, `change` tells the app the user committed an edit:
//! on Return in a single-line field and when focus leaves the field, and only when the value is
//! not the one the field last committed (what it held when it took focus, or its last `change`).
//! `input` is the event for every keystroke.

/// The focused field (its generational layout ID) and the value it last committed.
pub(super) type CommittedValue = Option<(u64, String)>;

/// Commit `current` as the value of the field `node`. Returns the value `change` carries when
/// the commit changes the field's committed value, and remembers it so the same value is not
/// reported twice. A field other than the one `committed` tracks commits nothing.
pub(super) fn commit_value(
    committed: &mut CommittedValue,
    node: u64,
    current: &str,
) -> Option<String> {
    match committed {
        Some((tracked, value)) if *tracked == node && value != current => {
            current.clone_into(value);
            Some(current.to_owned())
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_commit_reports_an_edited_value_once() {
        let mut committed = Some((7, String::new()));
        assert_eq!(
            commit_value(&mut committed, 7, "abc"),
            Some("abc".to_owned())
        );
        // Return again, or the blur that follows, with nothing typed in between.
        assert_eq!(commit_value(&mut committed, 7, "abc"), None);
        assert_eq!(
            commit_value(&mut committed, 7, "abcd"),
            Some("abcd".to_owned())
        );
        // Back to an earlier value is an edit too.
        assert_eq!(
            commit_value(&mut committed, 7, "abc"),
            Some("abc".to_owned())
        );
        assert_eq!(committed, Some((7, "abc".to_owned())));
    }

    #[test]
    fn an_unedited_field_and_an_untracked_one_commit_nothing() {
        let mut committed = Some((7, "abc".to_owned()));
        assert_eq!(commit_value(&mut committed, 7, "abc"), None);
        assert_eq!(commit_value(&mut committed, 8, "other"), None);
        assert_eq!(
            committed,
            Some((7, "abc".to_owned())),
            "another field leaves the tracked one alone"
        );
        assert_eq!(commit_value(&mut None, 7, "abc"), None);
    }

    /// A page with a single-line field and a textarea, logging the events of each as
    /// `<field|area>:<type>:<value>`.
    fn host_with_fields() -> crate::host::BakeDesktopHost {
        host_with_keydown("")
    }

    fn host_with_keydown(keydown: &str) -> crate::host::BakeDesktopHost {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(320.0, 480.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var field = __bn.create({input});
            __bn.attr(field, "type", "text");
            __bn.insert(root, field, null);
            var area = __bn.create({textarea});
            __bn.attr(area, "multiline", "true");
            __bn.insert(root, area, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                {keydown}
                if (type !== "change" && type !== "submit" && type !== "input") return 0;
                console.log("ev=" + (key === __bn.key(field) ? "field" : "area") + ":" + type + ":" + extra);
                return 1;
            }};
            __bn.commit();
            "#,
            input = Tag::TextInput as u32,
            textarea = Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "text_commit.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn take(host: &crate::host::BakeDesktopHost, seen: &mut usize) -> String {
        let logs = host.logs();
        let out: Vec<&str> = logs[*seen..]
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        *seen = logs.len();
        out.join(",")
    }

    #[test]
    fn observing_enter_keeps_the_line_break_but_prevent_default_cancels_it() {
        let mut host = host_with_keydown(
            r#"if (type === "keydown") {
                console.log("ev=key:" + extra.key + ":" + extra.repeat);
                return extra.ctrlKey ? 3 : 1;
            }"#,
        );
        let area = unsafe { (&(*host.doc.root).children)[1] };
        host.set_focus_with_events(area, false);
        let mut seen = host.logs().len();
        host.handle_key_down("enter", false);
        assert_eq!(take(&host, &mut seen), "key:Enter:false,area:input:\n");
        host.handle_key_down_with_modifiers("enter", false, true, false, false);
        assert_eq!(take(&host, &mut seen), "key:Enter:false");
        host.handle_key_down_with_repeat("enter", false, false, false, false, None, false, true);
        assert_eq!(take(&host, &mut seen), "key:Enter:true,area:input:\n\n");
    }

    #[test]
    fn moving_focus_during_enter_leaves_both_fields_unchanged() {
        let mut host = host_with_keydown(
            r#"if (type === "keydown" && extra.key === "Enter") {
                __bn.focus(field);
                __bn.commit();
                return 1;
            }"#,
        );
        let (field, area) = unsafe {
            let children = &(*host.doc.root).children;
            (children[0], children[1])
        };
        host.set_focus_with_events(area, false);
        let mut seen = host.logs().len();
        host.handle_key_down("enter", false);
        assert_eq!(host.doc.input.focused, field);
        assert_eq!(take(&host, &mut seen), "");
        for node in [field, area] {
            assert!(unsafe { (*node).control.as_ref().unwrap().value.is_empty() });
        }
    }

    #[test]
    fn only_a_listening_root_receives_keys_without_focus() {
        let mut host = host_with_keydown(
            r#"if (type === "keydown" || type === "keyup") {
                console.log("ev=" + type + ":" + (key === __bn.key(root)) + ":" + extra.key);
                return extra.ctrlKey ? 3 : 1;
            }"#,
        );
        let mut seen = host.logs().len();
        assert!(host.doc.input.focused.is_null());
        assert!(!host.handle_key_down("k", false));
        assert!(!host.handle_key_up("k", None));
        assert_eq!(take(&host, &mut seen), "");

        let root = host.doc.root;
        unsafe { (*root).handlers |= bake_core::style_keys::HANDLER_KEY };
        let plain = host.handle_key_down_outcome("k", false, false, false, false, None, false);
        assert!(plain.dirty);
        assert!(!plain.stop_propagation);
        let shortcut = host.handle_key_down_outcome("k", false, true, false, false, None, false);
        assert!(shortcut.stop_propagation);
        assert!(host.handle_key_up("k", None));
        assert_eq!(take(&host, &mut seen), "keydown:true:k,keydown:true:k,keyup:true:k");
        assert!(host.doc.input.focused.is_null());

        let field = unsafe { (&(*root).children)[0] };
        host.set_focus_with_events(field, false);
        host.handle_key_down_with_modifiers("k", false, true, false, false);
        host.handle_key_up("k", None);
        assert_eq!(take(&host, &mut seen), "keydown:false:k,keyup:false:k");
    }

    #[test]
    fn keyup_reports_the_modifiers_still_down_at_release() {
        let mut host = host_with_keydown(
            r#"if (type === "keyup") {
                console.log("ev=" + [extra.code, extra.shiftKey, extra.ctrlKey,
                    extra.altKey, extra.metaKey, extra.repeat].join(":"));
                return 1;
            }"#,
        );
        let area = unsafe { (&(*host.doc.root).children)[1] };
        host.set_focus_with_events(area, false);
        let mut seen = host.logs().len();
        host.handle_key_up_with_modifiers("1", None, true, false, false, true);
        assert_eq!(take(&host, &mut seen), "Digit1:true:false:false:true:false");
        host.handle_key_up_with_modifiers("k", None, false, true, true, false);
        assert_eq!(take(&host, &mut seen), "KeyK:false:true:true:false:false");
        host.handle_key_up("k", None);
        assert_eq!(take(&host, &mut seen), "KeyK:false:false:false:false:false");
    }

    #[test]
    fn text_field_tab_focus_survives_typing_but_not_a_click() {
        use crate::scene::PaintContent;
        use bake_core::controls::ControlKind::{TextArea, TextInput};

        let mut host = host_with_fields();
        let check = |host: &mut crate::host::BakeDesktopHost, expected, ring| {
            let frame = host.build_scene(320.0, 480.0, 1.0);
            let rec = frame.records.iter().find(|r| matches!(r.content,
                PaintContent::Control { kind, focused: true, .. } if kind == expected
            )).expect("focused field with a caret");
            assert!(rec.focus_visible, "text entries always match :focus-visible");
            assert_eq!(matches!(rec.content, PaintContent::Control { tab_focus: true, .. }), ring);
            rec.bounds
        };
        for kind in [TextInput, TextArea] {
            host.handle_key_down("tab", false);
            let bounds = check(&mut host, kind, true);
            host.handle_key_down_with_char("a", false, Some("a"));
            check(&mut host, kind, true);
            host.handle_pointer_down(bounds.x + 4.0, bounds.y + 4.0);
            host.handle_pointer_up(bounds.x + 4.0, bounds.y + 4.0);
            check(&mut host, kind, false);
            host.handle_key_down_with_char("b", false, Some("b"));
            check(&mut host, kind, false);
            assert!(host.focused_text_edit_state().unwrap().0.contains('b'));
        }
        host.handle_key_down("tab", true);
        let field = check(&mut host, TextInput, true);
        host.handle_key_down("tab", false);
        check(&mut host, TextArea, true);
        host.handle_pointer_down(field.x + 4.0, field.y + 4.0);
        host.handle_pointer_up(field.x + 4.0, field.y + 4.0);
        check(&mut host, TextInput, false);
    }

    #[test]
    fn return_in_a_single_line_field_sends_change_then_submit() {
        let mut host = host_with_fields();
        let mut seen = host.logs().len();
        let (field, area) = unsafe {
            let children = &(*host.doc.root).children;
            (children[0], children[1])
        };

        host.set_focus_with_events(field, false);
        host.handle_key_down("enter", false);
        assert_eq!(
            take(&host, &mut seen),
            "field:submit:",
            "nothing typed: no change"
        );

        host.insert_text_at_cursor("abc");
        assert_eq!(
            take(&host, &mut seen),
            "field:input:abc",
            "typing is input, not change"
        );
        host.handle_key_down("enter", false);
        assert_eq!(take(&host, &mut seen), "field:change:abc,field:submit:abc");
        // Return again with nothing typed, then focus leaving: the value is already committed.
        host.handle_key_down("enter", false);
        host.set_focus_with_events(area, false);
        assert_eq!(take(&host, &mut seen), "field:submit:abc");

        // An edit that is not followed by Return is committed when focus leaves.
        host.set_focus_with_events(field, false);
        host.insert_text_at_cursor("d");
        host.set_focus_with_events(area, false);
        assert_eq!(take(&host, &mut seen), "field:input:abcd,field:change:abcd");

        // Return in a textarea is a line break: an edit, not a commit.
        host.insert_text_at_cursor("x");
        host.handle_key_down("enter", false);
        assert_eq!(take(&host, &mut seen), "area:input:x,area:input:x\n");
        host.set_focus_with_events(std::ptr::null_mut(), false);
        assert_eq!(take(&host, &mut seen), "area:change:x\n");
    }
}
