---
name: design-principles
description: >-
  Durable BakeNative decision principles, each tied to the rule, check or
  commit it comes from. Use when a change needs a design decision, when two
  approaches compete, or when reviewing whether a change fits the project.
  Pair with project-goals (what to measure) and empirical-research (how to
  decide with evidence).
---

# Design principles

Use these to decide. When a principle decides something, name it in your reply and say which choice it changed.
When a principle is already a mechanical check, the check wins; do not restate it as prose.

1. **The core decides, hosts apply.** New behavior goes into the Rust core first. Hosts apply core-resolved commands and own only OS bindings (IME, a11y, native scroll and lists, media, windows, widgets). A host-only fix names the OS constraint that forces it.
   Apply: before fixing in a host, ask whether the core can decide it once for all hosts.
   Evidence: AGENTS.md "Host semantics and hop budget"; #1531 "one rule in the core says which rows of a List lack a slot".

2. **One behavior for every renderer.** React, Octane and plain JS share `@bake-native/core`. A fix lands in core or reaches every renderer in the same change. Shared packages stay renderer-agnostic; no React Native compatibility.
   Apply: verify the same case in each renderer; do not add renderer subpaths or closed `'react' | 'octane'` switches to core.
   Evidence: AGENTS.md "Renderer scalability"; `node tools/check-deps.ts`.

3. **Core stays vendor-neutral.** Only general-purpose capabilities go into core, compiler and renderer packages. No third-party shims or compat stand-ins. An external dependency is fine only when it is itself a canonical standard implementation (e.g. `url`, `taffy`, `cssparser`).
   Apply: a library-specific request becomes a primitive, a registry module, or a doctor hint, not a core stand-in.
   Evidence: AGENTS.md "Core decoupling" and "Primitive & CSS subset standards"; `third-party-compat` in `tools/check-repo-rules.ts`.

4. **Web standards, Chromium as the reference.** Native targets implement a strict W3C/WHATWG subset with standard semantics, never a fork or RN defaults. UA defaults stay the three CSS declarations.
   Apply: when native and web differ, move native toward Chromium; check WPT and the Chromium differential.
   Evidence: AGENTS.md "Primitive & CSS subset standards", "Single UA layout rule"; 20 commit subjects mention Chromium (e.g. #1226 focus ring, #1376 underlines).

5. **Fail closed, with a source location.** Unsupported tags, props, CSS, globals or modules are build errors. Never ignore, no-op, or silently fall back.
   Apply: open an allow-list entry only after the feature works on its targets and a test locks it.
   Evidence: `packages/core/src/native-support.json` ("Anything not listed is an error"); README "rejects unsupported features with a source location"; `docs/design/five-platform-parity-plan.md` invariant 1.

6. **The first screen is deterministic.** The build-time `.baked` first screen is drawn before Hermes starts; when the live tree matches, the views on screen are reused. The first commit moves nothing.
   Apply: a change to startup, layout or adoption must keep `viewsCreatedOnAdopt = 0` and `first_commit_shift = 0`.
   Evidence: README "How it works"; `benchmarks/results/latest.json` section C notes; `tests/e2e/first-screen/shift.e2e.ts`.

7. **Develop for the intersection of five platforms.** Web, iOS, Android, macOS and Windows run one scenario set. A failure on one platform is a product bug unless the difference is the platform's nature.
   Apply: fix host, engine or runtime; do not skip, retry or weaken the assertion.
   Evidence: AGENTS.md "E2E tests".

8. **The binary must run tomorrow's update.** An over-the-air update replaces JS, CSS and assets, never the binary, so native parts stay in every binary. App JS stays Hermes bytecode; no JS-to-native compilation, no view flattening.
   Apply: never drop a native part because today's code does not use it.
   Evidence: AGENTS.md "Native parts and over-the-air updates"; `js-to-native` and `view-flattening` in `tools/check-repo-rules.ts`.

9. **Keep the hot paths short.** One Rust-owned `Doc`, no shadow tree or op stream, 0-hop direct paths stay 0-hop.
   Apply: count boundary crossings, thread hops, copies and allocations on the touched hot path against `origin/main`.
   Evidence: AGENTS.md "Zero-hop" and "hop budget"; `docs/design/host-semantics-core.hops.json`.

10. **Fix the cause, never the check.** Do not widen tolerances, mask failures, add stale xfails, or weaken or quarantine a test or oracle.
    Apply: when a gate fails, find why the product differs; change the gate only with a maintainer's decision.
    Evidence: `docs/design/five-platform-parity-plan.md` invariant 4; AGENTS.md "Oracle tests"; `tests/conformance/xfail.json` (stale entries fail CI).

11. **Prove it on the real artifact.** Claims rest on device runs, traces, screenshots or rerunnable probes, not on a passing build or a proxy.
    Apply: show before and after from the command in `project-goals`.
    Evidence: `.agents/skills/benchmark/SKILL.md` (trace-backed metrics); AGENTS.md "Probe first".

12. **Encode repeated lessons as checks.** A rule that was written or corrected twice becomes a lint, check or test.
    Apply: prefer adding a rule to `tools/` over adding a paragraph to AGENTS.md.
    Evidence: `tools/check-repo-rules.ts`, `tools/file-size-ratchet.ts`, `tools/check-legacy-names.ts`.

Inspired by the principles of [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT), adapted to this repository.
