//! The focus the page has heard of. Every focus move reaches the page as `blur` on what had focus
//! and `focus` on what has it now, whoever moved it: a click, Tab, assistive technology, or the
//! page itself (`element.focus()`, `blur()`, `KeyboardController.setFocusTo`, a closing dialog
//! handing focus back), as a browser fires them for each. Script and core move focus without
//! events (`bn.focus`, `bn.blur`, a focused node leaving the tree), so the host remembers the node
//! it last reported and sends what a move owes before each host move and after each commit.

use bake_core::controls::ControlKind;
use bake_core::doc::Doc;
use bake_core::node::Node;

use crate::text_edit::TextEditState;

use super::BakeDesktopHost;

/// What the page must hear about a focus move. `N` names a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FocusMove<N> {
    /// What lost focus (gets `blur`).
    pub blurred: Option<N>,
    /// What has focus now (gets `focus`).
    pub focused: Option<N>,
}

/// The node the page was last told has focus.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FocusReport<N> {
    told: Option<N>,
    /// What Space went down on. Its key up presses it, unless focus leaves before that.
    space_down: Option<N>,
}

impl<N> Default for FocusReport<N> {
    fn default() -> Self {
        Self {
            told: None,
            space_down: None,
        }
    }
}

impl<N: Copy + PartialEq> FocusReport<N> {
    /// The node the page was last told has focus.
    #[cfg(test)]
    pub fn told(&self) -> Option<N> {
        self.told
    }

    /// Space went down on `node`, which has focus.
    pub fn hold_space(&mut self, node: N) {
        self.space_down = Some(node);
    }

    /// Space went up, or another press came first: what it was held on.
    pub fn release_space(&mut self) -> Option<N> {
        self.space_down.take()
    }

    /// `now` has focus: the move the page has not heard of yet, if there is one.
    pub fn update(&mut self, now: Option<N>) -> Option<FocusMove<N>> {
        if self.told == now {
            return None;
        }
        self.space_down = self.space_down.filter(|&node| Some(node) == now);
        let blurred = std::mem::replace(&mut self.told, now);
        Some(FocusMove {
            blurred,
            focused: now,
        })
    }
}

/// How many moves one report follows when focus handlers keep moving focus.
const MAX_REPORTS: usize = 4;

impl BakeDesktopHost {
    /// Tell the page about the focus moves it has not heard of: `blur` (and `change` when the
    /// field was edited) on what lost focus, then `focus` on what has it. A handler that moves
    /// focus again is followed, up to [`MAX_REPORTS`] moves. Returns whether it told any.
    ///
    /// The report holds a reference on the node it names, so a node that left the tree while
    /// focused can still be read: it gets no `blur`, and is forgotten.
    pub(super) fn report_focus(&mut self) -> bool {
        let mut told = false;
        for _ in 0..MAX_REPORTS {
            let now = self.doc.input.focused;
            let Some(moved) = self
                .focus_report
                .update((!now.is_null()).then_some(now as usize))
            else {
                break;
            };
            told = true;
            // SAFETY: `now` is the document's focus, a live node (or null).
            unsafe { Doc::retain_node(now) };
            if let Some(prev) = moved.blurred {
                let prev = prev as *mut Node;
                self.leave_focus(prev);
                // SAFETY: the report took this reference when it named `prev`.
                unsafe { Doc::release_node_async(prev) };
            }
            if self.doc.input.focused == now {
                self.enter_focus(now);
            } else {
                // A blur handler moved focus on: `now` never had it as far as the page knows,
                // and the next round reports where focus went.
                self.forget_focus_report();
            }
        }
        told
    }

    /// Forget the node the page was told has focus, without telling it anything.
    pub(super) fn forget_focus_report(&mut self) {
        if let Some(FocusMove {
            blurred: Some(node),
            ..
        }) = self.focus_report.update(None)
        {
            // SAFETY: the report took this reference when it named the node.
            unsafe { Doc::release_node_async(node as *mut Node) };
        }
    }

    /// `prev` loses focus: its composition ends, an edit is committed with `change`, and it gets
    /// `blur` unless it has left the tree.
    fn leave_focus(&mut self, prev: *mut Node) {
        if prev.is_null() || unsafe { (*prev).removed } {
            return;
        }
        let id = unsafe { u64::from((*prev).layout_id) };
        if let Some(ed) = self.text_edits.get_mut(&id) {
            ed.unmark_text();
            let control = unsafe { (*prev).control.as_ref() };
            ed.view.blurred(control.is_some_and(|c| c.kind == ControlKind::TextArea));
        }
        self.commit_field_on_blur(prev);
        let Some(prev) = self.live_node(id) else { return };
        if let Some(rt) = &self.runtime {
            rt.dispatch_event(prev, "blur", 0.0, None);
        }
    }

    /// `next`, the document's focus now, gets `focus`; a text field also gets the caret and the
    /// value its `change` is measured from.
    fn enter_focus(&mut self, next: *mut Node) {
        if next.is_null() || unsafe { (*next).removed } {
            self.focused_value_on_entry = None;
            return;
        }
        if unsafe { Self::is_text_control(next) } {
            let val = unsafe {
                (*next)
                    .control
                    .as_ref()
                    .map(|c| c.value.clone())
                    .unwrap_or_default()
            };
            let id = unsafe { u64::from((*next).layout_id) };
            self.focused_value_on_entry = Some((id, val.clone()));
            self.text_edits
                .entry(id)
                .or_insert_with(|| TextEditState::at_end(&val))
                .clamp_to(&val);
            self.sync_control_selection(next);
        } else {
            self.focused_value_on_entry = None;
        }
        if let Some(rt) = &self.runtime {
            rt.dispatch_event(next, "focus", 0.0, None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_focus_move_ends_the_hold_of_space() {
        let mut report = FocusReport::default();
        report.update(Some(1));
        report.hold_space(1);
        report.update(Some(1));
        assert_eq!(report.release_space(), Some(1));
        assert_eq!(report.release_space(), None);

        report.hold_space(1);
        report.update(Some(2));
        report.update(Some(1));
        assert_eq!(report.release_space(), None, "away and back");

        // The page moved focus to 2 and has not heard of it when the key goes down there.
        report.hold_space(2);
        report.update(Some(2));
        assert_eq!(report.release_space(), Some(2));
    }

    #[test]
    fn each_move_is_told_once_with_what_lost_focus() {
        let mut report = FocusReport::default();
        assert_eq!(report.update(None), None);
        assert_eq!(
            report.update(Some("city")),
            Some(FocusMove {
                blurred: None,
                focused: Some("city")
            })
        );
        assert_eq!(report.update(Some("city")), None);
        assert_eq!(report.told(), Some("city"));
        assert_eq!(
            report.update(Some("zip")),
            Some(FocusMove {
                blurred: Some("city"),
                focused: Some("zip")
            })
        );
        assert_eq!(
            report.update(None),
            Some(FocusMove {
                blurred: Some("zip"),
                focused: None
            })
        );
        assert_eq!(report.update(None), None);
        assert_eq!(report.told(), None);
    }
}

#[cfg(test)]
mod host_tests {
    use bake_core::style_keys::HANDLER_PRESS;
    use bake_core::tags::Tag;

    use crate::host::BakeDesktopHost;

    /// Two fields and a Next button that moves focus to the second field itself, as
    /// `KeyboardController.setFocusTo('next')` does. Focus events are logged as `<type>@<id>`.
    fn host_with_form() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        host.load_stylesheet(
            "body { margin: 0 } .f { display: block; width: 200px; height: 40px }",
        );
        let js = format!(
            r#"
            var root = __bn.root();
            var names = {{}};
            function make(tag, id) {{
                var n = __bn.create(tag);
                __bn.className(n, "f");
                __bn.insert(root, n, null);
                names[__bn.key(n)] = id;
                return n;
            }}
            var city = make({input}, "city");
            var zip = make({input}, "zip");
            var next = make({button}, "next");
            __bn.attr(next, "role", "button");
            __bn.handlers(next, {press} | {stands_for_button});
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "focus" || type === "blur" || type === "press") console.log("ev=" + type + "@" + names[key]);
                if (type === "press") {{ __bn.focus(zip); __bn.commit(); }}
                return 1;
            }};
            __bn.commit();
            "#,
            input = Tag::TextInput as u32,
            button = Tag::View as u32,
            press = HANDLER_PRESS,
            stands_for_button = bake_core::style_keys::HANDLER_BUTTON,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "focus_report.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    /// A page with two fields whose `focus`, `blur` and `input` are logged as `<a|b>:<type>`.
    fn host_with_two_fields() -> BakeDesktopHost {
        let mut host = BakeDesktopHost::new(320.0, 480.0, 1.0);
        let js = format!(
            r#"
            var root = __bn.root();
            var a = __bn.create({input});
            __bn.insert(root, a, null);
            var b = __bn.create({input});
            __bn.insert(root, b, null);
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type !== "focus" && type !== "blur" && type !== "input") return 0;
                console.log("ev=" + (key === __bn.key(a) ? "a" : "b") + ":" + type);
                return 1;
            }};
            __bn.commit();
            "#,
            input = Tag::TextInput as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "focus_report_fields.js")
            .expect("eval");
        host.build_scene(320.0, 480.0, 1.0);
        host
    }

    fn take(host: &BakeDesktopHost, seen: &mut usize) -> String {
        let logs = host.logs();
        let out: Vec<&str> = logs[*seen..]
            .iter()
            .filter_map(|(_, m)| m.strip_prefix("ev="))
            .collect();
        *seen = logs.len();
        out.join(",")
    }

    #[test]
    fn focus_the_page_moves_itself_reaches_its_handlers() {
        let mut host = host_with_form();
        let mut seen = host.logs().len();
        host.handle_click(20.0, 20.0);
        assert_eq!(take(&host, &mut seen), "focus@city");
        // The button takes focus, and its press moves focus on to the second field.
        host.handle_click(20.0, 100.0);
        assert_eq!(
            take(&host, &mut seen),
            "blur@city,focus@next,press@next,blur@next,focus@zip"
        );
        // Nothing moved since: nothing more to hear.
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "");
    }

    #[test]
    fn focus_moved_by_script_is_reported_with_blur_and_focus_once() {
        let mut host = host_with_two_fields();
        let mut seen = host.logs().len();
        let (a, b) = unsafe {
            let children = &(*host.doc.root).children;
            (children[0], children[1])
        };

        // What `bn.focus` does: core moves focus and sends nothing.
        unsafe { host.doc.focus_node(a, false) };
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "a:focus");
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "", "a move is reported once");

        unsafe { host.doc.focus_node(b, false) };
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "a:blur,b:focus");

        // A field focused by script takes typing like one focused by a click.
        host.insert_text_at_cursor("x");
        assert_eq!(take(&host, &mut seen), "b:input");

        // A host move after a script move blurs the field script focused, not the old one.
        unsafe { host.doc.focus_node(a, false) };
        host.set_focus_with_events(b, false);
        assert_eq!(take(&host, &mut seen), "b:blur,a:focus,a:blur,b:focus");

        // What `bn.blur` does.
        unsafe { host.doc.focus_node(std::ptr::null_mut(), false) };
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "b:blur");
    }

    #[test]
    fn a_focused_node_leaving_the_tree_sends_nothing_and_is_forgotten() {
        let mut host = host_with_two_fields();
        let a = unsafe { (&(*host.doc.root).children)[0] };
        host.set_focus_with_events(a, false);
        unsafe { host.doc.remove_node(host.doc.root, a) };
        let mut seen = host.logs().len();
        host.commit_current();
        assert_eq!(take(&host, &mut seen), "");
        assert_eq!(host.focus_report.told(), None);
    }
}
