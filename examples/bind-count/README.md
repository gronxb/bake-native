# Rows bound inside a commit (#638)

A measurement for iOS. `BindCountTests.swift` steps through this page and logs, for each step, how many rows the
host binds inside `__bn.commit` and after it. After each step it checks, in the same turn, that every visible cell
shows its row at the right height.

```sh
(cd examples/bind-count && node ../../packages/cli/bin/bake.js build --target ios)
(cd examples/bind-count/react && node ../../../packages/cli/bin/bake.js build --target ios)
```

Then run the test class `BindCountTests` and keep the lines that start with `BINDS`.
