//! Minimal zero-dependency RFC 8259 JSON parser for `manifest.json` screen fields and flat params.

/// Per-screen manifest entry (`file`, `baked`, optional `group`, optional `params` & `search` allowlists).
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ManifestScreenEntry {
    pub(super) name: String,
    pub(super) baked: bool,
    pub(super) group: Option<String>,
    pub(super) file: Option<String>,
    pub(super) params: Option<Vec<String>>,
    pub(super) search: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum FrameField {
    Absent,
    Null,
    ObjectNoFile,
    ObjectFile(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct ManifestScreens {
    pub(super) default_screen: Option<String>,
    pub(super) default_group: Option<String>,
    pub(super) groups: Option<Vec<(String, String)>>,
    pub(super) not_found_file: Option<String>,
    pub(super) screens: Option<Vec<ManifestScreenEntry>>,
    pub(super) frame: FrameField,
}

pub(super) struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    pub(super) fn new(input: &'a str) -> Self {
        Self {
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

    pub(super) fn parse_string(&mut self) -> Result<String, ()> {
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
                        let s = std::str::from_utf8(&self.bytes[start..]).map_err(|_| ())?;
                        let ch = s.chars().next().ok_or(())?;
                        self.pos = start + ch.len_utf8();
                        out.push(ch);
                    }
                }
            }
        }
        Err(())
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

    fn parse_bool(&mut self) -> Result<bool, ()> {
        match self.peek() {
            Some(b't') => {
                self.expect_bytes(b"true")?;
                Ok(true)
            }
            Some(b'f') => {
                self.expect_bytes(b"false")?;
                Ok(false)
            }
            _ => Err(()),
        }
    }

    fn parse_string_array(&mut self) -> Result<Vec<String>, ()> {
        self.expect(b'[')?;
        let mut list = Vec::new();
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(list);
        }
        loop {
            list.push(self.parse_string()?);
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

    pub(super) fn skip_value(&mut self) -> Result<(), ()> {
        match self.peek() {
            Some(b'"') => {
                self.parse_string()?;
                Ok(())
            }
            Some(b'{') => self.skip_object(),
            Some(b'[') => self.skip_array(),
            Some(b't') => self.expect_bytes(b"true"),
            Some(b'f') => self.expect_bytes(b"false"),
            Some(b'n') => self.expect_bytes(b"null"),
            Some(b'-' | b'0'..=b'9') => self.skip_number(),
            _ => Err(()),
        }
    }

    /// Hand each member of an object to `member`, which must consume its value.
    pub(super) fn parse_object(
        &mut self,
        mut member: impl FnMut(&mut Self, String) -> Result<(), ()>,
    ) -> Result<(), ()> {
        self.expect(b'{')?;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            member(self, key)?;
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

    pub(super) fn expect_end(&mut self) -> Result<(), ()> {
        match self.peek() {
            None => Ok(()),
            Some(_) => Err(()),
        }
    }

    fn skip_object(&mut self) -> Result<(), ()> {
        self.parse_object(|p, _| p.skip_value())
    }

    fn skip_array(&mut self) -> Result<(), ()> {
        self.expect(b'[')?;
        if self.peek() == Some(b']') {
            self.pos += 1;
            return Ok(());
        }
        loop {
            self.skip_value()?;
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

    fn expect_bytes(&mut self, lit: &[u8]) -> Result<(), ()> {
        self.skip_ws();
        if self.bytes.get(self.pos..self.pos + lit.len()) == Some(lit) {
            self.pos += lit.len();
            Ok(())
        } else {
            Err(())
        }
    }

    fn skip_number(&mut self) -> Result<(), ()> {
        self.skip_ws();
        if self.bytes.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        let start = self.pos;
        match self.bytes.get(self.pos) {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                    self.pos += 1;
                }
            }
            _ => return Err(()),
        }
        if self.pos == start {
            return Err(());
        }
        if self.bytes.get(self.pos) == Some(&b'.') {
            self.pos += 1;
            let frac_start = self.pos;
            while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
            if self.pos == frac_start {
                return Err(());
            }
        }
        if matches!(self.bytes.get(self.pos), Some(b'e' | b'E')) {
            self.pos += 1;
            if matches!(self.bytes.get(self.pos), Some(b'+' | b'-')) {
                self.pos += 1;
            }
            let exp_start = self.pos;
            while matches!(self.bytes.get(self.pos), Some(b'0'..=b'9')) {
                self.pos += 1;
            }
            if self.pos == exp_start {
                return Err(());
            }
        }
        Ok(())
    }

    fn parse_object_file_field(&mut self) -> Result<Option<String>, ()> {
        self.expect(b'{')?;
        let mut file = None;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(None);
        }
        loop {
            let key = self.parse_string()?;
            self.expect(b':')?;
            if key == "file" && self.peek() == Some(b'"') {
                file = Some(self.parse_string()?);
            } else {
                self.skip_value()?;
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(file);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_screen_entry(&mut self, name: String) -> Result<ManifestScreenEntry, ()> {
        self.expect(b'{')?;
        let mut baked = true;
        let mut group = None;
        let mut file = None;
        let mut params = None;
        let mut search = None;
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(ManifestScreenEntry {
                name,
                baked,
                group,
                file,
                params,
                search,
            });
        }
        loop {
            let field = self.parse_string()?;
            self.expect(b':')?;
            match field.as_str() {
                "baked" => baked = self.parse_bool()?,
                "group" => {
                    if self.peek() == Some(b'"') {
                        group = Some(self.parse_string()?);
                    } else if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        return Err(());
                    }
                }
                "file" => {
                    if self.peek() == Some(b'"') {
                        file = Some(self.parse_string()?);
                    } else {
                        self.skip_value()?;
                    }
                }
                "params" => {
                    if self.peek() == Some(b'[') {
                        params = Some(self.parse_string_array()?);
                    } else if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        return Err(());
                    }
                }
                "search" => {
                    if self.peek() == Some(b'[') {
                        search = Some(self.parse_string_array()?);
                    } else if self.peek() == Some(b'n') {
                        self.expect_bytes(b"null")?;
                    } else {
                        return Err(());
                    }
                }
                _ => self.skip_value()?,
            }
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(ManifestScreenEntry {
                        name,
                        baked,
                        group,
                        file,
                        params,
                        search,
                    });
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_groups_map(&mut self) -> Result<Vec<(String, String)>, ()> {
        self.expect(b'{')?;
        let mut groups = Vec::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(groups);
        }
        loop {
            let group_name = self.parse_string()?;
            self.expect(b':')?;
            self.expect(b'{')?;
            let mut default_screen = None;
            if self.peek() != Some(b'}') {
                loop {
                    let field = self.parse_string()?;
                    self.expect(b':')?;
                    if field == "default" && self.peek() == Some(b'"') {
                        default_screen = Some(self.parse_string()?);
                    } else {
                        self.skip_value()?;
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
            } else {
                self.pos += 1;
            }
            let Some(def) = default_screen else {
                return Err(());
            };
            groups.push((group_name, def));
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(groups);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_screens_map(&mut self) -> Result<Vec<ManifestScreenEntry>, ()> {
        self.expect(b'{')?;
        let mut entries = Vec::new();
        if self.peek() == Some(b'}') {
            self.pos += 1;
            return Ok(entries);
        }
        loop {
            let screen_name = self.parse_string()?;
            self.expect(b':')?;
            let entry = if self.peek() == Some(b'{') {
                self.parse_screen_entry(screen_name)?
            } else {
                self.skip_value()?;
                ManifestScreenEntry {
                    name: screen_name,
                    baked: true,
                    group: None,
                    file: None,
                    params: None,
                    search: None,
                }
            };
            entries.push(entry);
            match self.peek() {
                Some(b',') => self.pos += 1,
                Some(b'}') => {
                    self.pos += 1;
                    return Ok(entries);
                }
                _ => return Err(()),
            }
        }
    }

    fn parse_scalar_as_string(&mut self) -> Result<Option<String>, ()> {
        let Some(b) = self.peek() else {
            return Err(());
        };
        match b {
            b'"' => Ok(Some(self.parse_string()?)),
            b't' => {
                self.expect_bytes(b"true")?;
                Ok(Some("true".to_string()))
            }
            b'f' => {
                self.expect_bytes(b"false")?;
                Ok(Some("false".to_string()))
            }
            b'n' => {
                self.expect_bytes(b"null")?;
                Ok(None)
            }
            b'-' | b'0'..=b'9' => {
                let start = self.pos;
                self.skip_number()?;
                let raw = std::str::from_utf8(&self.bytes[start..self.pos]).map_err(|_| ())?;
                Ok(Some(raw.to_string()))
            }
            _ => {
                self.skip_value()?;
                Ok(None)
            }
        }
    }
}

pub(super) fn parse_flat_json_params(input: &str) -> Result<Vec<(String, String)>, ()> {
    let mut p = JsonParser::new(input);
    p.expect(b'{')?;
    let mut out: Vec<(String, String)> = Vec::new();
    if p.peek() == Some(b'}') {
        p.pos += 1;
        p.skip_ws();
        return if p.pos == p.bytes.len() {
            Ok(out)
        } else {
            Err(())
        };
    }
    loop {
        let key = p.parse_string()?;
        p.expect(b':')?;
        let val = p.parse_scalar_as_string()?;
        if let Some(v) = val {
            if !key.is_empty() {
                if let Some(existing) = out.iter_mut().find(|(ek, _)| ek == &key) {
                    existing.1 = v;
                } else {
                    out.push((key, v));
                }
            }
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
    Ok(out)
}

pub(super) fn parse_manifest_screens(input: &str) -> Result<ManifestScreens, ()> {
    let mut p = JsonParser::new(input);
    p.expect(b'{')?;
    let mut default_screen = None;
    let mut default_group = None;
    let mut groups = None;
    let mut not_found_file = None;
    let mut screens = None;
    let mut frame = FrameField::Absent;

    if p.peek() == Some(b'}') {
        p.pos += 1;
        p.skip_ws();
        if p.pos != p.bytes.len() {
            return Err(());
        }
        return Ok(ManifestScreens {
            default_screen,
            default_group,
            groups,
            not_found_file,
            screens,
            frame,
        });
    }

    loop {
        let key = p.parse_string()?;
        p.expect(b':')?;
        match key.as_str() {
            "defaultScreen" => {
                if p.peek() == Some(b'"') {
                    default_screen = Some(p.parse_string()?);
                } else {
                    p.skip_value()?;
                }
            }
            "defaultGroup" => {
                if p.peek() == Some(b'"') {
                    default_group = Some(p.parse_string()?);
                } else if p.peek() == Some(b'n') {
                    p.expect_bytes(b"null")?;
                } else {
                    return Err(());
                }
            }
            "groups" => {
                if p.peek() == Some(b'{') {
                    groups = Some(p.parse_groups_map()?);
                } else if p.peek() == Some(b'n') {
                    p.expect_bytes(b"null")?;
                } else {
                    return Err(());
                }
            }
            "notFound" => match p.peek() {
                Some(b'{') => {
                    not_found_file = p.parse_object_file_field()?;
                }
                Some(b'n') => {
                    p.expect_bytes(b"null")?;
                }
                _ => return Err(()),
            },
            "screens" => {
                if p.peek() == Some(b'{') {
                    screens = Some(p.parse_screens_map()?);
                } else if p.peek() == Some(b'n') {
                    p.expect_bytes(b"null")?;
                } else {
                    return Err(());
                }
            }
            "frame" => match p.peek() {
                Some(b'{') => {
                    frame = match p.parse_object_file_field()? {
                        Some(f) => FrameField::ObjectFile(f),
                        None => FrameField::ObjectNoFile,
                    };
                }
                Some(b'n') => {
                    p.expect_bytes(b"null")?;
                    frame = FrameField::Null;
                }
                _ => p.skip_value()?,
            },
            _ => p.skip_value()?,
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

    Ok(ManifestScreens {
        default_screen,
        default_group,
        groups,
        not_found_file,
        screens,
        frame,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_unicode_escapes_and_surrogate_pairs() {
        let params = parse_flat_json_params(r#"{"emoji":"\uD83D\uDE80","esc":"a\nb\tc\"\\"}"#).unwrap();
        assert_eq!(params[0], ("emoji".into(), "🚀".into()));
        assert_eq!(params[1], ("esc".into(), "a\nb\tc\"\\".into()));
    }

    #[test]
    fn rejects_invalid_json_and_malformed_numbers() {
        assert!(parse_flat_json_params(r#"{"n":1.}"#).is_err());
        assert!(parse_flat_json_params(r#"{"n":1e}"#).is_err());
        assert!(parse_flat_json_params(r#"{"s":"\uD83D"}"#).is_err());
        assert!(parse_manifest_screens(r#"{"groups":{"g":{}}}"#).is_err());
        assert!(parse_manifest_screens(r#"{} extra"#).is_err());
    }

    #[test]
    fn distinguishes_frame_field_variants() {
        assert_eq!(parse_manifest_screens("{}").unwrap().frame, FrameField::Absent);
        assert_eq!(
            parse_manifest_screens(r#"{"frame":null}"#).unwrap().frame,
            FrameField::Null
        );
        assert_eq!(
            parse_manifest_screens(r#"{"frame":{"format":"baked"}}"#).unwrap().frame,
            FrameField::ObjectNoFile
        );
        assert_eq!(
            parse_manifest_screens(r#"{"frame":{"file":"f.baked"}}"#).unwrap().frame,
            FrameField::ObjectFile("f.baked".into())
        );
    }
}
