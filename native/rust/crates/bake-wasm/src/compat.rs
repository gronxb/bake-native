//! Parameter sentinel scanning for Studio previews.

use crate::dto::DetectedParam;

const PARAM_SENTINEL_START: &str = "\u{001E}bn:param:";
const PARAM_SENTINEL_SEP: char = '\u{001F}';
const PARAM_SENTINEL_END: char = '\u{001E}';

pub(crate) fn scan_detected_params(strings: &str) -> Vec<DetectedParam> {
    let mut out: Vec<DetectedParam> = Vec::new();
    let mut rest = strings;
    while let Some(start_idx) = rest.find(PARAM_SENTINEL_START) {
        let after = &rest[start_idx + PARAM_SENTINEL_START.len()..];
        let Some(end_idx) = after.find(PARAM_SENTINEL_END) else {
            break;
        };
        let body = &after[..end_idx];
        let (key, fallback) = match body.find(PARAM_SENTINEL_SEP) {
            Some(sep) => (&body[..sep], &body[sep + PARAM_SENTINEL_SEP.len_utf8()..]),
            None => (body, ""),
        };
        if !key.is_empty() && !out.iter().any(|p| p.key == key) {
            out.push(DetectedParam {
                key: key.to_owned(),
                fallback: fallback.to_owned(),
            });
        }
        rest = &after[end_idx + PARAM_SENTINEL_END.len_utf8()..];
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_unique_params_with_and_without_fallbacks() {
        let input = concat!(
            "prefix ",
            "\u{001E}bn:param:name\u{001F}World\u{001E}",
            " mid ",
            "\u{001E}bn:param:name\u{001F}Duplicate\u{001E}",
            " ",
            "\u{001E}bn:param:count\u{001E}",
            " ",
            "\u{001E}bn:param:\u{001F}empty_key\u{001E}",
            " ",
            "\u{001E}bn:param:unterminated"
        );
        let params = scan_detected_params(input);
        assert_eq!(params.len(), 2);
        assert_eq!(params[0].key, "name");
        assert_eq!(params[0].fallback, "World");
        assert_eq!(params[1].key, "count");
        assert_eq!(params[1].fallback, "");
    }
}
