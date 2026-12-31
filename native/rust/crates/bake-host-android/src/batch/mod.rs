//! Android's commit-scoped transport for NativeHostConfig. The platform owns
//! the root view (ID 1) and maps all other IDs to views during batch replay.
pub mod bridge;
pub(crate) mod decode;
mod direct;
pub mod jni_sink;
mod recording;
pub(crate) mod services;
pub mod wire;

pub use bridge::{AndroidFlushSink, AndroidHostBridge, AndroidViewId};
pub use jni_sink::{AndroidHostServices, JniAndroidSink};
pub use recording::{RecordingAndroidSink, SinkEvent};
pub use wire::{DecodedBatchOp, PackedCommitBatch, decode_packed_batch};

#[cfg(test)]
mod oracles;
#[cfg(test)]
mod scroll_wait_tests;
#[cfg(test)]
pub(crate) mod tests;
