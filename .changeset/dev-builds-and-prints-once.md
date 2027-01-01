---
"bake-native": patch
---

`bake dev` builds once for one save, also when the system reports the save again later. An error that the page in the browser repeats is printed in full once, and then only with its count. With `--json` each `error` record of the web target has a `count`.
