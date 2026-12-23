//! A bundle this host does not load, because it shows app views the host does not have.

use bake_core::screen::{BundleRefusal, HostView, check_required_views};
use std::collections::HashMap;
use std::fmt;
use std::io::ErrorKind;
use std::path::Path;

/// The exit code of `bake_desktop` for a refused bundle. Other failures exit with 1, wrong
/// arguments with 2. A launcher that set `BAKE_UPDATE_DIR` starts the app again without it.
pub const REFUSED_BUNDLE_EXIT_CODE: i32 = 3;

/// Why a desktop app did not start.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaunchError {
    /// The bundle was not started and no window was opened.
    Refused(BundleRefusal),
    Failed(String),
}

impl LaunchError {
    pub fn exit_code(&self) -> i32 {
        match self {
            Self::Refused(_) => REFUSED_BUNDLE_EXIT_CODE,
            Self::Failed(_) => 1,
        }
    }
}

impl fmt::Display for LaunchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Refused(refusal) => refusal.fmt(f),
            Self::Failed(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for LaunchError {}

impl From<String> for LaunchError {
    fn from(message: String) -> Self {
        Self::Failed(message)
    }
}

/// The text of the bundle's `manifest.json`, or `None` when the bundle has none: its views are
/// then not checked. One that exists and cannot be read refuses the bundle.
pub(crate) fn read_manifest(bundle_dir: &Path) -> Result<Option<String>, LaunchError> {
    match std::fs::read_to_string(bundle_dir.join("manifest.json")) {
        Ok(text) => Ok(Some(text)),
        Err(err) if err.kind() == ErrorKind::NotFound => {
            eprintln!(
                "{} has no manifest.json: its native views are not checked",
                bundle_dir.display()
            );
            Ok(None)
        }
        Err(_) => Err(LaunchError::Refused(BundleRefusal::InvalidManifest)),
    }
}

pub(crate) fn check_views(
    manifest: &str,
    views: &HashMap<u32, crate::ViewDefinition>,
) -> Result<(), LaunchError> {
    check_required_views(manifest, |id| match views.get(&id) {
        None => HostView::Missing,
        Some(view) => view.signature.map_or(HostView::Unsigned, HostView::Signed),
    })
    .map_err(LaunchError::Refused)
}
