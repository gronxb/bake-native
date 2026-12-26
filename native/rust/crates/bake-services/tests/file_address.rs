use std::borrow::Cow;

use bake_services::file_address::*;

const CASES: &str = include_str!("../../../../../tests/conformance/file-address/cases.json");

#[test]
fn every_case_of_every_system() {
    let cases: serde_json::Value = serde_json::from_str(CASES).unwrap();
    let mut wrong = Vec::new();
    for case in cases["read"].as_array().unwrap() {
        let mut address = case["address"].as_str().unwrap().to_owned();
        if let Some(insert) = case["insert"].as_array() {
            // As text of JS reaches Rust: a `str` cannot hold half of a surrogate pair.
            let [at, unit] = [&insert[0], &insert[1]].map(|number| number.as_u64().unwrap());
            let mut units: Vec<u16> = address.encode_utf16().collect();
            units.insert(at as usize, unit as u16);
            address = String::from_utf16_lossy(&units);
        }
        let got = path_on(&address, case["os"] == "windows");
        let right = match (&got, case["path"].as_str(), case["error"].as_str()) {
            (Ok(path), Some(want), None) => path == want,
            (Err(message), None, Some(part)) => message.contains(part),
            _ => false,
        };
        if !right {
            wrong.push(format!("{case} gave {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[test]
fn a_simple_address_is_not_copied() {
    for address in ["file:///r/a.png", "file:///r/é 한.png"] {
        assert!(matches!(path_on(address, false), Ok(Cow::Borrowed(_))), "{address}");
    }
}

#[test]
fn other_sources_are_no_file_addresses() {
    let cases: serde_json::Value = serde_json::from_str(CASES).unwrap();
    let wrong: Vec<_> = cases["other"].as_array().unwrap().iter().filter(|text| is_file_address(text.as_str().unwrap())).collect();
    assert!(wrong.is_empty(), "{wrong:?}");
    assert!(is_file_address("FILE:/r/a"));
}

#[test]
fn every_path_gets_its_address_and_the_address_is_the_path_again() {
    let cases: serde_json::Value = serde_json::from_str(CASES).unwrap();
    let mut wrong = Vec::new();
    for case in cases["write"].as_array().unwrap() {
        let (path, windows) = (case["path"].as_str().unwrap(), case["os"] == "windows");
        let got = address_on(path, windows);
        let right = match (&got, case["address"].as_str(), case["error"].as_str()) {
            (Ok(address), Some(want), None) => {
                let again = path_on(address, windows);
                address == want && again.is_ok_and(|again| if windows { again == path.replace('/', "\\") } else { again == path })
            }
            (Err(message), None, Some(part)) => message.contains(part),
            _ => false,
        };
        if !right {
            wrong.push(format!("{case} gave {got:?}"));
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[cfg(unix)]
#[test]
fn a_name_that_is_no_text_has_no_address() {
    use std::os::unix::ffi::OsStrExt;
    let path = std::path::Path::new(std::ffi::OsStr::from_bytes(b"/r/a\xffb"));
    assert_eq!(file_address(path), Err("the path is not UTF-8 text"));
    assert_eq!(address_or_path(path).unwrap_err(), "the path is not UTF-8 text: /r/a\u{fffd}b");
}

#[test]
fn a_file_without_an_address_is_given_as_its_path() {
    for path in [r"\\nas\photos\a#b.png", "a.txt"] {
        assert_eq!(address_or_path(std::path::Path::new(path)).as_deref(), Ok(path));
    }
    let own = std::env::temp_dir().join("a#b.png");
    assert_eq!(address_or_path(&own).unwrap(), file_address(&own).unwrap());
}
