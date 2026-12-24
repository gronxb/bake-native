//! The order in which the names of a CSS `font-family` list are tried, without any font API.

/// What one name of the list stands for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Name<'a> {
    /// The font the host draws unstyled text with. Nothing after it is tried: it has the system's fallback.
    HostDefault,
    /// An installed family.
    Family(&'a str),
}

/// The installed families that stand for the generic names.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Generics {
    /// Chromium's settings on macOS, `chrome/app/resources/locale_settings_mac.grd`:
    /// `IDS_SERIF_FONT_FAMILY` Times, `IDS_SANS_SERIF_FONT_FAMILY` Helvetica, `IDS_FIXED_FONT_FAMILY` Menlo,
    /// `IDS_CURSIVE_FONT_FAMILY` Apple Chancery, `IDS_FANTASY_FONT_FAMILY` Papyrus,
    /// `IDS_MATH_FONT_FAMILY` STIX Two Math, `IDS_STANDARD_FONT_FAMILY` Times.
    /// `ui-serif`, `ui-monospace`, `ui-rounded` and `ui-sans-serif` are no keywords in Chromium
    /// (`css_value_keywords.json5`): they are names of families that are not installed.
    Mac,
    /// The same names as `bake-text-windows/src/font.rs`.
    Windows,
}

impl Generics {
    pub(super) const HOST: Self = if cfg!(target_os = "macos") { Self::Mac } else { Self::Windows };

    fn read(self, name: &str) -> Name<'_> {
        let is = |keyword: &str| name.eq_ignore_ascii_case(keyword);
        if is("system-ui") || is("-apple-system") || is("BlinkMacSystemFont") {
            return Name::HostDefault;
        }
        if self == Self::Windows && (is("ui-sans-serif") || is("ui-rounded")) {
            return Name::HostDefault;
        }
        let of = |mac, windows| Name::Family(if self == Self::Mac { mac } else { windows });
        if is("serif") || is("-webkit-standard") {
            of("Times", "Times New Roman")
        } else if is("sans-serif") {
            of("Helvetica", "Arial")
        } else if is("monospace") {
            of("Menlo", "Consolas")
        } else if is("cursive") {
            of("Apple Chancery", "Comic Sans MS")
        } else if is("fantasy") {
            of("Papyrus", "Impact")
        } else if self == Self::Mac && is("math") {
            Name::Family("STIX Two Math")
        } else if self == Self::Windows && is("ui-serif") {
            Name::Family("Times New Roman")
        } else if self == Self::Windows && is("ui-monospace") {
            Name::Family("Consolas")
        } else {
            Name::Family(name)
        }
    }
}

/// One usable entry of the list, in CSS order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) enum Entry<T> {
    /// A family the app declares with `@font-face`.
    Bundled(String),
    /// What `installed` answered for a family of the system.
    Installed(T),
    HostDefault,
}

/// Each name in turn: the app's own family of that name, else the installed one, else the next name.
/// The list always ends in [`Entry::HostDefault`].
pub(super) fn entries<T>(
    families: &[String],
    generics: Generics,
    bundled: impl Fn(&str) -> bool,
    mut installed: impl FnMut(&str) -> Option<T>,
) -> Vec<Entry<T>> {
    let mut out = Vec::with_capacity(families.len() + 1);
    for raw in families {
        let name = bake_text::faces::family_name(raw);
        if bundled(name) {
            out.push(Entry::Bundled(name.to_owned()));
            continue;
        }
        match generics.read(name) {
            Name::HostDefault => break,
            // CSS cannot name the system's hidden fonts, such as `.AppleSystemUIFont`.
            Name::Family(name) if name.is_empty() || name.starts_with('.') => {}
            Name::Family(name) => out.extend(installed(name).map(Entry::Installed)),
        }
    }
    out.push(Entry::HostDefault);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The list as text; the system has every family named in `system`, and the app declares `Brand`.
    fn order(list: &[&str], generics: Generics, system: &[&str]) -> Vec<String> {
        let families: Vec<String> = list.iter().map(|s| (*s).to_owned()).collect();
        let installed = |name: &str| system.iter().find(|s| s.eq_ignore_ascii_case(name)).map(|s| (*s).to_owned());
        entries(&families, generics, |name| name.eq_ignore_ascii_case("Brand"), installed)
            .into_iter()
            .map(|e| match e {
                Entry::Bundled(name) => format!("app:{name}"),
                Entry::Installed(name) => name,
                Entry::HostDefault => "default".to_owned(),
            })
            .collect()
    }

    const MAC: &[&str] = &["Georgia", "Times", "Helvetica", "Menlo", "Papyrus", "Apple Chancery", "STIX Two Math"];

    #[test]
    fn a_generic_name_counts_at_its_own_place() {
        let mac = |list: &[&str]| order(list, Generics::Mac, MAC);
        assert_eq!(mac(&["serif", "Georgia"]), ["Times", "Georgia", "default"]);
        assert_eq!(mac(&["Georgia", "serif"]), ["Georgia", "Times", "default"]);
        assert_eq!(mac(&["MONOSPACE"]), ["Menlo", "default"]);
        assert_eq!(mac(&["sans-serif"]), ["Helvetica", "default"]);
        assert_eq!(mac(&["cursive", "fantasy", "math"]), ["Apple Chancery", "Papyrus", "STIX Two Math", "default"]);
    }

    #[test]
    fn a_family_that_is_not_installed_gives_way_to_the_next_name() {
        assert_eq!(order(&["No Such Font", "georgia"], Generics::Mac, MAC), ["Georgia", "default"]);
        assert_eq!(order(&["ui-monospace", "Menlo"], Generics::Mac, MAC), ["Menlo", "default"]);
        assert_eq!(order(&["ui-serif"], Generics::Mac, MAC), ["default"]);
        assert_eq!(order(&["serif"], Generics::Mac, &[]), ["default"]);
        assert_eq!(order(&[".AppleSystemUIFont", ""], Generics::Mac, &[".AppleSystemUIFont", ""]), ["default"]);
    }

    #[test]
    fn the_system_font_ends_the_list() {
        for system in ["system-ui", "-apple-system", "BlinkMacSystemFont"] {
            assert_eq!(order(&["Brand", system, "Georgia"], Generics::Mac, MAC), ["app:Brand", "default"]);
        }
        assert_eq!(order(&[], Generics::Mac, MAC), ["default"]);
    }

    #[test]
    fn the_apps_own_family_wins_over_an_installed_one_of_the_same_name() {
        let system = &["Brand", "Georgia"];
        assert_eq!(order(&["'Brand'", "Georgia"], Generics::Mac, system), ["app:Brand", "Georgia", "default"]);
    }

    #[test]
    fn windows_has_its_own_families() {
        let system = &["Times New Roman", "Arial", "Consolas"];
        assert_eq!(
            order(&["ui-serif", "sans-serif", "ui-monospace", "ui-rounded", "Arial"], Generics::Windows, system),
            ["Times New Roman", "Arial", "Consolas", "default"]
        );
    }
}
