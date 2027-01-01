---
"bake-native": patch
---

`bake dev` for the web prints an error that the page throws in the terminal, with its file and line, and sends it as an `error` event with `--json`, as for native apps.
