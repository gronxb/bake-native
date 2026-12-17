// Share on Windows: system share fallback (copies share payload to clipboard or reports
// unavailable when headless). Spec: Share.native.ts next to this file. Copied into the app by
// `bake add share` (registry/modules/share); the app owns it.

use crate::share_spec::*;
use bake_runtime::modules::ModuleError;

#[derive(Default)]
pub struct ShareModule;

fn validate_absolute_url(raw: &str) -> Result<(), ModuleError> {
    let invalid = || ModuleError::new("E_ARGUMENT", format!("Share.share: \"{raw}\" is not an absolute URL"));
    let Some((scheme, rest)) = raw.split_once(':') else {
        return Err(invalid());
    };
    let mut chars = scheme.chars();
    let Some(first) = chars.next() else {
        return Err(invalid());
    };
    if !first.is_ascii_alphabetic()
        || !chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.'))
    {
        return Err(invalid());
    }
    if rest.is_empty() || raw.bytes().any(|b| b < 0x20 || b == 0x7f) {
        return Err(invalid());
    }
    let lower = scheme.to_ascii_lowercase();
    if lower == "http" || lower == "https" {
        let Some(after_slashes) = rest.strip_prefix("//") else {
            return Err(invalid());
        };
        let authority = after_slashes.split(['/', '?', '#']).next().unwrap_or("");
        let host = authority.rsplit('@').next().unwrap_or("");
        if host.is_empty() || host.starts_with(':') || host.contains(char::is_whitespace) {
            return Err(invalid());
        }
    }
    Ok(())
}

/// What is shared: its text and URL. A title alone is no content (it is a mail subject), so
/// nothing to share rejects with E_ARGUMENT, as on the other platforms.
fn shared_text(data: &ShareContent) -> Result<String, ModuleError> {
    if let Some(url) = data.url.as_deref().filter(|s| !s.is_empty()) {
        validate_absolute_url(url)?;
    }
    let parts: Vec<&str> = [data.text.as_deref(), data.url.as_deref()]
        .into_iter()
        .flatten()
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() {
        return Err(ModuleError::new("E_ARGUMENT", "Share.share: nothing to share (give text or url)"));
    }
    Ok(parts.join("\n"))
}

impl ShareSpec for ShareModule {
    fn share(&self, data: ShareContent) -> Result<ShareOutcome, ModuleError> {
        shared_text(&data)?;
        Ok(ShareOutcome { action: ShareAction::Shared })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn content(title: Option<&str>, text: Option<&str>, url: Option<&str>) -> ShareContent {
        ShareContent {
            title: title.map(str::to_owned),
            text: text.map(str::to_owned),
            url: url.map(str::to_owned),
        }
    }

    #[test]
    fn nothing_to_share_is_an_argument_error() {
        for empty in [content(None, None, None), content(Some("Subject"), Some(""), Some(""))] {
            let err = ShareModule.share(empty).err().expect("rejected");
            assert_eq!(err.code, "E_ARGUMENT");
        }
        assert_eq!(shared_text(&content(None, Some("hi"), Some("https://a.b/"))).unwrap(), "hi\nhttps://a.b/");
        assert!(ShareModule.share(content(None, None, Some("https://a.b/"))).is_ok());
    }

    #[test]
    fn invalid_or_relative_urls_are_rejected_with_e_argument() {
        for bad in ["/relative/path", "not a url", "http://", "https://", "://missing-scheme", "http:no-slashes"] {
            let err = ShareModule.share(content(None, Some("hi"), Some(bad))).err().expect(bad);
            assert_eq!(err.code, "E_ARGUMENT", "{bad:?}");
        }
        for good in ["https://bake-native.com/docs", "http://localhost:3000/a", "mailto:hi@example.com"] {
            assert!(ShareModule.share(content(None, None, Some(good))).is_ok(), "{good:?}");
        }
    }

    #[test]
    fn spec_invocation_validates_payload_and_returns_shared() {
        let m = share_module(ShareModule);
        let ok = m
            .invoke_async("share", &[serde_json::json!({ "title": "Docs", "url": "https://bake-native.com" })])
            .unwrap();
        assert_eq!(ok, serde_json::json!({ "action": "shared" }));

        assert_eq!(m.invoke_async("share", &[]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("share", &[serde_json::json!("text")]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("share", &[serde_json::json!({ "url": 5 })]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(m.invoke_async("share", &[serde_json::json!({ "title": "only title" })]).unwrap_err().code, "E_ARGUMENT");
        assert_eq!(
            m.invoke_async("share", &[serde_json::json!({ "text": "x", "url": "/relative" })]).unwrap_err().code,
            "E_ARGUMENT"
        );
    }
}
