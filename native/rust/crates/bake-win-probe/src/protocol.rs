//! The probe's wire format: one JSON request per input line, one JSON reply per output line.
//! Reading a request's fields and shaping a reply touch nothing but JSON, so every OS tests them.

use serde_json::{Value, json};

/// Why a command failed. `code` is for the caller's program, `message` for its user.
#[derive(Debug, Clone, PartialEq)]
pub struct Failure {
    /// `error`, or a failure the caller may want to act on:
    /// `stale` (the node is no longer where the tree said), `no-window` (the window is gone),
    /// `no-pattern` (the node does not have the pattern asked for), `no-key` (no key of this
    /// keyboard layout types the character).
    pub code: &'static str,
    pub message: String,
}

impl Failure {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Self::new("error", message)
    }
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        Self::new("error", message)
    }
}

pub type Reply = Result<Value, Failure>;

/// One request: a JSON object with a `cmd`, an `id` the reply repeats, and the command's fields.
#[derive(Debug)]
pub struct Request(Value);

impl Request {
    pub fn parse(line: &str) -> Result<Self, String> {
        let value: Value = serde_json::from_str(line).map_err(|e| format!("bad json: {e}"))?;
        if value.is_object() { Ok(Self(value)) } else { Err("a request is a JSON object".to_owned()) }
    }

    pub fn id(&self) -> Value {
        self.0.get("id").cloned().unwrap_or(Value::Null)
    }

    pub fn cmd(&self) -> &str {
        self.0.get("cmd").and_then(Value::as_str).unwrap_or("")
    }

    pub fn value(&self, key: &str) -> Option<&Value> {
        self.0.get(key).filter(|v| !v.is_null())
    }

    pub fn num(&self, key: &str) -> Result<f64, String> {
        self.opt_num(key)?.ok_or_else(|| format!("`{key}`: a number is required"))
    }

    pub fn opt_num(&self, key: &str) -> Result<Option<f64>, String> {
        match self.value(key) {
            None => Ok(None),
            Some(v) => v.as_f64().filter(|n| n.is_finite()).map(Some).ok_or_else(|| format!("`{key}`: {v} is not a number")),
        }
    }

    pub fn text(&self, key: &str) -> Result<&str, String> {
        self.opt_text(key)?.ok_or_else(|| format!("`{key}`: a string is required"))
    }

    pub fn opt_text(&self, key: &str) -> Result<Option<&str>, String> {
        match self.value(key) {
            None => Ok(None),
            Some(v) => v.as_str().map(Some).ok_or_else(|| format!("`{key}`: {v} is not a string")),
        }
    }

    pub fn flag(&self, key: &str) -> bool {
        self.value(key).and_then(Value::as_bool).unwrap_or(false)
    }

    /// A window handle, as `window` reported it.
    pub fn handle(&self, key: &str) -> Result<isize, String> {
        self.value(key)
            .and_then(Value::as_i64)
            .filter(|n| *n != 0)
            .map(|n| n as isize)
            .ok_or_else(|| format!("`{key}`: a window handle (the `hwnd` number `window` returned) is required"))
    }

    /// Whole numbers for `key`: a node's child indexes from the window's element, or its runtime
    /// id.
    pub fn indexes(&self, key: &str) -> Result<Option<Vec<i64>>, String> {
        let Some(value) = self.value(key) else { return Ok(None) };
        let bad = || format!("`{key}`: {value} is not an array of whole numbers");
        value.as_array().ok_or_else(bad)?.iter().map(|v| v.as_i64().ok_or_else(bad)).collect::<Result<_, _>>().map(Some)
    }

    /// Strings for `key`; none when it is absent.
    pub fn strings(&self, key: &str) -> Result<Vec<&str>, String> {
        let Some(value) = self.value(key) else { return Ok(Vec::new()) };
        let bad = || format!("`{key}`: {value} is not an array of strings");
        value.as_array().ok_or_else(bad)?.iter().map(|v| v.as_str().ok_or_else(bad)).collect()
    }

    /// A rectangle for `key`: `{ "x", "y", "width", "height" }` in DIPs of the window's client
    /// area, as (x, y, width, height); none when it is absent. One with no area is refused.
    pub fn rect(&self, key: &str) -> Result<Option<(f64, f64, f64, f64)>, String> {
        let Some(value) = self.value(key) else { return Ok(None) };
        let side = |name: &str| value.get(name).and_then(Value::as_f64).filter(|n| n.is_finite());
        match (side("x"), side("y"), side("width"), side("height")) {
            (Some(x), Some(y), Some(width), Some(height)) if width > 0.0 && height > 0.0 => Ok(Some((x, y, width, height))),
            _ => Err(format!("`{key}`: {value} is not a {{ \"x\", \"y\", \"width\", \"height\" }} rectangle with an area")),
        }
    }

    /// Points for `key`: `[{ "x", "y" }, ...]` in DIPs of the window's client area.
    pub fn points(&self, key: &str) -> Result<Vec<(f64, f64)>, String> {
        let bad = || format!("`{key}`: an array of {{ \"x\", \"y\" }} points is required");
        let coordinate = |point: &Value, axis: &str| point.get(axis).and_then(Value::as_f64).filter(|n| n.is_finite());
        let point = |p: &Value| coordinate(p, "x").zip(coordinate(p, "y")).ok_or_else(bad);
        self.value(key).and_then(Value::as_array).ok_or_else(bad)?.iter().map(point).collect()
    }
}

/// The reply line for request `id`: the command's fields with `ok: true`, or `ok: false` with the
/// failure's `error` and `code`.
pub fn reply_line(id: Value, result: Reply) -> String {
    let reply = match result {
        Ok(Value::Object(mut fields)) => {
            fields.insert("id".to_owned(), id);
            fields.insert("ok".to_owned(), json!(true));
            Value::Object(fields)
        }
        Ok(other) => json!({ "id": id, "ok": true, "value": other }),
        Err(failure) => json!({ "id": id, "ok": false, "error": failure.message, "code": failure.code }),
    };
    reply.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(json: &str) -> Request {
        Request::parse(json).unwrap()
    }

    #[test]
    fn a_request_is_one_json_object() {
        let req = request(r#"{"id":7,"cmd":"click","hwnd":1234,"x":10.5,"y":20}"#);
        assert_eq!(req.id(), json!(7));
        assert_eq!(req.cmd(), "click");
        assert_eq!(req.handle("hwnd"), Ok(1234));
        assert_eq!(req.num("x"), Ok(10.5));
        assert_eq!(req.num("y"), Ok(20.0));

        assert!(Request::parse("not json").unwrap_err().starts_with("bad json: "));
        assert_eq!(Request::parse("[1]").unwrap_err(), "a request is a JSON object");
        let empty = request("{}");
        assert_eq!((empty.id(), empty.cmd()), (Value::Null, ""));
    }

    #[test]
    fn fields_are_required_optional_or_refused_by_type() {
        let req = request(r#"{"n":1,"s":"a","b":true,"nothing":null,"wrong":"1","zero":0}"#);
        assert_eq!(req.num("missing").unwrap_err(), "`missing`: a number is required");
        assert_eq!(req.num("nothing").unwrap_err(), "`nothing`: a number is required");
        assert_eq!(req.opt_num("missing"), Ok(None));
        assert_eq!(req.opt_num("n"), Ok(Some(1.0)));
        assert_eq!(req.opt_num("wrong").unwrap_err(), "`wrong`: \"1\" is not a number");
        assert_eq!(req.text("s"), Ok("a"));
        assert_eq!(req.opt_text("missing"), Ok(None));
        assert_eq!(req.opt_text("n").unwrap_err(), "`n`: 1 is not a string");
        assert_eq!(req.text("missing").unwrap_err(), "`missing`: a string is required");
        assert!(req.flag("b") && !req.flag("missing") && !req.flag("s"));
        assert!(req.handle("zero").is_err() && req.handle("s").is_err() && req.handle("missing").is_err());
    }

    #[test]
    fn lists_are_read_whole_or_refused() {
        let req = request(
            r#"{"path":[0,2,1],"rid":[42,-7],"mods":["Shift"],"bad":[0,"1"],"drag":[{"x":1,"y":2},{"x":3.5,"y":4}],"open":[{"x":1}]}"#,
        );
        assert_eq!(req.indexes("path"), Ok(Some(vec![0, 2, 1])));
        assert_eq!(req.indexes("rid"), Ok(Some(vec![42, -7])));
        assert_eq!(req.indexes("missing"), Ok(None));
        assert!(req.indexes("bad").unwrap_err().starts_with("`bad`: "));
        assert_eq!(req.strings("mods"), Ok(vec!["Shift"]));
        assert_eq!(req.strings("missing"), Ok(vec![]));
        assert!(req.strings("path").is_err());
        assert_eq!(req.points("drag"), Ok(vec![(1.0, 2.0), (3.5, 4.0)]));
        assert!(req.points("open").is_err() && req.points("missing").is_err());
    }

    #[test]
    fn a_rectangle_is_read_whole_absent_or_refused() {
        let req = request(
            r#"{"rect":{"x":0,"y":34,"width":402,"height":874.5},"flat":{"x":0,"y":0,"width":0,"height":10},"open":{"x":0,"y":0,"width":10},"text":"0,0,1,1","nothing":null}"#,
        );
        assert_eq!(req.rect("rect"), Ok(Some((0.0, 34.0, 402.0, 874.5))));
        assert_eq!(req.rect("missing"), Ok(None));
        assert_eq!(req.rect("nothing"), Ok(None));
        for bad in ["flat", "open", "text"] {
            assert!(req.rect(bad).unwrap_err().starts_with(&format!("`{bad}`: ")), "{bad}");
        }
    }

    #[test]
    fn a_reply_repeats_the_id_and_says_whether_it_worked() {
        let ok: Value = serde_json::from_str(&reply_line(json!(3), Ok(json!({ "px": [1, 2] })))).unwrap();
        assert_eq!(ok, json!({ "id": 3, "ok": true, "px": [1, 2] }));

        let failed: Value = serde_json::from_str(&reply_line(json!("a"), Err("no such window".into()))).unwrap();
        assert_eq!(failed, json!({ "id": "a", "ok": false, "error": "no such window", "code": "error" }));

        let stale = reply_line(Value::Null, Err(Failure::new("stale", "the node moved")));
        assert_eq!(
            serde_json::from_str::<Value>(&stale).unwrap(),
            json!({ "id": null, "ok": false, "error": "the node moved", "code": "stale" })
        );
        // One line per reply, whatever the text holds.
        assert!(!reply_line(json!(1), Err("two\nlines".into())).contains('\n'));
    }
}
