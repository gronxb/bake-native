//! Android's commit-scoped transport for NativeHostConfig. The platform owns
//! the root view (ID 1) and maps all other IDs to views during batch replay.
pub mod batch;
pub mod bridge;
mod decode;
pub mod jni_sink;
mod recording;
pub(crate) mod services;

pub use batch::{DecodedBatchOp, PackedCommitBatch, decode_packed_batch};
pub use bridge::{AndroidFlushSink, AndroidHostBridge, AndroidViewId};
pub use jni_sink::{AndroidHostServices, JniAndroidSink};
pub use recording::{RecordingAndroidSink, SinkEvent};

#[cfg(test)]
pub(crate) mod tests;
