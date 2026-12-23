# Rows bound inside a commit (#638)

A measurement for iOS. `BindCountTests.swift` steps through this page with the real renderers.

- `BindCountTests` logs, for each step, how many rows the host binds inside `__bn.commit` and after it, and checks
  the first drawn frame: every visible cell shows its row at the right height. A control makes the list bind rows
  inside a commit, so a count of 0 means something.
- Its `testFastScroll…` tests move the list 200 points per frame, down and back, and check every frame.
- `FocusPageTests` hides or removes a focused field and logs when the page's `onBlur` runs.

```sh
(cd examples/bind-count && node ../../packages/cli/dist/bake.js build --target ios)
(cd examples/bind-count/react && node ../../../packages/cli/dist/bake.js build --target ios)
```

Then run the test classes `BindCountTests` and `FocusPageTests`, and keep the lines that start with `BINDS` or `FIELD`.
