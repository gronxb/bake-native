//! The desktop runner's command line, parsed without touching the process or the disk.
//!
//! The grammar is lenient on purpose: an unknown `--flag` and a flag that lacks its value are
//! skipped, because the OS and launchers add arguments of their own. Explicit title bar
//! modes and argument files are validated before opening the window.

use std::io;
use std::path::PathBuf;

/// What the command line asked for. `None` leaves the default (`Shell.json`, the environment).
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Options {
    /// `--bundle <app.hbc|app.js|dir>`, or the first plain argument.
    pub bundle: Option<String>,
    pub baked: Option<String>,
    pub screen: Option<String>,
    pub params: Option<String>,
    pub title: Option<String>,
    pub title_bar: Option<String>,
    pub width: Option<f32>,
    pub height: Option<f32>,
    pub font_scale: Option<f32>,
    /// `--color-scheme light|dark`: true is dark.
    pub dark: Option<bool>,
    pub dev_server: Option<String>,
    pub launch_report: Option<PathBuf>,
    pub plugins: Vec<PathBuf>,
    /// `--fresh-state`: forget what earlier launches of this bundle saved.
    pub fresh_state: bool,
}

/// Parse the arguments after the program name. Where an option repeats, the last one wins.
///
/// `--args-file <path>` is replaced, where it stands, by the arguments in that file (a JSON array
/// of strings), read with `read_file`. So an argument after it overrides the file, and the file
/// overrides what came before it.
pub(crate) fn parse_args(
    args: &[String],
    read_file: &dyn Fn(&str) -> io::Result<String>,
) -> Result<Options, String> {
    parse_expanded(&expand_args_files(args, read_file)?)
}

fn expand_args_files(
    args: &[String],
    read_file: &dyn Fn(&str) -> io::Result<String>,
) -> Result<Vec<String>, String> {
    let mut out = Vec::with_capacity(args.len());
    let mut rest = args.iter();
    while let Some(arg) = rest.next() {
        if arg != "--args-file" {
            out.push(arg.clone());
            continue;
        }
        let path = rest.next().ok_or("--args-file needs a path")?;
        let text = read_file(path).map_err(|e| format!("cannot read --args-file {path}: {e}"))?;
        let file_args: Vec<String> = serde_json::from_str(&text)
            .map_err(|e| format!("--args-file {path} is not a JSON array of strings: {e}"))?;
        if file_args.iter().any(|a| a == "--args-file") {
            return Err(format!("--args-file {path} cannot name another --args-file"));
        }
        out.extend(file_args);
    }
    Ok(out)
}

/// A Cocoa defaults argument (`-ApplePersistenceIgnoreState YES`, `-AppleLanguages (en)`): AppKit
/// reads these `-Name value` pairs from the command line itself, so they are never ours.
fn is_cocoa_default(arg: &str) -> bool {
    arg.len() > 1 && arg.starts_with('-') && !arg.starts_with("--")
}

pub(crate) fn is_title_bar_mode(mode: &str) -> bool {
    matches!(mode, "system" | "hidden" | "overlay")
}

fn parse_expanded(args: &[String]) -> Result<Options, String> {
    let mut o = Options::default();
    let mut i = 0;
    while i < args.len() {
        let arg = args[i].as_str();
        let value = args.get(i + 1);
        let mut used_value = true;
        match (arg, value) {
            ("--bundle", Some(v)) => o.bundle = Some(v.clone()),
            ("--baked", Some(v)) => o.baked = Some(v.clone()),
            ("--screen", Some(v)) => o.screen = Some(v.clone()),
            ("--params", Some(v)) => o.params = Some(v.clone()),
            ("--title", Some(v)) => o.title = Some(v.clone()),
            ("--title-bar", Some(v)) if is_title_bar_mode(v) => o.title_bar = Some(v.clone()),
            ("--title-bar", _) => return Err("--title-bar requires system, overlay or hidden".into()),
            (flag, _) if flag.starts_with("--title-bar=") => {
                return Err("use --title-bar system, --title-bar overlay or --title-bar hidden".into());
            }
            ("--width", Some(v)) => o.width = v.parse().ok().or(o.width),
            ("--height", Some(v)) => o.height = v.parse().ok().or(o.height),
            ("--font-scale", Some(v)) => {
                o.font_scale = bake_host_gpui::font_scale::parse_font_scale_str(v).or(o.font_scale);
            }
            ("--color-scheme", Some(v)) => {
                o.dark = bake_host_gpui::color_scheme::parse_color_scheme(v).or(o.dark);
            }
            ("--dev-server", Some(v)) => o.dev_server = Some(v.clone()),
            ("--launch-report", Some(v)) => o.launch_report = Some(PathBuf::from(v)),
            ("--plugin", Some(v)) => o.plugins.push(PathBuf::from(v)),
            ("--fresh-state", _) => {
                o.fresh_state = true;
                used_value = false;
            }
            // The process serial number old macOS launchers pass: one argument, no value.
            (psn, _) if psn.starts_with("-psn_") => used_value = false,
            (name, v) if is_cocoa_default(name) => {
                used_value = v.is_some_and(|v| !v.starts_with("--"));
            }
            (path, _) if o.bundle.is_none() && !path.starts_with("--") => {
                o.bundle = Some(path.to_owned());
                used_value = false;
            }
            _ => used_value = false,
        }
        i += if used_value { 2 } else { 1 };
    }
    Ok(o)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn strings(args: &[&str]) -> Vec<String> {
        args.iter().map(|a| (*a).to_owned()).collect()
    }

    fn no_files(path: &str) -> io::Result<String> {
        Err(io::Error::new(io::ErrorKind::NotFound, format!("no file {path}")))
    }

    fn parse(args: &[&str]) -> Options {
        parse_args(&strings(args), &no_files).unwrap()
    }

    #[test]
    fn every_option_is_read_and_the_last_one_wins() {
        let o = parse(&[
            "--bundle", "a", "--baked", "f.baked", "--screen", "home", "--params", "{\"id\":1}",
            "--title-bar", "system",
            "--title", "T", "--width", "402", "--height", "874", "--font-scale", "1.5", "--color-scheme", "dark",
            "--dev-server", "127.0.0.1:9",
            "--launch-report", "r.json", "--plugin", "p1", "--plugin", "p2", "--fresh-state",
            "--bundle", "b", "--width", "500",
        ]);
        assert_eq!(
            o,
            Options {
                bundle: Some("b".into()),
                baked: Some("f.baked".into()),
                screen: Some("home".into()),
                params: Some("{\"id\":1}".into()),
                title: Some("T".into()),
                title_bar: Some("system".into()),
                width: Some(500.0),
                height: Some(874.0),
                font_scale: Some(1.5),
                dark: Some(true),
                dev_server: Some("127.0.0.1:9".into()),
                launch_report: Some(PathBuf::from("r.json")),
                plugins: vec![PathBuf::from("p1"), PathBuf::from("p2")],
                fresh_state: true,
            }
        );
        assert_eq!(parse(&[]), Options::default());
    }

    #[test]
    fn title_bar_uses_argument_order_and_rejects_missing_or_invalid_modes() {
        let file = |_: &str| Ok(r#"["--title-bar","overlay"]"#.to_owned());
        let mut args = strings(&["--title-bar", "system", "--args-file", "launch.json"]);
        assert_eq!(parse_args(&args, &file).unwrap().title_bar.as_deref(), Some("overlay"));
        args.extend(strings(&["--title-bar", "hidden"]));
        assert_eq!(parse_args(&args, &file).unwrap().title_bar.as_deref(), Some("hidden"));
        for args in [
            strings(&["--title-bar"]),
            strings(&["--title-bar", "wrong"]),
            strings(&["--title-bar=wrong"]),
            strings(&["--title-bar", "--fresh-state"]),
        ] {
            assert!(parse_args(&args, &no_files).unwrap_err().contains("--title-bar"));
        }
        let invalid = |_: &str| Ok(r#"["--title-bar","wrong"]"#.to_owned());
        assert!(parse_args(&args, &invalid).unwrap_err().contains("--title-bar"));
    }

    #[test]
    fn the_first_plain_argument_is_the_bundle_unless_one_is_set() {
        assert_eq!(parse(&["dist/windows"]).bundle.as_deref(), Some("dist/windows"));
        assert_eq!(parse(&["first", "second"]).bundle.as_deref(), Some("first"));
        assert_eq!(parse(&["--bundle", "named", "plain"]).bundle.as_deref(), Some("named"));
        assert_eq!(parse(&["plain", "--bundle", "named"]).bundle.as_deref(), Some("named"));
    }

    #[test]
    fn unknown_flags_missing_values_and_bad_numbers_are_skipped() {
        let o = parse(&["--verbose", "--width", "wide", "--height", "600", "--height", "", "--screen"]);
        assert_eq!(o, Options { height: Some(600.0), ..Options::default() });
        // A plain argument after an unknown flag is still the bundle.
        assert_eq!(parse(&["--verbose", "app.hbc"]).bundle.as_deref(), Some("app.hbc"));
    }

    #[test]
    fn cocoa_defaults_arguments_are_never_the_bundle() {
        let o = parse(&[
            "-ApplePersistenceIgnoreState", "YES", "-NSDocumentRevisionsDebugMode", "YES",
            "-AppleLanguages", "(en)", "--bundle", "dist/mac",
        ]);
        assert_eq!(o, Options { bundle: Some("dist/mac".into()), ..Options::default() });

        // With no `--bundle`, neither the name nor its value is taken as the bundle path.
        assert_eq!(parse(&["-ApplePersistenceIgnoreState", "YES"]), Options::default());
        assert_eq!(
            parse(&["-ApplePersistenceIgnoreState", "YES", "app.hbc"]).bundle.as_deref(),
            Some("app.hbc")
        );
        // A name with no value does not swallow the option after it, and may come last.
        let o = parse(&["-NSQuitAlwaysKeepsWindows", "--screen", "home", "-AppleLocale"]);
        assert_eq!(o, Options { screen: Some("home".into()), ..Options::default() });
        // A process serial number stands alone.
        assert_eq!(parse(&["-psn_0_12345", "app.hbc"]).bundle.as_deref(), Some("app.hbc"));
        // A lone dash is a plain argument, as before.
        assert_eq!(parse(&["-"]).bundle.as_deref(), Some("-"));
    }

    #[test]
    fn an_args_file_is_read_in_place_so_later_arguments_win() {
        let read = |path: &str| -> io::Result<String> {
            assert_eq!(path, "launch.json");
            Ok(r#"["--bundle", "from-file", "--screen", "file-screen", "--width", "402", "--fresh-state"]"#.to_owned())
        };
        let o = parse_args(
            &strings(&["--bundle", "before", "--height", "874", "--args-file", "launch.json", "--screen", "after"]),
            &read,
        )
        .unwrap();
        assert_eq!(
            o,
            Options {
                bundle: Some("from-file".into()),
                screen: Some("after".into()),
                width: Some(402.0),
                height: Some(874.0),
                fresh_state: true,
                ..Options::default()
            }
        );

        // Cocoa arguments around the file and an empty file change nothing.
        let empty = |_: &str| -> io::Result<String> { Ok("[]".to_owned()) };
        let o = parse_args(&strings(&["-ApplePersistenceIgnoreState", "YES", "--args-file", "e.json"]), &empty);
        assert_eq!(o, Ok(Options::default()));
    }

    #[test]
    fn a_bad_args_file_is_an_error_that_names_the_file() {
        let err = |args: &[&str], read: &dyn Fn(&str) -> io::Result<String>| {
            parse_args(&strings(args), read).unwrap_err()
        };
        assert_eq!(err(&["--args-file"], &no_files), "--args-file needs a path");

        let missing = err(&["--args-file", "gone.json"], &no_files);
        assert!(missing.starts_with("cannot read --args-file gone.json: "), "{missing}");

        for text in ["not json", r#"{"bundle":"x"}"#, r#"["--width", 402]"#, ""] {
            let message = err(&["--args-file", "bad.json"], &|_| Ok(text.to_owned()));
            assert!(
                message.starts_with("--args-file bad.json is not a JSON array of strings: "),
                "{text:?} -> {message}"
            );
        }

        let nested = err(&["--args-file", "outer.json"], &|_| Ok(r#"["--args-file", "inner.json"]"#.to_owned()));
        assert_eq!(nested, "--args-file outer.json cannot name another --args-file");
    }
}
