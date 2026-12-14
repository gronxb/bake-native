//! Studio compatibility upgrades for older `.baked` buffers and parameter sentinel scanning.

use bake_core::baked::{BAKED_MAGIC, BAKED_VERSION, HEADER_SIZE, NODE_ROW_SIZE};
use bake_core::style_keys::STYLE_SCHEMA_VERSION;
use bake_core::tags::KIND_TABLE_VERSION;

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

/// Append-only backward-compat upgrade for Bake Studio previewing older `.baked` files:
/// `KIND_TABLE_VERSION` 2 -> 3 only appended `Tag::Legend = 70` (tags `0..=69` are identical).
/// Native production hosts remain strictly fail-closed in `bake-core`; Studio verifies every node's
/// raw tag is `< 70` before up-versioning an in-memory copy so user-dropped v2 files still open.
pub(crate) fn try_upgrade_compat_kind_table(bytes: &[u8]) -> Option<Vec<u8>> {
    if KIND_TABLE_VERSION != 3 || bytes.len() < HEADER_SIZE {
        return None;
    }
    let magic = u32::from_le_bytes(bytes[0..4].try_into().ok()?);
    let version = u16::from_le_bytes(bytes[4..6].try_into().ok()?);
    let node_count = u32::from_le_bytes(bytes[8..12].try_into().ok()?) as usize;
    let style_schema = u16::from_le_bytes(bytes[12..14].try_into().ok()?);
    let kind_table = u16::from_le_bytes(bytes[14..16].try_into().ok()?);
    let nodes_offset = u32::from_le_bytes(bytes[32..36].try_into().ok()?) as usize;

    if magic != BAKED_MAGIC
        || version != BAKED_VERSION
        || style_schema != STYLE_SCHEMA_VERSION
        || kind_table != 2
        || (nodes_offset & 3) != 0
        || nodes_offset < HEADER_SIZE
    {
        return None;
    }
    let nodes_end = nodes_offset.checked_add(node_count.checked_mul(NODE_ROW_SIZE)?)?;
    if nodes_end > bytes.len() {
        return None;
    }
    // Every tag in v2 must be within 0..=69 (Tag::Legend = 70 was added in v3).
    const V2_TAG_COUNT: u8 = 70;
    for i in 0..node_count {
        if bytes[nodes_offset + i * NODE_ROW_SIZE] >= V2_TAG_COUNT {
            return None;
        }
    }
    let mut upgraded = bytes.to_vec();
    upgraded[14..16].copy_from_slice(&KIND_TABLE_VERSION.to_le_bytes());
    Some(upgraded)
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

    #[test]
    fn rejects_short_or_corrupt_buffers_during_compat_upgrade() {
        assert!(try_upgrade_compat_kind_table(&[]).is_none());
        assert!(try_upgrade_compat_kind_table(&[0u8; HEADER_SIZE]).is_none());

        // Build minimal synthetic v2 header with 1 valid node row (tag 0).
        let mut buf = vec![0u8; HEADER_SIZE + NODE_ROW_SIZE];
        buf[0..4].copy_from_slice(&BAKED_MAGIC.to_le_bytes());
        buf[4..6].copy_from_slice(&BAKED_VERSION.to_le_bytes());
        buf[8..12].copy_from_slice(&1u32.to_le_bytes());
        buf[12..14].copy_from_slice(&STYLE_SCHEMA_VERSION.to_le_bytes());
        buf[14..16].copy_from_slice(&2u16.to_le_bytes());
        buf[32..36].copy_from_slice(&(HEADER_SIZE as u32).to_le_bytes());
        buf[HEADER_SIZE] = 69;

        let upgraded = try_upgrade_compat_kind_table(&buf).expect("valid v2 upgrades");
        assert_eq!(
            u16::from_le_bytes(upgraded[14..16].try_into().unwrap()),
            KIND_TABLE_VERSION
        );

        // Tag 70 is invalid in v2 and must be rejected.
        buf[HEADER_SIZE] = 70;
        assert!(try_upgrade_compat_kind_table(&buf).is_none());

        // Misaligned nodes_offset must be rejected.
        buf[HEADER_SIZE] = 0;
        buf[32..36].copy_from_slice(&((HEADER_SIZE + 1) as u32).to_le_bytes());
        assert!(try_upgrade_compat_kind_table(&buf).is_none());
    }
}
