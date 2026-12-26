---
"@bake-native/compiler": minor
---

**Breaking change.** A native build now looks at how your code uses a global that native does not have, not only at where it reads it.

- **These build now.** `const b = globalThis.Buffer` with a test at each use (`b !== undefined`, `b != null`, `if (b)`, `b?.from()`), `clearImmediate` behind a test of `setImmediate`, an object that a library sets itself (`globalThis.__registry ??= {}`), and a global that is tried inside `try` with a `catch` that does not use the error.
- **These are refused now**, because they crash when they run: `const g = globalThis; g.Buffer.from('a')` at the top of a module, and `const b = globalThis.Buffer; b.from('a')` when only another place in the file asks `typeof b`. Put the test around the use.

The message of a refusal now names the test that makes the build accept it.
