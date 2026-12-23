---
"bake-native": patch
---

`bake check --typecheck` no longer reports a pass for `.tsrx` files, which TypeScript cannot read. It lists the files that were not type checked, and the JSON report has them in `typecheck.unchecked`. A `.ts` file that imports an existing `.tsrx` file no longer fails the check.
