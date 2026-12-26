//! The scrollers whose offset changed since the last drawn frame. Each cause of a scroll passes
//! `GpuiNativeHost::record_scroll`, so nothing here knows who scrolled.

#[derive(Default)]
pub(crate) struct Scrolled {
    nodes: Vec<u64>,
    /// The memory of the frame before, so that a scroll in each frame allocates nothing.
    spare: Vec<u64>,
    frame_asked: bool,
}

impl Scrolled {
    pub(super) fn note(&mut self, node: u64) {
        if !self.nodes.contains(&node) {
            self.nodes.push(node);
        }
    }

    /// `true` when nobody has asked for the frame yet that tells the app.
    pub(super) fn needs_frame(&mut self) -> bool {
        !std::mem::replace(&mut self.frame_asked, true)
    }

    /// Call when a frame starts. What moves in its layout is told in this frame and needs no other one.
    pub(crate) fn frame_starts(&mut self) {
        self.frame_asked = true;
    }

    /// Whether something still waits. No frame before now could tell it, so it needs a new one.
    pub(super) fn waits(&mut self) -> bool {
        self.frame_asked = false;
        !self.nodes.is_empty()
    }

    /// What this frame tells. A scroll from now on belongs to the next frame.
    pub(crate) fn take(&mut self) -> Vec<u64> {
        self.frame_asked = false;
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
        assert!(scrolled.needs_frame());
        for node in [7, 9, 7] {
            scrolled.note(node);
            assert!(!scrolled.needs_frame(), "one frame is enough");
        }
        let told = scrolled.take();
        assert_eq!(told, [7, 9]);
        scrolled.note(7);
        assert!(scrolled.needs_frame(), "this frame is over for new scrolls");
        scrolled.give_back(told);
        assert_eq!(scrolled.take(), [7]);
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
