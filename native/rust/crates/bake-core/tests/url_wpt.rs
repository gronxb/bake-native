#![cfg(feature = "url-ffi")]

use bake_core::url_ffi::{
    BakeUrl, PART_HASH, PART_HOST, PART_HOSTNAME, PART_HREF, PART_ORIGIN, PART_PASSWORD,
    PART_PATHNAME, PART_PORT, PART_PROTOCOL, PART_SEARCH, PART_USERNAME, bake_url_form_encode,
    bake_url_form_parse, bake_url_free, bake_url_get, bake_url_parse, bake_url_set,
};
use serde_json::Value;
use std::path::PathBuf;
use std::ptr;

fn wpt_path(file: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../../../tests/conformance/wpt")
        .join(file)
}

fn load_json(file: &str) -> Value {
    let path = wpt_path(file);
    let raw = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    serde_json::from_str(&raw)
        .unwrap_or_else(|e| panic!("failed to parse {}: {e}", path.display()))
}

fn parse_url(input: &str, base: Option<&str>) -> *mut BakeUrl {
    unsafe {
        match base {
            Some(b) => bake_url_parse(input.as_ptr(), input.len(), b.as_ptr(), b.len(), 1),
            None => bake_url_parse(input.as_ptr(), input.len(), ptr::null(), 0, 0),
        }
    }
}

fn get_part(u: *const BakeUrl, part: u32) -> String {
    let mut buf = vec![0u8; 512];
    let n = unsafe { bake_url_get(u, part, buf.as_mut_ptr(), buf.len()) };
    if n > buf.len() {
        buf.resize(n, 0);
        unsafe { bake_url_get(u, part, buf.as_mut_ptr(), buf.len()) };
    }
    String::from_utf8(buf[..n].to_vec()).expect("valid utf8")
}

fn set_part(u: *mut BakeUrl, part: u32, val: &str) -> u8 {
    unsafe { bake_url_set(u, part, val.as_ptr(), val.len()) }
}

fn part_code(name: &str) -> u32 {
    match name {
        "href" => PART_HREF,
        "origin" => PART_ORIGIN,
        "protocol" => PART_PROTOCOL,
        "username" => PART_USERNAME,
        "password" => PART_PASSWORD,
        "host" => PART_HOST,
        "hostname" => PART_HOSTNAME,
        "port" => PART_PORT,
        "pathname" => PART_PATHNAME,
        "search" => PART_SEARCH,
        "hash" => PART_HASH,
        other => panic!("unknown URL part: {other}"),
    }
}

fn form_roundtrip_search_params(search: &str) -> String {
    let raw = search.strip_prefix('?').unwrap_or(search);
    if raw.is_empty() {
        return String::new();
    }
    let mut buf = vec![0u8; 1024];
    let mut need = unsafe { bake_url_form_parse(raw.as_ptr(), raw.len(), buf.as_mut_ptr(), buf.len()) };
    if need > buf.len() {
        buf.resize(need, 0);
        need = unsafe { bake_url_form_parse(raw.as_ptr(), raw.len(), buf.as_mut_ptr(), buf.len()) };
    }
    let mut out = vec![0u8; 1024];
    let mut enc_need =
        unsafe { bake_url_form_encode(buf.as_ptr(), need, out.as_mut_ptr(), out.len()) };
    if enc_need > out.len() {
        out.resize(enc_need, 0);
        enc_need = unsafe { bake_url_form_encode(buf.as_ptr(), need, out.as_mut_ptr(), out.len()) };
    }
    String::from_utf8(out[..enc_need].to_vec()).expect("valid utf8")
}

#[test]
fn wpt_urltestdata() {
    let data = load_json("urltestdata.json");
    let arr = data.as_array().expect("urltestdata array");
    let component_keys = [
        "href", "protocol", "username", "password", "host", "hostname", "port", "pathname",
        "search", "hash",
    ];
    let mut total = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for (idx, item) in arr.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };
        total += 1;
        let input = obj["input"].as_str().expect("input string");
        let base = obj.get("base").and_then(|v| v.as_str());
        let expect_failure = obj.get("failure").and_then(|v| v.as_bool()).unwrap_or(false);

        let u = parse_url(input, base);
        if expect_failure {
            if !u.is_null() {
                let got_href = get_part(u, PART_HREF);
                unsafe { bake_url_free(u) };
                failures.push(format!(
                    "idx={idx} input={input:?} base={base:?}: expected failure, parsed as {got_href:?}"
                ));
            }
            continue;
        }

        if u.is_null() {
            failures.push(format!(
                "idx={idx} input={input:?} base={base:?}: expected success ({:?}), got null",
                obj["href"]
            ));
            continue;
        }

        for key in component_keys {
            let expected = obj[key].as_str().expect("component string");
            let actual = get_part(u, part_code(key));
            if actual != expected {
                failures.push(format!(
                    "idx={idx} input={input:?} base={base:?} .{key}: expected {expected:?}, got {actual:?}"
                ));
                break;
            }
        }
        if let Some(expected_origin) = obj.get("origin").and_then(|v| v.as_str()) {
            let actual_origin = get_part(u, PART_ORIGIN);
            if actual_origin != expected_origin {
                failures.push(format!(
                    "idx={idx} input={input:?} base={base:?} .origin: expected {expected_origin:?}, got {actual_origin:?}"
                ));
            }
        }
        if let Some(expected_sp) = obj.get("searchParams").and_then(|v| v.as_str()) {
            let actual_sp = form_roundtrip_search_params(&get_part(u, PART_SEARCH));
            if actual_sp != expected_sp {
                failures.push(format!(
                    "idx={idx} input={input:?} base={base:?} .searchParams: expected {expected_sp:?}, got {actual_sp:?}"
                ));
            }
        }
        unsafe { bake_url_free(u) };
    }

    assert!(
        failures.is_empty(),
        "WPT urltestdata: {}/{total} failed:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn wpt_setters_tests() {
    let data = load_json("setters_tests.json");
    let obj = data.as_object().expect("setters_tests object");
    let mut total = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for (prop, val) in obj {
        if prop == "comment" {
            continue;
        }
        let cases = val.as_array().expect("setter cases array");
        let setter_part = part_code(prop);
        for (idx, tc) in cases.iter().enumerate() {
            total += 1;
            let href = tc["href"].as_str().expect("href");
            let new_value = tc["new_value"].as_str().expect("new_value");
            let expected_map = tc["expected"].as_object().expect("expected object");

            let u = parse_url(href, None);
            assert!(
                !u.is_null(),
                "setters.{prop}[{idx}]: initial href {href:?} failed to parse"
            );
            set_part(u, setter_part, new_value);
            for (ek, ev) in expected_map {
                let expected = ev.as_str().expect("expected string");
                let actual = get_part(u, part_code(ek));
                if actual != expected {
                    failures.push(format!(
                        "{prop}[{idx}] href={href:?} new_value={new_value:?} .{ek}: expected {expected:?}, got {actual:?}"
                    ));
                    break;
                }
            }
            unsafe { bake_url_free(u) };
        }
    }

    assert!(
        failures.is_empty(),
        "WPT setters_tests: {}/{total} failed:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

#[test]
fn wpt_toascii() {
    let data = load_json("toascii.json");
    let arr = data.as_array().expect("toascii array");
    let mut total = 0usize;
    let mut failures: Vec<String> = Vec::new();

    for (idx, item) in arr.iter().enumerate() {
        let Some(obj) = item.as_object() else {
            continue;
        };
        total += 1;
        let input = obj["input"].as_str().expect("input");
        let output = obj["output"].as_str();
        let full = format!("https://{input}/x");

        let u = parse_url(&full, None);
        match output {
            Some(expected) => {
                if u.is_null() {
                    failures.push(format!(
                        "ctor idx={idx} input={input:?}: expected {expected:?}, got null"
                    ));
                } else {
                    let host = get_part(u, PART_HOST);
                    let hostname = get_part(u, PART_HOSTNAME);
                    let pathname = get_part(u, PART_PATHNAME);
                    let href = get_part(u, PART_HREF);
                    let expected_href = format!("https://{expected}/x");
                    if host != expected
                        || hostname != expected
                        || pathname != "/x"
                        || href != expected_href
                    {
                        failures.push(format!(
                            "ctor idx={idx} input={input:?}: expected {expected:?}, got host={host:?} href={href:?}"
                        ));
                    }
                    unsafe { bake_url_free(u) };
                }
            }
            None => {
                if !u.is_null() {
                    let got_href = get_part(u, PART_HREF);
                    unsafe { bake_url_free(u) };
                    failures.push(format!(
                        "ctor idx={idx} input={input:?}: expected failure, parsed as {got_href:?}"
                    ));
                }
            }
        }

        for (prop, part) in [("host", PART_HOST), ("hostname", PART_HOSTNAME)] {
            let u = parse_url("https://x/x", None);
            assert!(!u.is_null());
            set_part(u, part, input);
            let actual = get_part(u, part);
            let expected = output.unwrap_or("x");
            if actual != expected {
                failures.push(format!(
                    "setter.{prop} idx={idx} input={input:?}: expected {expected:?}, got {actual:?}"
                ));
            }
            unsafe { bake_url_free(u) };
        }
    }

    assert!(
        failures.is_empty(),
        "WPT toascii: {}/{total} failed:\n{}",
        failures.len(),
        failures.join("\n")
    );
}
