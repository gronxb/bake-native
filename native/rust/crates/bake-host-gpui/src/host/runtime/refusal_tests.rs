//! An old host with a new bundle: refused before anything on screen changes.
use super::tests::{root_texts, text_bundle};
use super::*;
use crate::ViewDefinition;
use bake_core::screen::BundleRefusal;
use gpui::div;

const V1: &str = "1111111111111111";
const V2: &str = "2222222222222222";

fn bundle(dir: &Path, label: &str, views: &str) -> BundleSource {
    std::fs::write(dir.join("app.js"), text_bundle(label)).unwrap();
    std::fs::write(
        dir.join("manifest.json"),
        format!(r#"{{"requires":{{"views":{views}}}}}"#),
    )
    .unwrap();
    BundleSource::from_dir(dir, None, None).unwrap()
}

fn host_with(signature: Option<&'static str>) -> BakeDesktopHost {
    let mut host = BakeDesktopHost::new(400.0, 300.0, 1.0);
    let view = ViewDefinition::new("Badge", |_, _| div());
    host.register_view(match signature {
        Some(signature) => view.signature(signature),
        None => view,
    })
    .unwrap();
    host
}

#[test]
fn a_refused_bundle_starts_nothing_and_the_host_can_load_another() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = host_with(Some(V1));
    let newer = bundle(dir.path(), "New", &format!(r#"{{"Badge":"{V2}","Meter":"{V2}"}}"#));
    let err = host.load_bundle(&newer).unwrap_err();
    assert_eq!(err.exit_code(), crate::REFUSED_BUNDLE_EXIT_CODE);
    let text = err.to_string();
    assert!(text.contains("`Badge`") && text.contains(V1) && text.contains(V2), "{text}");
    assert!(text.contains("`Meter`") && text.contains("before `loadBundle`"), "{text}");
    assert!(host.runtime.is_none() && root_texts(&host).is_empty());

    let fitting = bundle(dir.path(), "Fits", &format!(r#"{{"Badge":"{V1}"}}"#));
    host.load_bundle(&fitting).unwrap();
    assert_eq!(root_texts(&host), ["Fits"]);
}

#[test]
fn a_refused_bundle_leaves_the_one_on_screen() {
    let dir = tempfile::tempdir().unwrap();
    let mut host = host_with(None);
    let shown = bundle(dir.path(), "Shown", &format!(r#"{{"Badge":"{V1}"}}"#));
    host.load_bundle(&shown).unwrap();
    let newer = bundle(dir.path(), "New", &format!(r#"{{"Meter":"{V1}"}}"#));
    host.reload_bundle(&newer).unwrap_err();
    assert_eq!(root_texts(&host), ["Shown"]);
    assert!(host.runtime.is_some());
}

#[test]
fn a_missing_manifest_loads_and_an_unreadable_one_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let source = bundle(dir.path(), "Text", "{}");
    std::fs::write(dir.path().join("manifest.json"), "{\"requires\"").unwrap();
    assert_eq!(
        host_with(None).load_bundle(&source),
        Err(LaunchError::Refused(BundleRefusal::InvalidManifest))
    );
    std::fs::remove_file(dir.path().join("manifest.json")).unwrap();
    let mut host = host_with(None);
    host.load_bundle(&source).unwrap();
    assert_eq!(root_texts(&host), ["Text"]);
}

/// The answers `bake release check` gives for the same manifests.
#[test]
fn the_shared_view_cases_have_the_same_answer_as_the_cli() {
    let all: serde_json::Value =
        serde_json::from_str(include_str!("../../../../../../../tests/compat/cases.json")).unwrap();
    let cases: Vec<_> = all["cases"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|case| case["name"].as_str().unwrap().starts_with("views: "))
        .collect();
    assert!(cases.len() >= 4);
    for case in cases {
        let provided = case["package"]["views"].as_object();
        let manifest = case.get("bundle").cloned().unwrap_or_else(|| serde_json::json!({}));
        let answer = bake_core::screen::check_required_views(&manifest.to_string(), |id| {
            provided
                .into_iter()
                .flatten()
                .find(|(name, _)| bake_core::custom_view::custom_view_type_id(name) == id)
                .map_or(bake_core::screen::HostView::Missing, |(_, signature)| {
                    bake_core::screen::HostView::Signed(signature.as_str().unwrap())
                })
        });
        assert_eq!(answer.is_ok(), case["ok"].as_bool().unwrap(), "{}", case["name"]);
    }
}
