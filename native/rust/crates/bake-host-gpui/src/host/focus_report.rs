//! Focus that moved without the host: script calls `bn.focus` / `bn.blur` (React Native's
//! `focus()`, `KeyboardController.setFocusTo`, a dialog restoring focus) and core removes a
//! focused node from the tree, all without events. The host remembers the node script was
//! last told has focus and sends the `blur` and `focus` the move owes, as a browser does for
//! `element.focus()`.

use bake_core::doc::Doc;
use bake_core::node::Node;

use super::BakeDesktopHost;

/// The node script was last told has focus, retained so it outlives its removal from the tree
/// until the host has compared it with the current focus.
#[derive(Default)]
pub(super) struct ReportedFocus(usize);

impl ReportedFocus {
    pub(super) fn node(&self) -> *mut Node {
        self.0 as *mut Node
    }

    pub(super) fn set(&mut self, node: *mut Node) {
        if node as usize == self.0 {
            return;
        }
        // SAFETY: both are live nodes of this host's document (or null): `node` is the
        // document's focus and the old one is kept alive by the reference taken here.
        unsafe {
            Doc::retain_node(node);
            Doc::release_node_async(self.node());
        }
        self.0 = node as usize;
    }
}

/// How many times one report follows a focus handler that moves focus again.
const MAX_REPORTS: usize = 4;

impl BakeDesktopHost {
    /// Sends the `blur` and `focus` of a focus change script or core made since the last
    /// report.
    pub(super) fn report_moved_focus(&mut self) {
        for _ in 0..MAX_REPORTS {
            let was = self.reported_focus.node();
            if self.doc.input.focused == was {
                return;
            }
            self.leave_focus(was);
            let now = self.doc.input.focused;
            self.enter_focus(now);
        }
    }
}

#[cfg(test)]
mod tests {
    /// A page with two fields whose `focus` and `blur` are logged as `<a|b>:<type>`.
    fn host_with_two_fields() -> crate::host::BakeDesktopHost {
        use bake_core::tags::Tag;
        let mut host = crate::host::BakeDesktopHost::new(320.0, 480.0, 1.0);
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
            input = Tag::Input as u32,
        );
        host.boot_hermes_and_eval(js.as_bytes(), "focus_report.js")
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
        assert!(host.reported_focus.node().is_null());
    }
}
