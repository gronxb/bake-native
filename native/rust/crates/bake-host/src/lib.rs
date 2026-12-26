//! Zero-OS-dependency host abstraction, zero-hop C ABI vtable, and mock host for BakeNative.

pub mod c_vtable;
pub mod config;
pub mod geometry;
pub mod mock;
pub mod mock_records;
mod mock_trampolines;
pub mod paint;
pub mod payloads;
pub mod types;

#[cfg(test)]
mod oracle_tests;
#[cfg(test)]
mod unit_tests;

pub use c_vtable::CHostVTable;
pub use config::NativeHostConfig;
pub use mock::{
    HostCall, MockHostConfig, MockViewId, MockViewState, OwnedA11y, OwnedControlPatch,
    OwnedCustomPayload, OwnedHttpReq, OwnedImage, OwnedModuleCall, OwnedTextMeasureReq,
    OwnedTextRun, OwnedTextRuns,
};
pub use types::{
    CUT_AT_LETTER, ControlKind, ControlPatch, CustomPayload, FONT_SYNTHESIS_ALL, FocusChange, Frame,
    GradientSpec, HostNodeKind, HttpReq, ListConfig, ModuleCall, NodeId, ResolvedA11y, ResolvedImage,
    ResolvedTextRun, ResolvedTextRuns, ResolvedVisual, ShadowSpec, Size, StickyConstraint,
    TextMeasureReq, Transform2D,
};
