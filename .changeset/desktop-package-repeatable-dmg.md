---
'bake-native': patch
---

`bake package desktop` can now package again into the same output directory. Re-packaging a mac target with `dmg` set no longer fails with `ENOTDIR`, and re-packaging a Windows target with `msix` or `nsis` no longer fails with `EPERM`. The installers, the app (`.app` or `windows/`) and the update feed are now published together: if any step fails, the previous release stays as it was, so the feed's `sha256` always matches the published installer. Styled DMGs now mount under the system temp directory, so they also build when the project is on an external volume. The Finder layout step retries while Finder is still opening the window, instead of failing with `-1728` or `-10006`.
