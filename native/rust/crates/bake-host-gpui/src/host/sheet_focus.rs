//! Focus around a presented sheet. A sheet takes the user away from what they were doing, so
//! when it closes with focus still in it, focus goes back to what had it when the sheet opened,
//! as it does when a web page closes a modal dialog.

use bake_core::node::Node;

use super::BakeDesktopHost;
use super::test_bridge::find_live_node;
use crate::scene::find_open_sheet_node;

/// The sheet the host presents and what had focus when it opened, kept between commits. `N`
/// names a node.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SheetFocus<N> {
    presented: Option<N>,
    opener: Option<N>,
}

impl<N> Default for SheetFocus<N> {
    fn default() -> Self {
        Self {
            presented: None,
            opener: None,
        }
    }
}

/// A sheet that has just closed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClosedSheet<N> {
    pub sheet: N,
    /// What had focus when the sheet opened, if anything had.
    pub opener: Option<N>,
}

impl<N: Copy + PartialEq> SheetFocus<N> {
    /// What the document shows after a commit: the sheet `presented` now, and the node `focused`
    /// now. Returns the sheet that closed since the last commit, if one did.
    ///
    /// A sheet that takes the place of another keeps the first one's opener: that is where the
    /// user was before any sheet.
    pub fn after_commit(
        &mut self,
        presented: Option<N>,
        focused: Option<N>,
    ) -> Option<ClosedSheet<N>> {
        match (self.presented, presented) {
            (None, Some(_)) => {
                self.presented = presented;
                self.opener = focused;
                None
            }
            (Some(sheet), None) => {
                self.presented = None;
                Some(ClosedSheet {
                    sheet,
                    opener: self.opener.take(),
                })
            }
            _ => {
                self.presented = presented;
                None
            }
        }
    }
}

/// Whether `node` is in the document's tree and shown.
unsafe fn is_shown(node: *const Node) -> bool {
    let mut cur = node;
    while !cur.is_null() {
        if (*cur).removed || (*cur).computed.is_hidden() {
            return false;
        }
        if (*cur).is_root {
            return true;
        }
        cur = (*cur).parent;
    }
    false
}

unsafe fn is_inside(mut node: *const Node, ancestor: *const Node) -> bool {
    while !node.is_null() {
        if node == ancestor {
            return true;
        }
        node = (*node).parent;
    }
    false
}

impl BakeDesktopHost {
    /// Run after a commit. When a sheet has just closed and focus is nowhere the user can see
    /// (still in the sheet, or on nothing), focus returns to what had it when the sheet opened.
    /// Focus the page moved elsewhere itself stays there. Returns whether focus moved.
    pub(super) fn return_focus_after_sheet(&mut self) -> bool {
        let presented = unsafe { find_open_sheet_node(&self.doc) }.map(|n| n as usize);
        let focused = self.doc.input.focused;
        let Some(closed) = self
            .sheet_focus
            .after_commit(presented, (!focused.is_null()).then_some(focused as usize))
        else {
            return false;
        };
        // The opener is an address remembered from an earlier commit: it is a node only if the
        // document still has it.
        let Some(remembered) = closed.opener else {
            return false;
        };
        let opener = unsafe {
            find_live_node(self.doc.root, |n| {
                std::ptr::eq(n, remembered as *const Node)
            })
        };
        if opener.is_null() {
            return false;
        }
        let focus_is_lost = focused.is_null()
            || unsafe { !is_shown(focused) || is_inside(focused, closed.sheet as *const Node) };
        if !focus_is_lost || opener == focused || unsafe { !is_shown(opener) } {
            return false;
        }
        let visible = self.doc.shows_script_focus();
        self.set_focus_with_events(opener, visible);
        true
    }
}

#[cfg(test)]
mod tests {
    use bake_core::tags::Tag;

    use super::*;

    #[test]
    fn a_closed_sheet_names_what_had_focus_when_it_opened() {
        let mut focus = SheetFocus::default();
        assert_eq!(focus.after_commit(None, Some("edit")), None);
        assert_eq!(focus.after_commit(Some("sheet"), Some("edit")), None);
        // Focus moves about in the sheet while it is open.
        assert_eq!(focus.after_commit(Some("sheet"), Some("field")), None);
        assert_eq!(
            focus.after_commit(None, Some("done")),
            Some(ClosedSheet {
                sheet: "sheet",
                opener: Some("edit")
            })
        );
        // It closed once.
        assert_eq!(focus.after_commit(None, Some("edit")), None);
    }

    #[test]
    fn a_sheet_opened_with_nothing_focused_has_no_opener() {
        let mut focus = SheetFocus::default();
        assert_eq!(focus.after_commit(Some("sheet"), None), None);
        assert_eq!(
            focus.after_commit(None, Some("field")),
            Some(ClosedSheet {
                sheet: "sheet",
                opener: None
            })
        );
    }

    #[test]
    fn a_sheet_that_replaces_another_keeps_the_first_opener() {
        let mut focus = SheetFocus::default();
        focus.after_commit(Some("first"), Some("edit"));
        assert_eq!(focus.after_commit(Some("second"), Some("field")), None);
        assert_eq!(
            focus.after_commit(None, Some("field")),
            Some(ClosedSheet {
                sheet: "second",
                opener: Some("edit")
            })
        );
    }

    struct Page {
        host: BakeDesktopHost,
        edit: *mut Node,
        other: *mut Node,
        sheet: *mut Node,
        field: *mut Node,
    }

    /// Two buttons on the page, and a closed sheet with a field in it.
    fn page() -> Page {
        let mut host = BakeDesktopHost::new(400.0, 800.0, 1.0);
        unsafe {
            let root = host.doc.root;
            let edit = host.doc.create_node(Tag::View);
            host.doc.set_attr(edit, "role", Some("button"));
            let other = host.doc.create_node(Tag::View);
            host.doc.set_attr(other, "role", Some("button"));
            let sheet = host.doc.create_node(Tag::Modal);
            let field = host.doc.create_node(Tag::TextInput);
            host.doc.set_attr(field, "type", Some("text"));
            host.doc.insert_node(sheet, field, std::ptr::null_mut());
            for node in [edit, other, sheet] {
                host.doc.insert_node(root, node, std::ptr::null_mut());
            }
            host.commit_current();
            Page {
                host,
                edit,
                other,
                sheet,
                field,
            }
        }
    }

    impl Page {
        fn set_open(&mut self, open: bool) {
            unsafe {
                self.host
                    .doc
                    .set_attr(self.sheet, "open", open.then_some(""))
            };
            self.host.commit_current();
        }

        fn focus(&mut self, node: *mut Node) {
            self.host.set_focus_with_events(node, false);
            self.host.commit_current();
        }

        fn focused(&self) -> *mut Node {
            self.host.doc.input.focused
        }
    }

    #[test]
    fn closing_a_sheet_with_focus_in_it_returns_focus_to_what_opened_it() {
        let mut page = page();
        page.focus(page.edit);
        page.set_open(true);
        assert_eq!(page.focused(), page.edit, "opening moves no focus");
        page.focus(page.field);

        page.set_open(false);
        assert_eq!(page.focused(), page.edit);
    }

    #[test]
    fn closing_a_sheet_leaves_focus_the_page_put_elsewhere() {
        let mut page = page();
        page.focus(page.edit);
        page.set_open(true);
        page.focus(page.field);

        // The page moves focus to another control as it closes the sheet.
        page.host.set_focus_with_events(page.other, false);
        page.set_open(false);
        assert_eq!(page.focused(), page.other);
    }

    #[test]
    fn a_sheet_whose_opener_is_gone_returns_focus_nowhere() {
        let mut page = page();
        page.focus(page.edit);
        page.set_open(true);
        page.focus(page.field);

        unsafe { page.host.doc.remove_node(page.host.doc.root, page.edit) };
        page.set_open(false);
        assert_ne!(page.focused(), page.edit);
    }
}
