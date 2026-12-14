---
"bake-native": minor
"@bake-native/core": minor
"@bake-native/react": minor
"@bake-native/octane": minor
"@bake-native/testing-react": minor
"@bake-native/testing-octane": minor
---

Add a production crash symbolication pipeline (`bake build` now composes TS/TSX/TSRX → JS → Hermes `.hbc` source maps with deterministic ECMA-426 Debug IDs into isolated `dist/symbols/<target>/`, and `bake symbolicate` resolves Hermes/web stacks, verifies symbol integrity, and integrates with Sentry/crash reporters) and introduce dedicated virtual component testing packages (`@bake-native/testing-react` and `@bake-native/testing-octane`) with `render`, Testing Library-style queries, `fireEvent`, `mockNativeModule`, `emitHostEvent`, `waitFor`, `cleanup`, and `octaneTestPlugin`.
