//! Whether a host can draw every app view a bundle shows (`manifest.json` `requires.views`).
//!
//! A host asks once, when it starts to load a bundle directory and before the first frame, so a
//! bundle for a newer app never replaces a screen with one that has holes in it.

use super::json::JsonParser;
use crate::custom_view::{custom_view_type_id, CustomViewTypeId};
use std::fmt;

/// A view of the bundle that the host does not have, or has in another version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefusedView {
    pub name: String,
    /// The signature of the view's spec that the bundle was built with.
    pub required: String,
    /// The signature the host registered, or `None` when it has no such view.
    pub provided: Option<String>,
}

/// Why a host does not load a bundle.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BundleRefusal {
    /// `manifest.json` exists and cannot be read.
    InvalidManifest,
    Views(Vec<RefusedView>),
}

/// What a host has registered under a view's type ID.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HostView<'a> {
    Missing,
    /// Registered by hand, without the signature of its spec: only the name is compared.
    Unsigned,
    Signed(&'a str),
}

/// Accept the bundle of `manifest_json`, or name every view that keeps the host from showing it.
pub fn check_required_views<'a>(
    manifest_json: &str,
    host_view: impl Fn(CustomViewTypeId) -> HostView<'a>,
) -> Result<(), BundleRefusal> {
    let mut required =
        parse_required_views(manifest_json).map_err(|()| BundleRefusal::InvalidManifest)?;
    required.sort();
    let refused: Vec<RefusedView> = required
        .into_iter()
        .filter_map(|(name, required)| {
            let provided = match host_view(custom_view_type_id(&name)) {
                HostView::Unsigned => return None,
                HostView::Signed(signature) if signature == required => return None,
                HostView::Signed(signature) => Some(signature.to_owned()),
                HostView::Missing => None,
            };
            Some(RefusedView { name, required, provided })
        })
        .collect();
    if refused.is_empty() {
        Ok(())
    } else {
        Err(BundleRefusal::Views(refused))
    }
}

impl fmt::Display for RefusedView {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self { name, required, provided } = self;
        match provided {
            None => write!(
                f,
                "view `{name}` (signature {required}): this app does not have it, or it was not registered before `loadBundle`"
            ),
            Some(provided) => write!(
                f,
                "view `{name}`: its spec changed (bundle {required}, app {provided})"
            ),
        }
    }
}

impl fmt::Display for BundleRefusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("bundle refused: ")?;
        match self {
            Self::InvalidManifest => f.write_str("manifest.json cannot be read"),
            Self::Views(views) => {
                for (i, view) in views.iter().enumerate() {
                    if i > 0 {
                        f.write_str("; ")?;
                    }
                    view.fmt(f)?;
                }
                Ok(())
            }
        }
    }
}

impl BundleRefusal {
    /// `{"message":…,"views":[{"name":…,"required":…,"provided":…|null}]}`, for a host's callback
    /// and for a launch report.
    pub fn to_json(&self) -> String {
        let mut out = String::from("{\"message\":");
        push_json_string(&mut out, &self.to_string());
        out.push_str(",\"views\":[");
        let views: &[RefusedView] = match self {
            Self::InvalidManifest => &[],
            Self::Views(views) => views,
        };
        for (i, view) in views.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"name\":");
            push_json_string(&mut out, &view.name);
            out.push_str(",\"required\":");
            push_json_string(&mut out, &view.required);
            out.push_str(",\"provided\":");
            match &view.provided {
                Some(signature) => push_json_string(&mut out, signature),
                None => out.push_str("null"),
            }
            out.push('}');
        }
        out.push_str("]}");
        out
    }
}

fn push_json_string(out: &mut String, text: &str) {
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if c < ' ' => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
}

/// `requires.views` as `(name, signature)`. A manifest without `requires` or `views` needs none.
fn parse_required_views(manifest_json: &str) -> Result<Vec<(String, String)>, ()> {
    let mut p = JsonParser::new(manifest_json);
    let mut views = Vec::new();
    p.parse_object(|p, key| {
        if key != "requires" {
            return p.skip_value();
        }
        p.parse_object(|p, key| {
            if key != "views" {
                return p.skip_value();
            }
            views.clear();
            p.parse_object(|p, name| {
                let signature = p.parse_string()?;
                views.push((name, signature));
                Ok(())
            })
        })
    })?;
    p.expect_end()?;
    Ok(views)
}

#[cfg(test)]
mod tests {
    use super::*;

    const V1: &str = "1111111111111111";
    const V2: &str = "2222222222222222";

    fn manifest(views: &str) -> String {
        format!(r#"{{"hostProtocol":4,"requires":{{"format":1,"views":{views}}},"screens":{{}}}}"#)
    }

    fn check(manifest: &str, host: &[(&str, Option<&'static str>)]) -> Result<(), BundleRefusal> {
        check_required_views(manifest, |id| {
            match host.iter().find(|(name, _)| custom_view_type_id(name) == id) {
                None => HostView::Missing,
                Some((_, None)) => HostView::Unsigned,
                Some((_, Some(signature))) => HostView::Signed(signature),
            }
        })
    }

    #[test]
    fn a_host_with_every_view_loads_the_bundle() {
        let m = manifest(&format!(r#"{{"Badge":"{V1}","Meter":"{V2}"}}"#));
        assert_eq!(check(&m, &[("Badge", Some(V1)), ("Meter", Some(V2)), ("Extra", None)]), Ok(()));
        assert_eq!(check(&m, &[("Badge", None), ("Meter", None)]), Ok(()), "without a signature only the name counts");
    }

    #[test]
    fn a_bundle_that_needs_no_view_loads_everywhere() {
        for m in ["{}", r#"{"requires":{}}"#, &manifest("{}")] {
            assert_eq!(check(m, &[]), Ok(()), "{m}");
        }
    }

    #[test]
    fn an_old_host_refuses_a_new_bundle_and_names_each_view_with_its_signature() {
        let m = manifest(&format!(r#"{{"Meter":"{V2}","Badge":"{V2}","Same":"{V1}"}}"#));
        let refusal = check(&m, &[("Badge", Some(V1)), ("Same", Some(V1))]).unwrap_err();
        assert_eq!(
            refusal,
            BundleRefusal::Views(vec![
                RefusedView { name: "Badge".into(), required: V2.into(), provided: Some(V1.into()) },
                RefusedView { name: "Meter".into(), required: V2.into(), provided: None },
            ])
        );
        assert_eq!(
            refusal.to_string(),
            format!(
                "bundle refused: view `Badge`: its spec changed (bundle {V2}, app {V1}); \
                 view `Meter` (signature {V2}): this app does not have it, or it was not registered before `loadBundle`"
            )
        );
        assert!(refusal.to_json().ends_with(&format!(
            r#""views":[{{"name":"Badge","required":"{V2}","provided":"{V1}"}},{{"name":"Meter","required":"{V2}","provided":null}}]}}"#
        )));
    }

    #[test]
    fn a_manifest_that_cannot_be_read_is_refused() {
        for m in [
            "",
            "not json",
            "[]",
            r#"{"requires":{"views":{"Badge":"1"}}"#,
            r#"{"requires":{"views":{"Badge":"1"}}} x"#,
            r#"{"requires":null}"#,
            r#"{"requires":{"views":[]}}"#,
            r#"{"requires":{"views":{"Badge":7}}}"#,
        ] {
            assert_eq!(check(m, &[("Badge", None)]), Err(BundleRefusal::InvalidManifest), "{m}");
        }
        assert_eq!(
            BundleRefusal::InvalidManifest.to_json(),
            r#"{"message":"bundle refused: manifest.json cannot be read","views":[]}"#
        );
    }

    #[test]
    fn a_view_name_cannot_break_out_of_the_report() {
        let refusal = check(&manifest(r#"{"A\"\\\n":"1"}"#), &[]).unwrap_err();
        assert!(refusal.to_json().contains(r#"{"name":"A\"\\\u000a","required":"1","provided":null}"#));
    }
}
