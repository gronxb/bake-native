# bake-css

The CSS engine of the Rust core (it began as a port of the Swift `BakeNativeCSS` engine, since
removed): the cascade (Chromium's UA stylesheet, `src/user_agent.rs`; selectors and specificity, inheritance, custom
properties, media queries), the typed computed values, transforms, transitions and `@keyframes`
(opacity, transform, background-color), and `StyleBinary`, the `ComputedStyle` encoding embedded in
baked `.baked` snapshots. It has no `unsafe` (`#![forbid(unsafe_code)]`) and aims for zero dependencies by default, accepting only canonical standard-spec crates when warranted (see `AGENTS.md` "Web & CSS standards"). `StyleResolver` is `!Send` and keeps lazy caches.

## What native supports

There is no hand-written list of gaps here. What native targets support, and where they differ, is
data: the rules and target lists in `src/support.rs` (the fail-closed lint). The docs' [support
list](../../../../docs/content/docs/reference/support.mdx) (https://bake-native.com/docs/reference/support)
is generated from it with `pnpm support-list`, and `pnpm check` fails when the two differ.

## Usage

```rust
use bake_css::*;

let sheet = StyleSheet::new(app_css);
let resolver = StyleResolver::new(&[&sheet], MediaEnvironment::new(ColorScheme::Dark, 800.0, 600.0));
// `node` implements `CssElement`; the app's top node returns `None` from `parent()`.
let style = resolver.resolve::<_, &str>(&node, None, Some(resolver.root_style()));
let bytes = style.to_binary(); // == Swift `encodeBinary(into:)`
```

The API mirrors the Swift engine, with these differences:

- `CssElement` is implemented on a cheap, clonable handle. Swift's top node returns
  `resolver.root` as its `cssParent`. Here it returns `None`, and the engine mounts it under the
  synthetic `<html><body><div id="root">` chain itself.
- Inline styles are `&[(K, InlineValue)]` instead of `[String: Any]`. They are applied in the same
  order: shorthands first, then longhands, each group sorted by name.
- `font_family` and `custom_properties` are `Arc`s, so inheriting them is a refcount bump, the way
  Swift's copy-on-write arrays and dictionaries behave.

## Tests

- `tests/swift/`: the 103 Swift `BakeNativeCSSTests`, with one module per Swift file and the same
  fixtures and expected values.
- `tests/golden.rs`: the Rust cascade must encode to exactly the StyleBinary bytes the Swift engine
  wrote, and decoding those bytes and re-encoding them must reproduce them. The cases are:
  - ReferenceApp in both schemes, from readable and from minified CSS;
  - the StyleBinary, motion, gradient and misc cases;
  - a hand-built edge style;
  - hashes of the 150-run RobustnessTests mutation corpus.
