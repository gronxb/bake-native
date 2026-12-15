// A release build is a Windows GUI app, so no console window opens beside it. It still writes
// logs and uncaught errors to stderr (see `bake_host_gpui::console`).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

include!("desktop/app.rs");
