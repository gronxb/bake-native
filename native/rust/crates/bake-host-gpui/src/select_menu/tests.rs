use super::*;

fn opt(value: &str, label: &str, disabled: bool, selected: bool) -> SelectMenuOption {
    SelectMenuOption {
        value: value.into(),
        label: label.into(),
        disabled,
        selected,
    }
}

#[test]
fn parse_select_menu_options_handles_values_labels_disabled_and_fallback_selection() {
    let payload = r#"{
        "options": [
            {"value": "system", "label": "System"},
            {"value": "dark", "label": "Dark mode"},
            {"value": "locked", "label": "Locked", "disabled": true},
            {"label": "Auto"},
            {"value": 42, "label": 42, "disabled": "true"},
            {"value": "ok", "label": "Ok", "disabled": "false"}
        ],
        "value": "dark"
    }"#;

    // Empty ctrl.value falls back to payload.value ("dark").
    let opts = parse_select_menu_options(payload, "").expect("parsed");
    assert_eq!(
        opts,
        vec![
            opt("system", "System", false, false),
            opt("dark", "Dark mode", false, true),
            opt("locked", "Locked", true, false),
            opt("Auto", "Auto", false, false),
            opt("42", "42", true, false),
            opt("ok", "Ok", false, false),
        ]
    );

    // Explicit ctrl.value overrides payload.value.
    let opts = parse_select_menu_options(payload, "system").expect("parsed");
    assert!(opts[0].selected);
    assert!(!opts[1].selected);

    // Unmatched value falls back to index 0 (matching SelectOptions::selected_label).
    let opts = parse_select_menu_options(payload, "missing").expect("parsed");
    assert!(opts[0].selected);

    // Boolean scalar values work too.
    let bool_payload = r#"{"options":[{"value":true,"label":false}]}"#;
    assert_eq!(
        parse_select_menu_options(bool_payload, "true"),
        Some(vec![opt("true", "false", false, true)])
    );

    // Invalid or empty payloads return None.
    assert_eq!(parse_select_menu_options("not json", ""), None);
    assert_eq!(parse_select_menu_options(r#"{"options":[]}"#, ""), None);
    assert_eq!(parse_select_menu_options(r#"{"value":"a"}"#, ""), None);
    assert_eq!(parse_select_menu_options(r#"{"options":["bad"]}"#, ""), None);
}

#[test]
fn classify_select_key_maps_open_step_and_modifier_rules() {
    assert_eq!(
        classify_select_key(" ", false, false, false),
        Some(SelectKeyAction::OpenMenu)
    );
    assert_eq!(
        classify_select_key("Enter", false, false, false),
        Some(SelectKeyAction::OpenMenu)
    );
    assert_eq!(
        classify_select_key("ArrowDown", true, false, false),
        Some(SelectKeyAction::OpenMenu)
    );
    assert_eq!(
        classify_select_key("ArrowUp", true, false, false),
        Some(SelectKeyAction::OpenMenu)
    );
    assert_eq!(classify_select_key(" ", true, false, false), None);

    assert_eq!(
        classify_select_key("ArrowDown", false, false, false),
        Some(SelectKeyAction::Step(SelectStep::Next))
    );
    assert_eq!(
        classify_select_key("ArrowUp", false, false, false),
        Some(SelectKeyAction::Step(SelectStep::Prev))
    );
    assert_eq!(
        classify_select_key("Home", false, false, false),
        Some(SelectKeyAction::Step(SelectStep::First))
    );
    assert_eq!(
        classify_select_key("End", false, false, false),
        Some(SelectKeyAction::Step(SelectStep::Last))
    );

    // Ctrl and Meta shortcuts are never consumed by select.
    assert_eq!(classify_select_key("ArrowDown", false, true, false), None);
    assert_eq!(classify_select_key("Enter", false, false, true), None);
    assert_eq!(classify_select_key("a", false, false, false), None);
}

#[test]
fn step_select_option_skips_disabled_clamps_bounds_and_handles_unselected() {
    let opts = vec![
        opt("a", "A", false, true),
        opt("b", "B", true, false),
        opt("c", "C", false, false),
        opt("d", "D", true, false),
    ];

    assert_eq!(step_select_option(&opts, SelectStep::Next), Some("c"));
    assert_eq!(step_select_option(&opts, SelectStep::Prev), None);
    assert_eq!(step_select_option(&opts, SelectStep::First), None);
    assert_eq!(step_select_option(&opts, SelectStep::Last), Some("c"));

    let at_c = vec![
        opt("a", "A", false, false),
        opt("b", "B", true, false),
        opt("c", "C", false, true),
        opt("d", "D", true, false),
    ];
    assert_eq!(step_select_option(&at_c, SelectStep::Next), None);
    assert_eq!(step_select_option(&at_c, SelectStep::Prev), Some("a"));
    assert_eq!(step_select_option(&at_c, SelectStep::First), Some("a"));
    assert_eq!(step_select_option(&at_c, SelectStep::Last), None);

    // No option marked selected yet: Next/First pick first enabled, Prev/Last pick last enabled.
    let none_selected = vec![
        opt("x", "X", true, false),
        opt("a", "A", false, false),
        opt("b", "B", false, false),
    ];
    assert_eq!(step_select_option(&none_selected, SelectStep::Next), Some("a"));
    assert_eq!(step_select_option(&none_selected, SelectStep::Prev), Some("b"));
    assert_eq!(step_select_option(&none_selected, SelectStep::First), Some("a"));
    assert_eq!(step_select_option(&none_selected, SelectStep::Last), Some("b"));

    // Step Next from index 1 to index 2 (kills i + 1 -> i * 1 and i - 1).
    let mid = vec![
        opt("a", "A", false, false),
        opt("b", "B", false, true),
        opt("c", "C", false, false),
    ];
    assert_eq!(step_select_option(&mid, SelectStep::Next), Some("c"));

    // Duplicate value produces no change.
    let dup = vec![opt("same", "One", false, true), opt("same", "Two", false, false)];
    assert_eq!(step_select_option(&dup, SelectStep::Next), None);

    // All disabled produces no change.
    let all_disabled = vec![opt("a", "A", true, true), opt("b", "B", true, false)];
    assert_eq!(step_select_option(&all_disabled, SelectStep::Next), None);
}

#[test]
fn command_id_mapping_selection_resolution_and_mnemonic_escaping() {
    assert_eq!(menu_command_id(0), Some(1));
    assert_eq!(menu_command_id(65534), Some(65535));
    assert_eq!(menu_command_id(65535), None);

    let opts = vec![
        opt("system", "System", false, true),
        opt("dark", "Dark & Dim", false, false),
        opt("locked", "Locked", true, false),
    ];
    assert_eq!(resolve_menu_option(&opts, 0), None);
    assert_eq!(resolve_menu_option(&opts, 1), Some(&opts[0]));
    assert_eq!(resolve_menu_option(&opts, 2), Some(&opts[1]));
    assert_eq!(resolve_menu_option(&opts, 3), None);
    assert_eq!(resolve_menu_option(&opts, 4), None);

    assert_eq!(resolve_menu_selection(&opts, 0), None);
    assert_eq!(resolve_menu_selection(&opts, 1), Some("system"));
    assert_eq!(resolve_menu_selection(&opts, 2), Some("dark"));
    assert_eq!(resolve_menu_selection(&opts, 3), None);
    assert_eq!(resolve_menu_selection(&opts, 4), None);

    assert_eq!(escape_win32_menu_label("Plain"), "Plain");
    assert_eq!(escape_win32_menu_label("Black & White"), "Black && White");
    assert_eq!(escape_win32_menu_label("A&B&C"), "A&&B&&C");
}

#[test]
fn validate_menu_selection_tracks_snapshot_option_across_live_mutations() {
    let snapshot = vec![
        opt("system", "System", false, true),
        opt("dark", "Dark mode", false, false),
        opt("light", "Light mode", false, false),
    ];
    // User picked command ID 2 ("Dark mode", value "dark") from the open-time snapshot.
    let picked = resolve_menu_option(&snapshot, 2).expect("snapshot option");
    assert_eq!(picked.value, "dark");
    assert_eq!(picked.label, "Dark mode");

    // Prepending an item at index 0 shifts "Dark mode" to index 2; still validates to "dark",
    // never to the newly shifted item at index 1 ("system").
    let prepended = vec![
        opt("auto", "Auto", false, false),
        opt("system", "System", false, true),
        opt("dark", "Dark mode", false, false),
        opt("light", "Light mode", false, false),
    ];
    assert_eq!(
        validate_menu_selection(&prepended, &picked.value, &picked.label),
        Some("dark")
    );

    // Removing index 0 shifts "Dark mode" to index 0; still validates to "dark".
    let shifted_up = vec![
        opt("dark", "Dark mode", false, false),
        opt("light", "Light mode", false, false),
    ];
    assert_eq!(
        validate_menu_selection(&shifted_up, &picked.value, &picked.label),
        Some("dark")
    );

    // Removing "Dark mode" completely rejects the choice (never picks "Light mode" shifted into its slot).
    let removed = vec![
        opt("system", "System", false, true),
        opt("light", "Light mode", false, false),
    ];
    assert_eq!(
        validate_menu_selection(&removed, &picked.value, &picked.label),
        None
    );

    // Disabling "Dark mode" while open rejects the choice.
    let disabled = vec![
        opt("system", "System", false, true),
        opt("dark", "Dark mode", true, false),
        opt("light", "Light mode", false, false),
    ];
    assert_eq!(
        validate_menu_selection(&disabled, &picked.value, &picked.label),
        None
    );

    // Reassigning the same value to a different label (e.g. re-indexed options) rejects the choice.
    let reindexed = vec![
        opt("system", "Auto", false, false),
        opt("dark", "System", false, true),
        opt("light", "Dark mode", false, false),
    ];
    assert_eq!(
        validate_menu_selection(&reindexed, &picked.value, &picked.label),
        None
    );
}

#[test]
fn select_menu_request_identity_preserves_key_layout_id_and_epoch() {
    let req = SelectMenuRequest {
        node_key: 0x1234,
        layout_id: 99,
        document_epoch: 7,
        frame: Frame::default(),
        current_value: "system".into(),
        options: vec![opt("system", "System", false, true)],
    };
    assert_eq!(
        req.identity(),
        OpenSelectIdentity {
            node_key: 0x1234,
            layout_id: 99,
            document_epoch: 7,
        }
    );
}

#[test]
fn compute_menu_anchor_applies_titlebar_offset_dpi_scale_and_client_origin() {
    let frame = Frame {
        x: 20.0,
        y: 100.0,
        w: 140.0,
        h: 34.0,
    };
    assert_eq!(
        compute_menu_anchor(frame, 34.0, 1.5, (300, 200)),
        MenuAnchor {
            x: 330,
            y: 452,
            exclude_left: 330,
            exclude_top: 401,
            exclude_right: 540,
            exclude_bottom: 452,
        }
    );

    // Non-positive or non-finite scale falls back to 1.0, negative dimensions clamp to 0.
    assert_eq!(
        compute_menu_anchor(
            Frame {
                x: 10.0,
                y: 20.0,
                w: -5.0,
                h: -2.0,
            },
            0.0,
            0.0,
            (100, 50)
        ),
        MenuAnchor {
            x: 110,
            y: 70,
            exclude_left: 110,
            exclude_top: 70,
            exclude_right: 110,
            exclude_bottom: 70,
        }
    );
    assert_eq!(
        compute_menu_anchor(frame, 0.0, f64::NAN, (0, 0)),
        MenuAnchor {
            x: 20,
            y: 134,
            exclude_left: 20,
            exclude_top: 100,
            exclude_right: 160,
            exclude_bottom: 134,
        }
    );
    assert_eq!(
        compute_menu_anchor(frame, 0.0, -2.0, (0, 0)),
        MenuAnchor {
            x: 20,
            y: 134,
            exclude_left: 20,
            exclude_top: 100,
            exclude_right: 160,
            exclude_bottom: 134,
        }
    );
    assert_eq!(
        compute_menu_anchor(frame, 0.0, f64::INFINITY, (0, 0)),
        MenuAnchor {
            x: 20,
            y: 134,
            exclude_left: 20,
            exclude_top: 100,
            exclude_right: 160,
            exclude_bottom: 134,
        }
    );
}
