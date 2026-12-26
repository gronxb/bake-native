//! Memory is short: Hermes collects the handles of removed nodes, and the nodes go with them. Hermes does not know how
//! large a node is, so without this it can keep many removed pages.
use super::DocCore;
use std::ffi::c_void;

/// Asks the host for `drain_release_queue` on the document's thread. Hermes' own thread can call it.
#[derive(Clone, Copy)]
pub struct ReleaseWake {
    pub call: unsafe extern "C" fn(*mut c_void),
    pub ctx: *mut c_void,
}
// SAFETY: `ctx` accepts the call on any thread until the runtime is freed. `release_node_async` calls a copy after it let
// go of the lock, so `end_trim` alone would not do: a call can still be on its way then. `freeRuntime` (bake_jsi_c.cpp)
// destroys Hermes between `end_trim` and the end of `ctx`. `Runtime::~Runtime` runs `HadesGC::finalizeAll`, which waits
// for `gcMutex_`, and Hermes' thread holds that while it runs finalizers. Then `~Executor` joins the thread. What gives
// a node back later finds no wake.
unsafe impl Send for ReleaseWake {}

/// What the user does with the root. `bake_jsi_c.h` has the same numbers.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrimScreen {
    /// Nobody sees a pause.
    Hidden = 0,
    Visible = 1,
    /// A finger is down, or a scroll still moves.
    Touched = 2,
}

impl TrimScreen {
    pub fn from_u8(value: u8) -> Self {
        match value {
            0 => Self::Hidden,
            2 => Self::Touched,
            _ => Self::Visible,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trim {
    /// Not now. The host asks again in the next frame.
    Wait,
    /// No node was removed since the last collection.
    Nothing,
    Collect,
}

/// A collection waits so many frames for a motion to end. A spinner never ends, and memory is short.
pub const TRIM_MOTION_FRAMES: u8 = 60;

impl DocCore {
    /// Whether to collect garbage now. After `Collect` the document calls `wake` as soon as a node waits for release:
    /// Hermes lets go of the handles on its own thread, after the collection.
    pub fn begin_trim(&mut self, screen: TrimScreen, wake: Option<ReleaseWake>) -> Trim {
        if !self.removed_since_trim {
            self.trim_waited = 0;
            return Trim::Nothing;
        }
        match screen {
            TrimScreen::Touched => return Trim::Wait,
            TrimScreen::Visible if !self.motion.is_empty() && self.trim_waited < TRIM_MOTION_FRAMES => {
                self.trim_waited += 1;
                return Trim::Wait;
            }
            _ => {}
        }
        self.trim_waited = 0;
        self.removed_since_trim = false;
        self.release_queue.lock().unwrap_or_else(|e| e.into_inner()).wake = wake;
        Trim::Collect
    }

    /// The runtime goes away, and `ctx` of the wake with it.
    pub fn end_trim(&mut self) {
        self.release_queue.lock().unwrap_or_else(|e| e.into_inner()).wake = None;
    }
}

impl DocCore {
    /// PROBE for one measurement (#547), never on `main`: live nodes, removed nodes that JavaScript still holds, and
    /// entries of the layout table. It walks the page.
    pub fn probe_counts(&self) -> [i64; 3] {
        let mut on_page = 0i64;
        let mut open = vec![self.root];
        while let Some(node) = open.pop() {
            on_page += 1;
            open.extend(unsafe { (&*node).children.iter().copied() });
        }
        let live = i64::from(self.live_nodes);
        [live, live - on_page, self.layout.entries() as i64]
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::doc::Doc;
    use crate::tags::Tag;
    use bake_host::MockHostConfig;
    use std::ptr::null_mut;
    use std::sync::atomic::{AtomicU32, Ordering};

    unsafe extern "C" fn count(ctx: *mut c_void) {
        unsafe { &*ctx.cast::<AtomicU32>() }.fetch_add(1, Ordering::Relaxed);
    }

    /// A page of `count` nodes that JavaScript holds, on the screen.
    unsafe fn page(doc: &mut Doc<MockHostConfig>, count: usize) -> Vec<*mut crate::node::Node> {
        let nodes: Vec<_> = (0..count).map(|_| doc.create_node(Tag::View)).collect();
        for &node in &nodes {
            doc.insert_node(doc.root, node, null_mut());
        }
        doc.commit(320., 480.);
        nodes
    }

    #[test]
    fn a_trim_is_due_once_for_each_removal_and_drains_what_comes_late() {
        let wakes = AtomicU32::new(0);
        let wake = Some(ReleaseWake { call: count, ctx: std::ptr::from_ref(&wakes).cast_mut().cast() });
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        unsafe {
            let nodes = page(&mut doc, 3);
            assert_eq!(doc.begin_trim(TrimScreen::Visible, wake), Trim::Nothing);
            doc.clear_children(doc.root);
            doc.commit(320., 480.);
            assert_eq!(doc.live_nodes, 4, "JavaScript still holds them");
            assert_eq!(doc.probe_counts(), [4, 3, 1]);
            assert_eq!(doc.begin_trim(TrimScreen::Visible, wake), Trim::Collect);
            assert_eq!(doc.begin_trim(TrimScreen::Visible, wake), Trim::Nothing);

            Doc::release_node_async(nodes[0]);
            Doc::release_node_async(nodes[1]);
            assert_eq!(wakes.load(Ordering::Relaxed), 1, "one wake for what waits together");
            assert_eq!(doc.drain_release_queue(), 2);
            Doc::release_node_async(nodes[2]);
            assert_eq!(wakes.load(Ordering::Relaxed), 2);
            assert_eq!(doc.drain_release_queue(), 1);
            assert_eq!(doc.live_nodes, 1);
        }
    }

    #[test]
    fn nobody_is_woken_without_a_trim_after_the_next_removal_or_after_the_end() {
        let wakes = AtomicU32::new(0);
        let wake = Some(ReleaseWake { call: count, ctx: std::ptr::from_ref(&wakes).cast_mut().cast() });
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        unsafe {
            for after_trim in [false, true] {
                let nodes = page(&mut doc, 2);
                doc.clear_children(doc.root);
                if after_trim {
                    assert_eq!(doc.begin_trim(TrimScreen::Hidden, wake), Trim::Collect);
                    doc.end_trim();
                }
                Doc::release_node_async(nodes[0]);
                doc.commit(320., 480.);
                Doc::release_node_async(nodes[1]);
                doc.commit(320., 480.);
            }
            // The usual collections of an app that goes on wake nobody.
            let first = page(&mut doc, 1);
            doc.clear_children(doc.root);
            assert_eq!(doc.begin_trim(TrimScreen::Hidden, wake), Trim::Collect);
            let second = page(&mut doc, 1);
            doc.clear_children(doc.root);
            doc.commit(320., 480.);
            Doc::release_node_async(first[0]);
            Doc::release_node_async(second[0]);
        }
        assert_eq!(wakes.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn a_touch_holds_it_back_and_an_endless_motion_only_for_a_while() {
        let mut doc = Doc::new_with_host(MockHostConfig::new(), MockHostConfig::ROOT_ID);
        unsafe {
            let spinner = page(&mut doc, 2);
            doc.remove_node(doc.root, spinner[1]);
            for _ in 0..1000 {
                assert_eq!(doc.begin_trim(TrimScreen::Touched, None), Trim::Wait);
            }
            doc.load_stylesheet(
                "@keyframes fade { from { opacity: 0 } to { opacity: 1 } } .spinner { animation: fade 1s linear infinite }",
            );
            doc.set_class_list(spinner[0], "spinner");
            doc.commit(320., 480.);
            for frame in 0..TRIM_MOTION_FRAMES {
                doc.tick_motion(f64::from(frame) * 100.);
                assert!(!doc.motion.is_empty(), "it never ends");
                assert_eq!(doc.begin_trim(TrimScreen::Visible, None), Trim::Wait, "frame {frame}");
            }
            assert_eq!(doc.begin_trim(TrimScreen::Visible, None), Trim::Collect);

            // The next one waits as long, and nobody sees the motion of a hidden page.
            let page = page(&mut doc, 1);
            doc.remove_node(doc.root, page[0]);
            assert_eq!(doc.begin_trim(TrimScreen::Visible, None), Trim::Wait);
            assert_eq!(doc.begin_trim(TrimScreen::Hidden, None), Trim::Collect);
        }
    }
}
