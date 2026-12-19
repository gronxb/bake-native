//! JSON wire format for plugin arguments, results and errors.
use bake_jsi::JsiValue;
use serde_json::{Map, Number, Value};

const BYTES_TAG_KEY: &str = "$bakeBytes";

/// Encode a `JsiValue` into JSON, preserving integral numbers and binary `Bytes` payloads.
pub fn encode_jsi_value(value: &JsiValue) -> Value {
    match value {
        JsiValue::Undefined | JsiValue::Null => Value::Null,
        JsiValue::Bool(b) => Value::Bool(*b),
        JsiValue::Number(n) => {
            if !n.is_finite() {
                Value::Null
            } else if n.fract() == 0.0 && *n >= (i64::MIN as f64) && *n < (i64::MAX as f64) {
                Value::Number(Number::from(*n as i64))
            } else {
                Number::from_f64(*n)
                    .map(Value::Number)
                    .unwrap_or(Value::Null)
            }
        }
        JsiValue::String(s) => Value::String(s.clone()),
        JsiValue::Bytes(bytes) => {
            let mut obj = Map::with_capacity(1);
            obj.insert(
                BYTES_TAG_KEY.to_owned(),
                Value::String(base64_encode(bytes)),
            );
            Value::Object(obj)
        }
        JsiValue::Array(items) => Value::Array(items.iter().map(encode_jsi_value).collect()),
        JsiValue::Object(pairs) => {
            let mut obj = Map::with_capacity(pairs.len());
            for (k, v) in pairs {
                obj.insert(k.clone(), encode_jsi_value(v));
            }
            Value::Object(obj)
        }
    }
}

/// Decode JSON returned by a plugin back into a `JsiValue`, restoring tagged binary payloads.
pub fn decode_jsi_value(value: &Value) -> JsiValue {
    match value {
        Value::Null => JsiValue::Null,
        Value::Bool(b) => JsiValue::Bool(*b),
        Value::Number(n) => JsiValue::Number(n.as_f64().unwrap_or(0.0)),
        Value::String(s) => JsiValue::String(s.clone()),
        Value::Array(items) => JsiValue::Array(items.iter().map(decode_jsi_value).collect()),
        Value::Object(map) => {
            if map.len() == 1 {
                if let Some(Value::String(encoded)) = map.get(BYTES_TAG_KEY) {
                    if let Some(bytes) = base64_decode(encoded) {
                        return JsiValue::Bytes(bytes);
                    }
                }
            }
            JsiValue::Object(
                map.iter()
                    .map(|(k, v)| (k.clone(), decode_jsi_value(v)))
                    .collect(),
            )
        }
    }
}

pub(super) fn encode_args(args: &[JsiValue]) -> Vec<u8> {
    let array = Value::Array(args.iter().map(encode_jsi_value).collect());
    serde_json::to_vec(&array).unwrap_or_else(|_| b"[]".to_vec())
}

pub(super) fn decode_payload(bytes: &[u8]) -> Result<JsiValue, String> {
    if bytes.is_empty() {
        return Ok(JsiValue::Undefined);
    }
    let val: Value =
        serde_json::from_slice(bytes).map_err(|e| format!("invalid plugin JSON payload: {e}"))?;
    Ok(decode_jsi_value(&val))
}

pub(super) fn decode_error(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return "E_NATIVE: plugin call failed".to_owned();
    }
    if let Ok(Value::String(s)) = serde_json::from_slice::<Value>(bytes) {
        return s;
    }
    String::from_utf8_lossy(bytes).into_owned()
}

// --------------------------------------------------------------------------- Minimal pure-Rust Base64

const B64_TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn base64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(B64_TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(B64_TABLE[((triple >> 12) & 0x3f) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64_TABLE[((triple >> 6) & 0x3f) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64_TABLE[(triple & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn base64_decode(input: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if bytes.len() % 4 != 0 {
        return None;
    }
    let val = |b: u8| -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for (idx, chunk) in bytes.chunks_exact(4).enumerate() {
        let is_last = (idx + 1) * 4 == bytes.len();
        let c0 = val(chunk[0])?;
        let c1 = val(chunk[1])?;
        let pad2 = chunk[2] == b'=';
        let pad3 = chunk[3] == b'=';
        if (pad2 || pad3) && !is_last {
            return None;
        }
        if pad2 && !pad3 {
            return None;
        }
        let c2 = if pad2 { 0 } else { val(chunk[2])? };
        let c3 = if pad3 { 0 } else { val(chunk[3])? };
        let triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
        out.push(((triple >> 16) & 0xff) as u8);
        if !pad2 {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if !pad3 {
            out.push((triple & 0xff) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_codec_roundtrips_all_jsi_value_variants() {
        let input = JsiValue::Object(vec![
            ("nil".into(), JsiValue::Null),
            ("flag".into(), JsiValue::Bool(true)),
            ("int".into(), JsiValue::Number(42.0)),
            ("float".into(), JsiValue::Number(3.25)),
            ("text".into(), JsiValue::String("hello 세계".into())),
            ("bytes".into(), JsiValue::Bytes(vec![0, 1, 2, 254, 255])),
            (
                "nested".into(),
                JsiValue::Array(vec![
                    JsiValue::Number(-7.0),
                    JsiValue::Bytes(b"bake".to_vec()),
                ]),
            ),
        ]);
        let json = encode_jsi_value(&input);
        assert_eq!(json["int"], serde_json::json!(42));
        assert!(json["int"].is_i64());
        let decoded = decode_jsi_value(&json);
        assert_eq!(decoded, input);
    }

    #[test]
    fn base64_roundtrip_handles_empty_and_all_padding_lengths() {
        for sample in [
            &b""[..],
            b"a",
            b"ab",
            b"abc",
            b"abcd",
            &[0u8, 127, 128, 255],
        ] {
            let encoded = base64_encode(sample);
            let decoded = base64_decode(&encoded).expect("valid base64");
            assert_eq!(decoded.as_slice(), sample);
        }
        assert!(base64_decode("abc").is_none());
        assert!(base64_decode("a=bc").is_none());
    }
}
