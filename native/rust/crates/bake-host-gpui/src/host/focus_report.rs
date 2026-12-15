//! The focus the page has heard of. Every focus move reaches the page as `blur` on what had focus
//! and `focus` on what has it now, whoever moved it: a click, Tab, assistive technology, or the
//! page itself (`element.focus()`, `blur()`, a closing dialog handing focus back), as a browser
//! fires them for each.

use bake_core::node::Node;

use crate::text_edit::TextEditState;

use super::BakeDesktopHost;
use super::test_bridge::find_live_node;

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
}

impl<N> Default for FocusReport<N> {
    fn default() -> Self {
        Self { told: None }
    }
}

impl<N: Copy + PartialEq> FocusReport<N> {
    /// `now` has focus: the move the page has not heard of yet, if there is one.
    pub fn update(&mut self, now: Option<N>) -> Option<FocusMove<N>> {
        if self.told == now {
            return None;
        }
        let blurred = std::mem::replace(&mut self.told, now);
        Some(FocusMove {
            blurred,
            focused: now,
        })
    }
}

impl BakeDesktopHost {
    /// Tell the page about a focus move it has not heard of: `blur` (and `change` when the field
    /// was edited) on what lost focus, then `focus` on what has it. Returns whether it told any.
    pub(super) fn report_focus(&mut self) -> bool {
        let now = self.doc.input.focused;
        let Some(moved) = self
            .focus_report
            .update((!now.is_null()).then_some(now as usize))
        else {
            return false;
        };
        // What lost focus is an address remembered from earlier: it is a node only if the
        // document still has it.
        if let Some(remembered) = moved.blurred {
            let prev = unsafe {
                find_live_node(self.doc.root, |n| {
                    std::ptr::eq(n, remembered as *const Node)
                })
            };
            if !prev.is_null() {
                if let Some(ed) = self.text_edits.get_mut(&(prev as usize)) {
                    ed.unmark_text();
                }
                self.commit_field_on_blur(prev);
                if let Some(rt) = &self.runtime {
                    rt.dispatch_event(prev, "blur", 0.0, None);
                }
            }
        }
        // A blur handler may move focus again: the page hears of the focus it ends with.
        if self.doc.input.focused != now {
            self.focus_report = FocusReport::default();
            self.report_focus();
            return true;
        }
        if now.is_null() || unsafe { (*now).removed } {
            self.focused_value_on_entry = None;
            return true;
        }
        if unsafe { Self::is_text_control(now) } {
            let val = unsafe {
                (*now)
                    .control
                    .as_ref()
                    .map(|c| c.value.clone())
                    .unwrap_or_default()
            };
            self.focused_value_on_entry = Some((now as usize, val.clone()));
            self.text_edits
                .entry(now as usize)
                .or_insert_with(|| TextEditState::at_end(&val))
                .clamp_to(&val);
            self.sync_control_selection(now);
        } else {
            self.focused_value_on_entry = None;
        }
        if let Some(rt) = &self.runtime {
            rt.dispatch_event(now, "focus", 0.0, None);
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
            __bn.handlers(next, {press});
            globalThis.__bnDispatch = function(key, type, payload, extra) {{
                if (type === "focus" || type === "blur" || type === "press") console.log("ev=" + type + "@" + names[key]);
                if (type === "press") {{ __bn.focus(zip, false); __bn.commit(); }}
                return 1;
            }};
            __bn.commit();
            "#,
            input = Tag::TextInput as u32,
            button = Tag::Button as u32,
            press = HANDLER_PRESS,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "focus_report.js")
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
}
