//! Zero-dependency RFC 8259 JSON parsers for `manifest.json` prefetch entries
//! and flat/nested host `initialProps` / `Storage` scalar maps.

use super::{PrefetchSpec, TokenRefreshMapping, TokenRefreshSpec};

struct JsonParser<'a> {
    input: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            input,
            bytes: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() {
            match self.bytes[self.pos] {
                b' ' | b'\t' | b'\r' | b'\n' => self.pos += 1,
                _ => break,
            }
        }
    }

    fn peek(&mut self) -> Option<u8> {
        self.skip_ws();
        self.bytes.get(self.pos).copied()
    }

    fn expect(&mut self, ch: u8) -> Result<(), ()> {
        self.skip_ws();
        if self.bytes.get(self.pos) == Some(&ch) {
            self.pos += 1;
            Ok(())
        } else {
            Err(())
        }
    }

    fn expect_bytes(&mut self, pat: &[u8]) -> Result<(), ()> {
        self.skip_ws();
        if self.bytes.get(self.pos..self.pos + pat.len()) == Some(pat) {
            self.pos += pat.len();
            Ok(())
        } else {
            Err(())
        }
    }

    fn parse_hex4(&mut self) -> Result<u16, ()> {
        if self.pos + 4 > self.bytes.len() {
            return Err(());
        }
        let mut val: u16 = 0;
        for _ in 0..4 {
            let b = self.bytes[self.pos];
            self.pos += 1;
            let digit = match b {
                b'0'..=b'9' => (b - b'0') as u16,
                b'a'..=b'f' => (b - b'a' + 10) as u16,
                b'A'..=b'F' => (b - b'A' + 10) as u16,
                _ => return Err(()),
            };
            val = (val << 4) | digit;
        }
        Ok(val)
    }

    fn parse_string(&mut self) -> Result<String, ()> {
        self.expect(b'"')?;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            self.pos += 1;
            match b {
                b'"' => return Ok(out),
                b'\\' => {
                    if self.pos >= self.bytes.len() {
                        return Err(());
                    }
                    let esc = self.bytes[self.pos];
                    self.pos += 1;
                    match esc {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{0008}'),
                        b'f' => out.push('\u{000C}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let code = self.parse_hex4()?;
                            if (0xD800..=0xDBFF).contains(&code) {
                                if self.bytes.get(self.pos..self.pos + 2) != Some(b"\\u") {
                                    return Err(());
                                }
                                self.pos += 2;
                                let low = self.parse_hex4()?;
                                if !(0xDC00..=0xDFFF).contains(&low) {
                                    return Err(());
                                }
                                let cp = 0x10000
                                    + (((code as u32 - 0xD800) << 10) | (low as u32 - 0xDC00));
                                out.push(char::from_u32(cp).ok_or(())?);
                            } else {
                                out.push(char::from_u32(code as u32).ok_or(())?);
                            }
                        }
                        _ => return Err(()),
                    }
                }
                c if c < 0x20 => return Err(()),
                c => {
                    let start = self.pos - 1;
                    if c < 0x80 {
                        out.push(c as char);
                    } else {
                        let ch = self
                            .input
                            .get(start..)
                            .and_then(|s| s.chars().next())
                            .ok_or(())?;
                        self.pos = start + ch.len_utf8();
                        out.push(ch);
                    }
                }
            }
        }
        Err(())
    }

    fn parse_number_raw(&mut self) -> Result<String, ()> {
        self.skip_ws();
        let start = self.pos;
        if self.bytes.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        match self.bytes.get(self.pos) {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(()),
        }
        if self.bytes.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            if !matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                return Err(());
            }
            while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        if matches!(self.bytes.get(self.pos), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.bytes.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            if !matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                return Err(());
            }
            while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
        }
        std::str::from_utf8(&self.bytes[start..self.pos])
            .map(|s| s.to_string())
            .map_err(|_| ())
    }

    fn parse_u32_clamped(&mut self) -> Result<u32, ()> {
        let raw = self.parse_number_raw()?;
        if let Ok(v) = raw.parse::<u32>() {
            return Ok(v);
        }
        let f = raw.parse::<f64>().map_err(|_| ())?;
        if !f.is_finite() || f < 0.0 {
            return Ok(0);
        }
        if f >= u32::MAX as f64 {
            Ok(u32::MAX)
        } else {
            Ok(f as u32)
        }
    }

    fn parse_string_array(&mut self) -> Result<Vec<String>, ()> {
        self.expect(b'[')?;
        let mut out = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(out);
        }
        loop {
            out.push(self.parse_string()?);
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(out);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_string_map(&mut self) -> Result<Vec<(String, String)>, ()> {
        self.expect(b'{')?;
        let mut out = Vec::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(out);
        }
        loop {
            let k = self.parse_string()?;
            self.expect(b':')?;
            let v = self.parse_string()?;
            out.push((k, v));
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(out);
                }
                _ => return Err(()),
            }
        }
    }

    fn skip_value(&mut self, depth: usize) -> Result<(), ()> {
        if depth > 64 {
            return Err(());
        }
        match self.peek() {
            Some(b'"') => {
                let _ = self.parse_string()?;
                Ok(())
            }
            Some(b'{') => {
                self.pos += 1;
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Ok(());
                }
                loop {
                    let _ = self.parse_string()?;
                    self.expect(b':')?;
                    self.skip_value(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(());
                        }
                        _ => return Err(()),
                    }
                }
            }
            Some(b'[') => {
                self.pos += 1;
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(());
                }
                loop {
                    self.skip_value(depth + 1)?;
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(());
                        }
                        _ => return Err(()),
                    }
                }
            }
            Some(b't') => self.expect_bytes(b"true"),
            Some(b'f') => self.expect_bytes(b"false"),
            Some(b'n') => self.expect_bytes(b"null"),
            Some(b'-' | b'0'..=b'9') => {
                let _ = self.parse_number_raw()?;
                Ok(())
            }
            _ => Err(()),
        }
    }

    fn parse_prefetch_spec(&mut self) -> Result<PrefetchSpec, ()> {
        self.expect(b'{')?;
        let mut method = String::from("GET");
        let mut url = String::new();
        let mut headers = Vec::new();
        let mut body: Option<String> = None;
        let mut require = Vec::new();
        let mut credentials: Option<String> = None;
        let mut ttl_ms: u32 = super::DEFAULT_TTL_MS;

        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Err(());
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            match key.as_str() {
                "method" => method = self.parse_string()?,
                "url" => url = self.parse_string()?,
                "headers" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        headers = self.parse_string_map()?;
                    }
                }
                "body" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        body = Some(self.parse_string()?);
                    }
                }
                "require" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        require = self.parse_string_array()?;
                    }
                }
                "credentials" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        credentials = Some(self.parse_string()?);
                    }
                }
                "ttlMs" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        ttl_ms = self.parse_u32_clamped()?;
                    }
                }
                _ => self.skip_value(0)?,
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    break;
                }
                _ => return Err(()),
            }
        }
        Ok(PrefetchSpec {
            method,
            url,
            headers,
            body,
            require,
            credentials,
            ttl_ms,
        })
    }

    fn parse_token_refresh_mapping(&mut self) -> Result<TokenRefreshMapping, ()> {
        self.expect(b'{')?;
        let mut json_path = String::new();
        let mut header = String::new();
        let mut value_template = String::from("{{value}}");
        let mut storage_key: Option<String> = None;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Err(());
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            match key.as_str() {
                "jsonPath" => json_path = self.parse_string()?,
                "header" => header = self.parse_string()?,
                "valueTemplate" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        value_template = self.parse_string()?;
                    }
                }
                "storageKey" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        storage_key = Some(self.parse_string()?);
                    }
                }
                _ => self.skip_value(0)?,
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    break;
                }
                _ => return Err(()),
            }
        }
        Ok(TokenRefreshMapping {
            json_path,
            header,
            value_template,
            storage_key,
        })
    }

    fn parse_token_refresh_spec(&mut self) -> Result<TokenRefreshSpec, ()> {
        self.expect(b'{')?;
        let mut url = String::new();
        let mut method = String::from("POST");
        let mut headers = Vec::new();
        let mut body: Option<String> = None;
        let mut require = Vec::new();
        let mut mappings = Vec::new();
        let mut when = String::from("on401");
        let mut on_failure = String::from("useStoredHeaders");
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Err(());
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            match key.as_str() {
                "url" => url = self.parse_string()?,
                "method" => method = self.parse_string()?,
                "headers" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        headers = self.parse_string_map()?;
                    }
                }
                "body" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        body = Some(self.parse_string()?);
                    }
                }
                "require" => {
                    if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        require = self.parse_string_array()?;
                    }
                }
                "when" => when = self.parse_string()?,
                "onFailure" => on_failure = self.parse_string()?,
                "mappings" => {
                    self.expect(b'[')?;
                    if self.peek() == Some(b']') {
                        self.pos += 1;
                    } else {
                        loop {
                            mappings.push(self.parse_token_refresh_mapping()?);
                            match self.peek() {
                                Some(b',') => self.pos += 1,
                                Some(b']') => {
                                    self.pos += 1;
                                    break;
                                }
                                _ => return Err(()),
                            }
                        }
                    }
                }
                _ => self.skip_value(0)?,
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    break;
                }
                _ => return Err(()),
            }
        }
        Ok(TokenRefreshSpec {
            url,
            method,
            headers,
            body,
            require,
            mappings,
            when,
            on_failure,
        })
    }

    fn parse_prefetch_array(&mut self) -> Result<Vec<PrefetchSpec>, ()> {
        self.expect(b'[')?;
        let mut list = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(list);
        }
        loop {
            list.push(self.parse_prefetch_spec()?);
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b']') => {
                    self.pos += 1;
                    return Ok(list);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_object_prefetch_field(&mut self) -> Result<Option<Vec<PrefetchSpec>>, ()> {
        self.expect(b'{')?;
        let mut found = None;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(None);
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            if key == "prefetch" && self.peek() == Some(b'[') {
                found = Some(self.parse_prefetch_array()?);
            } else {
                self.skip_value(0)?;
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(found);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_nested_scalars(
        &mut self,
        prefix: &str,
        depth: usize,
        out: &mut Vec<(String, String)>,
    ) -> Result<(), ()> {
        if depth > 8 {
            return self.skip_value(0);
        }
        self.expect(b'{')?;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            let full_key = if prefix.is_empty() {
                key
            } else {
                format!("{prefix}.{key}")
            };
            match self.peek() {
                Some(b'"') => {
                    let s = self.parse_string()?;
                    if !full_key.is_empty() {
                        out.push((full_key, s));
                    }
                }
                Some(b't') => {
                    self.expect_bytes(b"true")?;
                    if !full_key.is_empty() {
                        out.push((full_key, "true".to_string()));
                    }
                }
                Some(b'f') => {
                    self.expect_bytes(b"false")?;
                    if !full_key.is_empty() {
                        out.push((full_key, "false".to_string()));
                    }
                }
                Some(b'-' | b'0'..=b'9') => {
                    let n = self.parse_number_raw()?;
                    if !full_key.is_empty() {
                        out.push((full_key, n));
                    }
                }
                Some(b'{') => {
                    self.parse_nested_scalars(&full_key, depth + 1, out)?;
                }
                Some(b'n') => self.expect_bytes(b"null")?,
                Some(b'[') => self.skip_value(0)?,
                _ => return Err(()),
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(());
                }
                _ => return Err(()),
            }
        }
    }
}

/// Extract raw `PrefetchSpec` entries for `resolved_screen` (if present in `manifest.screens`),
/// falling back to `manifest.frame.prefetch` or top-level `manifest.prefetch` for single-screen apps.
/// Returns an empty list if `manifest.resumable == "interaction"`.
pub fn parse_manifest_prefetches(
    manifest_json: &str,
    resolved_screen: Option<&str>,
) -> Result<Vec<PrefetchSpec>, ()> {
    parse_manifest_prefetches_full(manifest_json, resolved_screen).map(|(specs, _)| specs)
}

/// Same as `parse_manifest_prefetches`, also returning top-level `manifest.prefetchTokenRefresh` when declared.
pub fn parse_manifest_prefetches_full(
    manifest_json: &str,
    resolved_screen: Option<&str>,
) -> Result<(Vec<PrefetchSpec>, Option<TokenRefreshSpec>), ()> {
    let mut p = JsonParser::new(manifest_json);
    p.expect(b'{')?;
    if p.peek() == Some(b'}') {
        p.pos += 1;
        p.skip_ws();
        return if p.pos == p.bytes.len() {
            Ok((Vec::new(), None))
        } else {
            Err(())
        };
    }

    let mut resumable_interaction = false;
    let mut has_screens = false;
    let mut screen_prefetch: Option<Vec<PrefetchSpec>> = None;
    let mut frame_prefetch: Option<Vec<PrefetchSpec>> = None;
    let mut top_prefetch: Option<Vec<PrefetchSpec>> = None;
    let mut token_refresh: Option<TokenRefreshSpec> = None;

    loop {
        let key = p.parse_string()?;
        p.expect(b':')?;
        match key.as_str() {
            "resumable" if p.peek() == Some(b'"') => {
                if p.parse_string()? == "interaction" {
                    resumable_interaction = true;
                }
            }
            "screens" if p.peek() == Some(b'{') => {
                has_screens = true;
                p.expect(b'{')?;
                if p.peek() == Some(b'}') {
                    p.pos += 1;
                } else {
                    loop {
                        let sname = p.parse_string()?;
                        p.expect(b':')?;
                        if resolved_screen == Some(sname.as_str()) && p.peek() == Some(b'{') {
                            screen_prefetch = p.parse_object_prefetch_field()?;
                        } else {
                            p.skip_value(0)?;
                        }
                        match p.peek() {
                            Some(b',') => p.pos += 1,
                            Some(b'}') => {
                                p.pos += 1;
                                break;
                            }
                            _ => return Err(()),
                        }
                    }
                }
            }
            "frame" if p.peek() == Some(b'{') => {
                frame_prefetch = p.parse_object_prefetch_field()?;
            }
            "prefetch" if p.peek() == Some(b'[') => {
                top_prefetch = Some(p.parse_prefetch_array()?);
            }
            "prefetchTokenRefresh" if p.peek() == Some(b'{') => {
                token_refresh = p.parse_token_refresh_spec().ok();
            }
            _ => p.skip_value(0)?,
        }
        match p.peek() {
            Some(b',') => p.pos += 1,
            Some(b'}') => {
                p.pos += 1;
                break;
            }
            _ => return Err(()),
        }
    }

    p.skip_ws();
    if p.pos != p.bytes.len() {
        return Err(());
    }

    if resumable_interaction {
        return Ok((Vec::new(), None));
    }

    if let Some(list) = screen_prefetch {
        return Ok((list, token_refresh));
    }
    if resolved_screen.is_none() && !has_screens {
        if let Some(list) = frame_prefetch {
            return Ok((list, token_refresh));
        }
        if let Some(list) = top_prefetch {
            return Ok((list, token_refresh));
        }
    }
    Ok((Vec::new(), None))
}

/// Parse a JSON object (including nested objects via dotted keys like `"user.id"`) into scalar strings.
/// Invalid or empty input fails closed to an empty list.
pub fn parse_nested_scalar_json(input: &str) -> Vec<(String, String)> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let mut p = JsonParser::new(trimmed);
    let mut out = Vec::new();
    if p.parse_nested_scalars("", 0, &mut out).is_err() {
        return Vec::new();
    }
    p.skip_ws();
    if p.pos != p.bytes.len() {
        return Vec::new();
    }
    out
}

pub fn push_json_string(out: &mut String, s: &str) {
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000C}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                use std::fmt::Write;
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}
