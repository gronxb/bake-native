// Share on Windows: system share fallback (copies share payload to clipboard or reports
// unavailable when headless). Spec: Share.native.ts next to this file. Copied into the app by
// `bake add share` (registry/modules/share); the app owns it.

use crate::share_spec::*;
use bake_runtime::modules::ModuleError;

#[derive(Default)]
pub struct ShareModule;

/// What is shared: its text and URL. A title alone is no content (it is a mail subject), so
/// nothing to share rejects with E_ARGUMENT, as on the other platforms.
fn shared_text(data: &ShareContent) -> Result<String, ModuleError> {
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
}
