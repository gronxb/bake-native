//! Fail-closed launch screen, group authorization, and baked frame resolution.

use super::json::{parse_manifest_screens, FrameField, ManifestScreenEntry, ManifestScreens};
use super::pattern::{
    is_more_specific, is_safe_frame_rel_path, match_pattern, normalize_opt, split_request_path,
    PatternMatch,
};
use super::{ResolvedScreen, ScreenResolveError, NOT_FOUND_SCREEN};
use crate::locale::{app_locale, Languages};

fn fail_closed(err: ScreenResolveError, group: Option<String>) -> ResolvedScreen {
    ResolvedScreen {
        group,
        error: Some(err),
        ..ResolvedScreen::default()
    }
}

fn finalize_screen_entry(
    entry: &ManifestScreenEntry,
    active_group: Option<String>,
    allow_params: bool,
    path_params: Vec<(String, String)>,
) -> ResolvedScreen {
    if !entry.baked {
        return ResolvedScreen {
            screen: Some(entry.name.clone()),
            group: active_group,
            frame_rel_path: None,
            allow_params,
            allowed_params: entry.params.clone(),
            allowed_search: entry.search.clone(),
            path_params,
            ..ResolvedScreen::default()
        };
    }
    let Some(file) = entry.file.as_deref() else {
        return fail_closed(ScreenResolveError::NoFrameDeclared, active_group);
    };
    if !is_safe_frame_rel_path(file) {
        return fail_closed(
            ScreenResolveError::InvalidFramePath(file.to_string()),
            active_group,
        );
    }
    ResolvedScreen {
        screen: Some(entry.name.clone()),
        group: active_group,
        frame_rel_path: Some(file.to_string()),
        allow_params,
        allowed_params: entry.params.clone(),
        allowed_search: entry.search.clone(),
        path_params,
        ..ResolvedScreen::default()
    }
}

fn resolve_not_found_or_error(
    not_found_file: Option<&str>,
    active_group: Option<String>,
    err: ScreenResolveError,
) -> ResolvedScreen {
    if let Some(file) = not_found_file {
        if !is_safe_frame_rel_path(file) {
            return fail_closed(
                ScreenResolveError::InvalidFramePath(file.to_string()),
                active_group,
            );
        }
        return ResolvedScreen {
            screen: Some(NOT_FOUND_SCREEN.to_string()),
            group: active_group,
            frame_rel_path: Some(file.to_string()),
            ..ResolvedScreen::default()
        };
    }
    fail_closed(err, active_group)
}

fn resolve_active_group(
    groups_ref: Option<&[(String, String)]>,
    saved_group: Option<&str>,
    default_group: Option<&str>,
) -> Option<String> {
    let groups = groups_ref?;
    if let Some(sg) = saved_group {
        if groups.iter().any(|(name, _)| name == sg) {
            return Some(sg.to_string());
        }
    }
    if let Some(dg) = default_group.filter(|d| groups.iter().any(|(name, _)| name == d)) {
        return Some(dg.to_string());
    }
    groups.first().map(|(name, _)| name.clone())
}

/// The key a host saves the app's own language under (`setLocale`), or `None` when there is nothing
/// to save: one language only, or a bundle built before the manifest had the app's name.
pub fn saved_locale_key(manifest_json: &str) -> Option<String> {
    let manifest = parse_manifest_screens(manifest_json).ok()?;
    let app = manifest.app.filter(|app| !app.is_empty())?;
    (manifest.locales.len() > 1).then(|| format!("BakeNativeAppLocale.{app}"))
}

/// Resolve launch screen/route, active group, extracted `$param`s, safe relative `.baked` path and
/// the app's language fail-closed.
pub fn resolve_screen(
    explicit: Option<&str>,
    saved_group: Option<&str>,
    manifest_json: Option<&str>,
    languages: Languages<'_>,
) -> ResolvedScreen {
    let manifest = manifest_json.map(parse_manifest_screens);
    let locale = {
        let locales = match &manifest {
            Some(Ok(manifest)) => manifest.locales.iter().map(String::as_str).collect(),
            _ => Vec::new(),
        };
        app_locale(languages, &locales)
    };
    let mut resolved = resolve_route(normalize_opt(explicit), normalize_opt(saved_group), manifest);
    // First screens are baked in the first of `locales` only: another language mounts from JS.
    if !locale.is_default {
        resolved.frame_rel_path = None;
    }
    resolved.locale = locale;
    resolved
}

fn resolve_route(
    explicit: Option<&str>,
    saved_group: Option<&str>,
    manifest: Option<Result<ManifestScreens, ()>>,
) -> ResolvedScreen {
    let Some(manifest) = manifest else {
        if let Some(cand) = explicit {
            return fail_closed(ScreenResolveError::UnknownScreen(cand.to_string()), None);
        }
        return ResolvedScreen {
            frame_rel_path: Some("frame.baked".to_string()),
            ..ResolvedScreen::default()
        };
    };

    let Ok(manifest) = manifest else {
        return fail_closed(ScreenResolveError::InvalidManifest, None);
    };

    if let Some(screens) = manifest.screens {
        if screens.is_empty() {
            return fail_closed(ScreenResolveError::NoFrameDeclared, None);
        }

        // Determine active group (if `manifest.groups` is declared and non-empty).
        let groups_ref = manifest.groups.as_deref().filter(|g| !g.is_empty());
        let active_group = resolve_active_group(
            groups_ref,
            saved_group,
            manifest.default_group.as_deref(),
        );

        // Explicit screen/path (deep link / host screen override / CLI `--screen`):
        if let Some(exp) = explicit {
            let Some(req_segs) = split_request_path(exp) else {
                return resolve_not_found_or_error(
                    manifest.not_found_file.as_deref(),
                    active_group,
                    ScreenResolveError::UnknownScreen(exp.to_string()),
                );
            };
            let mut best: Option<(&ManifestScreenEntry, PatternMatch)> = None;
            for entry in &screens {
                if let Some(m) = match_pattern(&entry.name, &req_segs) {
                    if best
                        .as_ref()
                        .is_none_or(|(_, prev)| is_more_specific(&m, prev))
                    {
                        best = Some((entry, m));
                    }
                }
            }
            let Some((entry, matched)) = best else {
                return resolve_not_found_or_error(
                    manifest.not_found_file.as_deref(),
                    active_group,
                    ScreenResolveError::UnknownScreen(exp.to_string()),
                );
            };
            // Group authorization: public routes (`group: None`) are always allowed; grouped
            // routes are allowed ONLY when they belong to `active_group`.
            if let Some(ref entry_group) = entry.group {
                if active_group.as_deref() != Some(entry_group.as_str()) {
                    return resolve_not_found_or_error(
                        manifest.not_found_file.as_deref(),
                        active_group,
                        ScreenResolveError::InactiveGroup(exp.to_string()),
                    );
                }
            }
            return finalize_screen_entry(entry, active_group, true, matched.params);
        }

        // Cold launch (no explicit screen): use active group's default route when groups exist.
        if let (Some(groups), Some(ag)) = (groups_ref, &active_group) {
            if let Some((_, group_default)) = groups.iter().find(|(name, _)| name == ag) {
                if let Some(entry) = screens.iter().find(|e| e.name == *group_default) {
                    if entry.group.is_none() || entry.group.as_deref() == Some(ag.as_str()) {
                        return finalize_screen_entry(entry, active_group, false, Vec::new());
                    }
                }
            }
            return resolve_not_found_or_error(
                manifest.not_found_file.as_deref(),
                active_group,
                ScreenResolveError::NoFrameDeclared,
            );
        }

        // Non-grouped cold launch: `defaultScreen` or first declared screen.
        let target = manifest
            .default_screen
            .as_deref()
            .unwrap_or(screens[0].name.as_str());
        let Some(entry) = screens.iter().find(|e| e.name == target) else {
            return resolve_not_found_or_error(
                manifest.not_found_file.as_deref(),
                active_group,
                ScreenResolveError::UnknownScreen(target.to_string()),
            );
        };
        return finalize_screen_entry(entry, active_group, false, Vec::new());
    }

    // Legacy / single-screen manifest without a `screens` object.
    if let Some(cand) = explicit {
        if manifest.default_screen.as_deref() == Some(cand) {
            if let FrameField::ObjectFile(ref file) = manifest.frame {
                if is_safe_frame_rel_path(file) {
                    return ResolvedScreen {
                        screen: Some(cand.to_string()),
                        frame_rel_path: Some(file.clone()),
                        allow_params: true,
                        ..ResolvedScreen::default()
                    };
                }
                return fail_closed(ScreenResolveError::InvalidFramePath(file.clone()), None);
            }
            return fail_closed(ScreenResolveError::NoFrameDeclared, None);
        }
        return fail_closed(ScreenResolveError::UnknownScreen(cand.to_string()), None);
    }

    match manifest.frame {
        FrameField::ObjectFile(file) => {
            if is_safe_frame_rel_path(&file) {
                ResolvedScreen {
                    screen: manifest.default_screen,
                    frame_rel_path: Some(file),
                    ..ResolvedScreen::default()
                }
            } else {
                fail_closed(ScreenResolveError::InvalidFramePath(file), None)
            }
        }
        FrameField::Null | FrameField::ObjectNoFile => {
            fail_closed(ScreenResolveError::NoFrameDeclared, None)
        }
        FrameField::Absent => ResolvedScreen {
            screen: manifest.default_screen,
            frame_rel_path: Some("frame.baked".to_string()),
            ..ResolvedScreen::default()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::{saved_locale_key, ScreenResolveError, NOT_FOUND_SCREEN};
    use crate::locale::Languages;
    use crate::screen::{build_frame_params, ResolvedScreen};

    fn resolve_screen(
        explicit: Option<&str>,
        saved_group: Option<&str>,
        manifest: Option<&str>,
    ) -> ResolvedScreen {
        super::resolve_screen(explicit, saved_group, manifest, Languages::default())
    }

    const SAMPLE_MANIFEST: &str = r#"{
      "target": "ios",
      "hostProtocol": 4,
      "defaultScreen": "login",
      "frame": { "file": "frame.baked", "format": "baked" },
      "notFound": { "file": "frames/__notFound.baked", "format": "baked" },
      "screens": {
        "login": { "file": "frames/login.baked", "format": "baked" },
        "main": { "file": "frames/main.baked", "format": "baked" },
        "photo": {
          "file": "frames/photo.baked",
          "format": "baked",
          "params": ["caption", "imageUrl", "title"]
        },
        "live": { "baked": false }
      }
    }"#;

    const GROUPED_MANIFEST: &str = r#"{
      "target": "ios",
      "hostProtocol": 4,
      "defaultScreen": "login",
      "defaultGroup": "guest",
      "groups": {
        "guest": { "default": "login" },
        "auth": { "default": "main" },
        "live": { "default": "telemetry" }
      },
      "notFound": { "file": "frames/__notFound.baked", "format": "baked" },
      "screens": {
        "photo": {
          "file": "frames/photo.baked",
          "format": "baked",
          "params": ["caption", "imageUrl", "title"]
        },
        "login": { "file": "frames/login.baked", "group": "guest", "format": "baked" },
        "main": { "file": "frames/main.baked", "group": "auth", "format": "baked" },
        "settings": { "file": "frames/settings.baked", "group": "auth", "format": "baked" },
        "telemetry": { "baked": false, "group": "live" }
      }
    }"#;

    #[test]
    fn resolves_default_explicit_unbaked_and_not_found() {
        let r0 = resolve_screen(None, None, Some(SAMPLE_MANIFEST));
        assert_eq!(r0.screen.as_deref(), Some("login"));
        assert_eq!(r0.group, None);
        assert_eq!(r0.frame_rel_path.as_deref(), Some("frames/login.baked"));
        assert!(!r0.allow_params);
        assert_eq!(r0.error, None);

        let r1 = resolve_screen(Some("main"), None, Some(SAMPLE_MANIFEST));
        assert_eq!(r1.screen.as_deref(), Some("main"));
        assert_eq!(r1.frame_rel_path.as_deref(), Some("frames/main.baked"));
        assert!(r1.allow_params);
        assert_eq!(r1.error, None);

        let r2 = resolve_screen(Some("photo"), None, Some(SAMPLE_MANIFEST));
        assert_eq!(r2.screen.as_deref(), Some("photo"));
        assert_eq!(r2.frame_rel_path.as_deref(), Some("frames/photo.baked"));
        assert!(r2.allow_params);
        assert_eq!(
            r2.allowed_params.as_deref(),
            Some(&["caption".to_string(), "imageUrl".to_string(), "title".to_string()][..])
        );

        let r_dyn = resolve_screen(Some("live"), None, Some(SAMPLE_MANIFEST));
        assert_eq!(r_dyn.screen.as_deref(), Some("live"));
        assert_eq!(r_dyn.frame_rel_path, None);
        assert!(r_dyn.allow_params);
        assert_eq!(r_dyn.error, None);

        let r_nf = resolve_screen(Some("does-not-exist"), None, Some(SAMPLE_MANIFEST));
        assert_eq!(r_nf.screen.as_deref(), Some(NOT_FOUND_SCREEN));
        assert_eq!(r_nf.frame_rel_path.as_deref(), Some("frames/__notFound.baked"));
        assert!(!r_nf.allow_params);
        assert_eq!(r_nf.error, None);
    }

    #[test]
    fn resolves_groups_cold_launch_and_authorizes_deep_links() {
        // Default group ("guest") cold launch -> login
        let g0 = resolve_screen(None, None, Some(GROUPED_MANIFEST));
        assert_eq!(g0.screen.as_deref(), Some("login"));
        assert_eq!(g0.group.as_deref(), Some("guest"));
        assert_eq!(g0.frame_rel_path.as_deref(), Some("frames/login.baked"));
        assert!(!g0.allow_params);
        assert_eq!(g0.error, None);

        // Saved group ("auth") cold launch -> main
        let g1 = resolve_screen(None, Some("auth"), Some(GROUPED_MANIFEST));
        assert_eq!(g1.screen.as_deref(), Some("main"));
        assert_eq!(g1.group.as_deref(), Some("auth"));
        assert_eq!(g1.frame_rel_path.as_deref(), Some("frames/main.baked"));
        assert!(!g1.allow_params);

        // Deep link to auth-only "settings" while in "guest" -> terminal __notFound (404, no params)
        let denied = resolve_screen(Some("settings"), Some("guest"), Some(GROUPED_MANIFEST));
        assert_eq!(denied.screen.as_deref(), Some(NOT_FOUND_SCREEN));
        assert_eq!(denied.group.as_deref(), Some("guest"));
        assert_eq!(
            denied.frame_rel_path.as_deref(),
            Some("frames/__notFound.baked")
        );
        assert!(!denied.allow_params);
        assert_eq!(denied.error, None);

        // Deep link to auth-only "settings" while in "auth" -> allowed
        let allowed = resolve_screen(Some("settings"), Some("auth"), Some(GROUPED_MANIFEST));
        assert_eq!(allowed.screen.as_deref(), Some("settings"));
        assert_eq!(allowed.group.as_deref(), Some("auth"));
        assert_eq!(
            allowed.frame_rel_path.as_deref(),
            Some("frames/settings.baked")
        );
        assert!(allowed.allow_params);

        // Public top-level "photo" is accessible from any active group
        let pub_guest = resolve_screen(Some("photo"), Some("guest"), Some(GROUPED_MANIFEST));
        assert_eq!(pub_guest.screen.as_deref(), Some("photo"));
        assert_eq!(pub_guest.group.as_deref(), Some("guest"));
        assert!(pub_guest.allow_params);

        // Stale saved group falls back safely to defaultGroup ("guest" -> "login")
        let stale = resolve_screen(None, Some("removed-group"), Some(GROUPED_MANIFEST));
        assert_eq!(stale.screen.as_deref(), Some("login"));
        assert_eq!(stale.group.as_deref(), Some("guest"));

        // Group `bake: false` ("live") -> telemetry with frame_rel_path = None, error = None
        let dyn_grp = resolve_screen(None, Some("live"), Some(GROUPED_MANIFEST));
        assert_eq!(dyn_grp.screen.as_deref(), Some("telemetry"));
        assert_eq!(dyn_grp.group.as_deref(), Some("live"));
        assert_eq!(dyn_grp.frame_rel_path, None);
        assert_eq!(dyn_grp.error, None);
    }

    #[test]
    fn fail_closed_never_leaks_unknown_screen_inactive_group_or_unsafe_path() {
        let no_nf = r#"{
          "defaultScreen": "login",
          "defaultGroup": "guest",
          "groups": { "guest": { "default": "login" }, "auth": { "default": "main" } },
          "screens": {
            "login": { "file": "frames/login.baked", "group": "guest" },
            "main": { "file": "frames/main.baked", "group": "auth" }
          }
        }"#;
        let r_unk = resolve_screen(Some("ghost"), None, Some(no_nf));
        assert_eq!(r_unk.screen, None);
        assert_eq!(r_unk.frame_rel_path, None);
        assert_eq!(
            r_unk.error,
            Some(ScreenResolveError::UnknownScreen("ghost".to_string()))
        );

        // Inactive group without `notFound` fails closed without leaking `"main"`!
        let r_inact = resolve_screen(Some("main"), Some("guest"), Some(no_nf));
        assert_eq!(r_inact.screen, None);
        assert_eq!(r_inact.group.as_deref(), Some("guest"));
        assert_eq!(r_inact.frame_rel_path, None);
        assert_eq!(
            r_inact.error,
            Some(ScreenResolveError::InactiveGroup("main".to_string()))
        );

        let traversal = r#"{
          "defaultScreen": "login",
          "screens": { "login": { "file": "../escape.baked" } }
        }"#;
        let r_trav = resolve_screen(None, None, Some(traversal));
        assert_eq!(r_trav.screen, None);
        assert_eq!(r_trav.frame_rel_path, None);
        assert_eq!(
            r_trav.error,
            Some(ScreenResolveError::InvalidFramePath(
                "../escape.baked".to_string()
            ))
        );
    }

    #[test]
    fn matches_path_patterns_extracts_dollar_params_and_separates_search() {
        let manifest = r#"{
          "defaultScreen": "/login",
          "defaultGroup": "guest",
          "groups": {
            "guest": { "default": "/login" },
            "auth": { "default": "/main" }
          },
          "notFound": { "file": "frames/__notFound.baked" },
          "screens": {
            "/login": { "file": "frames/login.baked", "group": "guest" },
            "/main": { "file": "frames/main.baked", "group": "auth" },
            "/thread/$id": {
              "file": "frames/thread__param_id.baked",
              "params": ["id"],
              "search": ["id", "tab"]
            },
            "/thread/new": {
              "file": "frames/thread__new.baked"
            }
          }
        }"#;

        // Exact static `/thread/new` beats parameterized `/thread/$id`
        let exact = resolve_screen(Some("/thread/new"), Some("guest"), Some(manifest));
        assert_eq!(exact.screen.as_deref(), Some("/thread/new"));
        assert_eq!(
            exact.frame_rel_path.as_deref(),
            Some("frames/thread__new.baked")
        );
        assert!(exact.path_params.is_empty());

        // Dynamic `/thread/42` (with or without leading `/`) matches `/thread/$id` and extracts `id=42`
        let dyn_r = resolve_screen(Some("/thread/42"), Some("guest"), Some(manifest));
        assert_eq!(dyn_r.screen.as_deref(), Some("/thread/$id"));
        assert_eq!(
            dyn_r.frame_rel_path.as_deref(),
            Some("frames/thread__param_id.baked")
        );
        assert_eq!(
            dyn_r.path_params,
            vec![("id".to_string(), "42".to_string())]
        );
        assert!(dyn_r.allow_params);

        // Path `params.id` ("42") and query `search.id` ("filter-all") stay 100% separate!
        let query = vec![
            ("id".to_string(), "filter-all".to_string()),
            ("tab".to_string(), "files".to_string()),
            ("blocked".to_string(), "leak".to_string()),
        ];
        let merged = build_frame_params(&dyn_r, &query);
        assert!(merged.contains(&("params.id".to_string(), "42".to_string())));
        assert!(merged.contains(&("search.id".to_string(), "filter-all".to_string())));
        assert!(merged.contains(&("search.tab".to_string(), "files".to_string())));
        assert!(!merged.iter().any(|(k, _)| k.contains("blocked")));

        // Leading-slash normalization: `"login"` matches `"/login"`
        let norm = resolve_screen(Some("login"), Some("guest"), Some(manifest));
        assert_eq!(norm.screen.as_deref(), Some("/login"));
    }

    #[test]
    fn handles_missing_invalid_and_legacy_manifests() {
        let no_manifest = resolve_screen(None, None, None);
        assert_eq!(no_manifest.frame_rel_path.as_deref(), Some("frame.baked"));
        assert_eq!(no_manifest.error, None);

        let no_manifest_explicit = resolve_screen(Some("home"), None, None);
        assert_eq!(
            no_manifest_explicit.error,
            Some(ScreenResolveError::UnknownScreen("home".into()))
        );

        let invalid = resolve_screen(None, None, Some("{invalid"));
        assert_eq!(invalid.error, Some(ScreenResolveError::InvalidManifest));

        let legacy_null = resolve_screen(None, None, Some(r#"{"frame":null}"#));
        assert_eq!(legacy_null.error, Some(ScreenResolveError::NoFrameDeclared));

        let legacy_ok = resolve_screen(
            Some("home"),
            None,
            Some(r#"{"defaultScreen":"home","frame":{"file":"frames/home.baked"}}"#),
        );
        assert_eq!(legacy_ok.screen.as_deref(), Some("home"));
        assert_eq!(legacy_ok.frame_rel_path.as_deref(), Some("frames/home.baked"));
        assert!(legacy_ok.allow_params);
    }

    const TWO_LANGUAGES: &str = r#"{
      "app": "@shop/checkout",
      "locales": ["ko", "en"],
      "defaultScreen": "home",
      "notFound": { "file": "frames/__notFound.baked" },
      "screens": { "home": { "file": "frames/home.baked" } }
    }"#;

    fn open(screen: Option<&str>, languages: Languages<'_>) -> ResolvedScreen {
        super::resolve_screen(screen, None, Some(TWO_LANGUAGES), languages)
    }

    #[test]
    fn only_the_first_language_opens_a_baked_screen() {
        let system = |system| Languages { system, ..Languages::default() };
        let ko = open(None, system(&["ko-KR"]));
        assert_eq!(ko.locale.tag, "ko");
        assert_eq!(ko.frame_rel_path.as_deref(), Some("frames/home.baked"));

        // The screen opens without an error, and without the picture in the other language.
        for screen in [None, Some("home"), Some("missing")] {
            let en = open(screen, system(&["en-US"]));
            assert_eq!(en.locale.tag, "en");
            assert!(en.screen.is_some());
            assert_eq!((en.frame_rel_path, en.error), (None, None));
        }

        // A language the app does not have is the first one.
        let fr = open(None, system(&["fr-FR"]));
        assert_eq!(fr.locale.tag, "ko");
        assert!(fr.frame_rel_path.is_some());
    }

    #[test]
    fn a_screen_that_fails_closed_still_has_a_language() {
        let languages = Languages { host: "en", ..Languages::default() };
        let invalid = super::resolve_screen(None, None, Some("{invalid"), languages);
        assert_eq!(invalid.locale.tag, "en");
        assert_eq!(invalid.error, Some(ScreenResolveError::InvalidManifest));
        let missing = super::resolve_screen(None, None, None, languages);
        assert_eq!(missing.locale.tag, "en");
        assert_eq!(missing.frame_rel_path.as_deref(), Some("frame.baked"));
    }

    #[test]
    fn the_saved_language_belongs_to_one_app() {
        let key = |json: &str| saved_locale_key(json);
        assert_eq!(
            key(TWO_LANGUAGES).as_deref(),
            Some("BakeNativeAppLocale.@shop/checkout")
        );
        // Nothing to save: one language, no name (an older bundle), no manifest that can be read.
        assert_eq!(key(r#"{"app":"a","locales":["ko"]}"#), None);
        assert_eq!(key(r#"{"app":"a"}"#), None);
        assert_eq!(key(r#"{"locales":["ko","en"]}"#), None);
        assert_eq!(key(r#"{"app":"","locales":["ko","en"]}"#), None);
        assert_eq!(key("{invalid"), None);
    }
}
