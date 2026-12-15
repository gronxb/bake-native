---
'bake-native': patch
---

A native React or Strong Octane build with `locales` builds again. It bakes one `frame.baked` in the first configured locale, the language `locale()` returns on native hosts, instead of failing with "The manifest does not pair frame.baked with this bundle for en".
