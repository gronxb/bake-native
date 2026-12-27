//! The parts of one commit come one after the other. Where the list goes is decided once, after the last one.
use super::{GpuiVirtualListState, ListEdges};
use bake_core::list_goal::Request;

/// A commit that comes in, from [`GpuiVirtualListState::begin_commit`] on. Its box, edges, heights, rows and flags come one
/// after the other, and only all of them say where the content ends. Until `sync_config_with_viewport` has the last ones,
/// nothing limits the offset, no scroll goes on and no slot gets a row.
#[derive(Debug, Clone, Copy, Default)]
pub(super) struct OpenCommit {
    /// Where the content ended before it.
    pub(super) end: f32,
    /// The box or the edges are new.
    pub(super) new_view: bool,
    /// The rows of the commit put the list at its end.
    pub(super) to_end: bool,
    /// What the app scrolls to, and the offset of a `Request::Offset`.
    pub(super) wish: Option<(Request, f32)>,
}

impl GpuiVirtualListState {
    /// Call with the edges and the view of a commit, before its heights and its rows. `sync_config_with_viewport` has to
    /// follow. The offset stays when the padding changes, so the rows move (CSSOM View).
    pub fn begin_commit(&mut self, edges: ListEdges, viewport_len: f32) {
        if self.commit.is_some() {
            return;
        }
        let end = self.max_scroll(self.last_viewport_len);
        let new_view = self.edges != edges || self.last_viewport_len != viewport_len;
        self.commit = Some(OpenCommit { end, new_view, to_end: false, wish: None });
        self.edges = edges;
    }

    /// The app scrolls in the open commit, for `Request::Offset` to `offset`. The last wish wins, and
    /// `sync_config_with_viewport` fulfils it with the rows and the heights that it has then: the list is placed once, and
    /// its slots are bound once.
    pub fn wish(&mut self, request: Request, offset: f32) {
        if let Some(commit) = &mut self.commit {
            commit.wish = Some((request, offset));
        }
    }

    /// All parts of `commit` are in: the list goes to the one place that they leave it. `rows_added` is how much longer
    /// the content got by rows that nobody named.
    pub(super) fn settle(&mut self, commit: OpenCommit, rows_added: f32, viewport_len: f32) {
        let new_max = self.max_scroll(viewport_len);
        let new_view = commit.new_view || commit.end != new_max;

        if let Some((request, offset)) = commit.wish {
            let (request, target) = match request {
                Request::Offset => (request, offset),
                Request::Row(row) => {
                    let row = row.min(self.item_count as u32 - 1);
                    (Request::Row(row), self.offset_of_row(row as usize, viewport_len))
                }
                Request::End => (request, new_max),
            };
            self.place(request, target, viewport_len);
        } else if (self.sticky_to_bottom || self.inverted) && !self.initialized_sticky && viewport_len > 0.0 {
            // Initial bottom-pin for stickyToBottom or inverted lists once viewport is known.
            self.scroll_offset = new_max;
            if self.sticky_to_bottom {
                self.is_pinned_to_bottom = true;
            }
            self.initialized_sticky = true;
        } else if commit.to_end || (self.sticky_to_bottom && self.is_pinned_to_bottom && new_view) {
            // Another end or another view while pinned: go there at once.
            self.scroll_offset = new_max;
        } else if viewport_len > 0.0
            && let Some((request, target)) = self.target_of_goal(viewport_len)
        {
            self.place(request, target, viewport_len);
        } else if self.inverted && rows_added != 0.0 && !self.is_pinned_to_bottom && viewport_len > 0.0 {
            // Older rows came or went above the screen: an inverted list counts from its end.
            self.scroll_offset = (self.scroll_offset + rows_added).clamp(0.0, new_max);
        } else {
            self.scroll_offset = self.scroll_offset.clamp(0.0, new_max);
        }
    }
}
