//! The scrollers whose offset changed since the app last heard of scrolls. Each cause of a scroll passes
//! `GpuiNativeHost::record_scroll`, so nothing here knows who scrolled.

/// How long the tick of the window leaves a scroll to the next drawn frame. A window that is covered draws none.
/// The number is a choice, not a measurement: some frames of a slow window, and short for a person.
const DRAWS_WITHIN_MS: f64 = 100.;

#[derive(Default)]
pub(crate) struct Scrolled {
    nodes: Vec<u64>,
    /// The memory of the time before, so that a scroll in each frame allocates nothing.
    spare: Vec<u64>,
    /// The app moved a scroller, and no commit has noted which one.
    waits_for_commit: bool,
    /// When the tick of the window first saw what waits.
    seen_at: Option<f64>,
}

impl Scrolled {
    pub(super) fn note(&mut self, node: u64) {
        if !self.nodes.contains(&node) {
            self.nodes.push(node);
        }
    }

    pub(super) fn app_scrolled(&mut self) {
        self.waits_for_commit = true;
    }

    /// Call when a commit has noted all scrollers.
    pub(crate) fn committed(&mut self) {
        self.waits_for_commit = false;
    }

    pub(crate) fn waits_for_commit(&self) -> bool {
        self.waits_for_commit
    }

    pub(super) fn has_any(&self) -> bool {
        self.waits_for_commit || !self.nodes.is_empty()
    }

    /// Whether what waits is left to the frame that the window is about to draw. `now` is in milliseconds.
    pub(crate) fn is_for_the_next_drawn_frame(&mut self, now: f64) -> bool {
        self.has_any() && now - *self.seen_at.get_or_insert(now) < DRAWS_WITHIN_MS
    }

    /// What the app hears of now. A scroll from now on waits for the next time.
    pub(crate) fn take(&mut self) -> Vec<u64> {
        self.seen_at = None;
        std::mem::replace(&mut self.nodes, std::mem::take(&mut self.spare))
    }

    /// The list from [`Self::take`] comes back when it is told.
    pub(crate) fn give_back(&mut self, mut told: Vec<u64>) {
        told.clear();
        self.spare = told;
    }
}

#[cfg(test)]
mod tests {
    use super::Scrolled;

    #[test]
    fn a_node_is_told_once_and_a_scroll_while_it_is_told_waits() {
        let mut scrolled = Scrolled::default();
        for node in [7, 9, 7] {
            scrolled.note(node);
        }
        let told = scrolled.take();
        assert_eq!(told, [7, 9]);
        assert!(!scrolled.has_any());
        scrolled.note(7);
        assert!(scrolled.has_any());
        scrolled.give_back(told);
        assert_eq!(scrolled.take(), [7]);
    }

    #[test]
    fn a_scroll_waits_for_the_window_to_draw_but_not_for_a_covered_one() {
        let mut scrolled = Scrolled::default();
        assert!(!scrolled.is_for_the_next_drawn_frame(1000.), "nothing waits");
        scrolled.app_scrolled();
        for (now, waits) in [(2000., true), (2099., true), (2100., false), (2200., false)] {
            assert_eq!(scrolled.is_for_the_next_drawn_frame(now), waits, "{now}");
        }
        scrolled.note(7);
        scrolled.committed();
        scrolled.take();
        assert!(!scrolled.is_for_the_next_drawn_frame(2201.), "it is told");
        scrolled.note(7);
        assert!(scrolled.is_for_the_next_drawn_frame(2202.), "the next scroll has its own time");
    }

    #[test]
    fn steady_scrolling_keeps_its_memory() {
        let mut scrolled = Scrolled::default();
        let mut frame = |nodes: u64| {
            (0..nodes).for_each(|node| scrolled.note(node));
            let told = scrolled.take();
            let memory = (told.as_ptr(), told.capacity());
            scrolled.give_back(told);
            memory
        };
        let first = [frame(3), frame(3)];
        for _ in 0..3 {
            assert_eq!([frame(3), frame(3)], first);
            assert_eq!([frame(0), frame(0)], first, "a frame without a scroll");
        }
    }
}
