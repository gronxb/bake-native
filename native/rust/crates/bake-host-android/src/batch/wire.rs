//! Wire format for Kotlin flushCommitBatch(ops, ints, floats, strings).
//! Read one byte per mutation, advancing three independent cursors in order.
//! Each mutation begins with its view (parent for tree edits). IDs and f64
//! bit patterns use two Ints, low word first, even on 32-bit Android. All
//! other integers occupy one Int, including booleans (0/1) and ARGB bits.
//! Strings are sequential, including empty values. Counts precede variable
//! runs or float blocks. No native addresses, struct padding or JNI refs escape.

use super::bridge::AndroidViewId;
use bake_host::{
    ControlPatch, CountedLines, CustomPayload, HostNodeKind, ListConfig, NodeId, ResolvedA11y, ResolvedImage,
    ResolvedTextRuns, ResolvedVisual, StickyConstraint, Transform2D,
};

pub use super::decode::decode_packed_batch;
/// The offline decoder uses the host's existing owned call vocabulary so
/// replay can be compared directly with an unbatched host's trace.
pub use bake_host::HostCall as DecodedBatchOp;

include!("wire_ops.rs");

#[derive(Debug, Clone, Default, PartialEq)]
pub struct PackedCommitBatch {
    pub ops: Vec<u8>,
    pub ints: Vec<i32>,
    pub floats: Vec<f32>,
    pub strings: Vec<String>,
    /// Offline sinks compare the logical calls with MockHostConfig. Never serialized to JNI.
    pub(crate) trace: Vec<(AndroidViewId, ResolvedVisual)>,
}

impl PackedCommitBatch {
    pub fn is_empty(&self) -> bool {
        self.ops.is_empty()
    }

    pub(super) fn clear(&mut self) {
        self.ops.clear();
        self.trace.clear();
        self.ints.clear();
        self.floats.clear();
        self.strings.clear();
    }

    fn wide(&mut self, bits: u64) {
        self.ints.extend([bits as i32, (bits >> 32) as i32]);
    }

    fn begin(&mut self, tag: u8, view: AndroidViewId) {
        self.ops.push(tag);
        self.wide(view.0 as u64);
    }

    fn count(&mut self, length: usize) {
        self.ints
            .push(i32::try_from(length).expect("exceeds JNI array length"));
    }
}
