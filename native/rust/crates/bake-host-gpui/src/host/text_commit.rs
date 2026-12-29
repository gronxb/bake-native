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
