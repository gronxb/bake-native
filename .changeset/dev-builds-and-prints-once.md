---
"bake-native": patch
---

`bake dev` builds once for one save, also when the system reports the save again later. An error that the page in the browser repeats is printed in full once, and then only with its count. With `--json` it is one `error` record, which now has an `id`, and each count is a new event: `{"event":"errorCount","target":"web","id":1,"count":200}`.
