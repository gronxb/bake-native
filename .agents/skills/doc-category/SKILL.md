---
name: doc-category
description: Audit and improve an entire public documentation category (or the full docs sidebar) in docs/content/docs/. Checks sequential guide ordering, sidebar/framework sync, removal of raw/low-level CLI expressions, factual accuracy against the repo, and rich Fumadocs UI component adoption. Use whenever reviewing a docs section, reorganizing guides, or preparing public docs for release.
argument-hint: "[category-name | all]"
---

# doc-category: category-level public docs audit & Fumadocs best practices

Use this skill to audit and upgrade an **entire documentation category** (such as `Get Started`, `Building Apps`, `Navigation`, `Existing Apps`, `Native Modules & Views`, `Build & Release`, `Development & Testing`, or `all`) instead of only one isolated page.

## Workflow checklist

```text
[ ] 1 Scan       node tools/doc-category.ts [--category "<Name>"]
[ ] 2 Structure  verify sequential guide order in docs/content/docs/meta.json (no orphans, no duplicate slugs, no misplaced pages, no redundant overlapping pages)
[ ] 3 Pages      audit EVERY page inside the category: accurate category fit, zero broken `#anchor` links, zero contradictory CLI/API claims across sibling pages
[ ] 4 Voice      eliminate low-level/raw CLI flag soup, internal cargo paths, and stale package/aliasing claims
[ ] 5 Fumadocs   upgrade plain markdown walls with Fumadocs UI components (Steps, CodeBlockTabs via ```npm, FrameworkTabs, Files, TypeTable, Callout, Accordions, Cards, ImageZoom screenshots)
[ ] 6 Reader     run a fresh First-Time Reader subagent to verify a newcomer can find and complete every core journey from the sidebar alone
[ ] 7 Gate       node tools/doc-category.ts --strict (0 errors, 0 warnings) + node tools/doc-page.ts on every edited page + pnpm --filter @bake-native/docs build
[ ] 8 Report     category verdict, reordered/merged/edited pages, newcomer journey gaps, remaining warnings
```

### Per-page & cross-page checks inside each category

When auditing a category, inspect **every page in that category together** (never in isolation):
- **Cross-platform framing:** Start shared guides with the common screen, behavior and files. A reader choosing mobile or desktop must be able to follow the example without completing a browser tutorial first. Link to the launch steps in Quick start. Check that the same interaction has a concrete outcome on the supported hosts, and keep exceptions visible. A browser screenshot proves only the browser result.
- **No duplicates:** A slug must appear in only one category (`duplicate-page` check).
- **No redundant overlap:** If two pages in the same category teach overlapping workflows (flagged by `topic-overlap` or manual review, e.g. two competing guides for creating native modules), merge or delete redundant pages directly (no legacy 301 redirect bloat needed pre-launch) and update all internal links.
- **Right category fit:** Verify every page truly belongs in its category:
  - `Building Apps` holds ONLY core, reusable app-building capabilities (styling, UI kits, media, lists, web APIs, hydration) — never app-specific sample walkthroughs.
  - `Navigation` covers entry routes, first-frame parameters, deep links, in-app history, built-in transitions, and custom native transitions. Keep the launch guide, router guide, and transition guides linked.
  - Brownfield host setup belongs in `Existing Apps`, not `Get Started → Installation`.
  - Low-level native module/view/SDK plumbing belongs in `Native Modules & Views`.
- **Valid `#anchor` links & consistent CLI/APIs:** Every `/docs/foo#bar` link must resolve to a real heading/anchor (`broken-anchor`), and sibling pages must agree on CLI commands and APIs.

## First-Time Reader Journey Audit (fresh subagent)

After structural and component fixes, run a fresh read-only subagent pretending to be a **first-time BakeNative user** who only navigates via `docs/content/docs/meta.json` and the linked pages. Test whether each task can be found in ≤ 2 clicks and completed without guessing:

1. **Architecture (Core Concepts):** Can I understand how BakeNative works? *(Keep Core Concepts intact.)*
2. **First-time setup (`첫 설치`):** Where do I install prerequisites and the CLI without hitting dead ends?
3. **Greenfield app (`그린필드 설치 및 실행`):** Can I start on iOS, Android, macOS, Windows or web, then run the same screen on another platform without rewriting it?
4. **Native components & modules (`네이티브 컴포넌트`):** Can I find Universal UI, SwiftUI, native views, and `bake add` registry modules?
5. **Brownfield integration (`브라운필드 통합`):** Can I embed a BakeNative screen into an existing iOS or Android app and check its cost?
6. **Navigation:** Can I open a deep link before JavaScript starts, then push another screen and go back in React or Octane?

Every gap the newcomer hits (missing link, unclear next step, buried page, ambiguous command) is a finding to fix before release.

## 1. Category structure & reading order

Every category in `docs/content/docs/meta.json` must read like a progressive guide:

1. **Get Started** covers installation, the first working app and native launch steps.
2. **Core Concepts** keeps its existing structure.
3. **Building Apps** covers reusable UI, platform APIs and startup. Keep framework-specific examples together in `FrameworkTabs`.
4. **Navigation** starts with launch screens and deep links, then covers the React and Octane routers, built-in native transitions (per-preset options, usage, and demos), and custom Swift/Kotlin native transitions.
5. **Existing Apps** covers embedding, integration cost and migration from React Native.
6. **Native Modules & Views** covers installation, the catalog, publishing a registry and creating a custom module or view. Keep SDK integration with custom modules.
7. **Development & Testing** covers preview, agents, app testing and troubleshooting. Keep repository-only test commands out of app guides.
8. **Build & Release** distinguishes standalone apps, features for a host and updates. Keep npm publishing for maintainers outside public guides.
9. **Reference** lets readers look up a command, configuration option, supported API, file format or term.

Update landing links, cards, same-page jumps and examples when a page moves. Before launch, link directly to the destination without adding redirects.

## 2. Zero low-level / raw CLI expressions

Public guides must show clean, idiomatic commands—never internal monorepo plumbing:

- Use npm code fences with `npm create bake-app my-app`, `npm run ios` or `npx bake add haptics`. The site generates pnpm, npm, Yarn and Bun tabs. Limit pnpm-only commands to explicitly labeled source checkouts.
- Write installation steps for a released app. Use registry package names. Never put local `link:`, `file:`, `workspace:` or relative dependency paths in app install commands. Keep contributor setup separate from the default journey.
- Put renderer-specific installs, imports and examples in matching `FrameworkTab` blocks. Verify each sidebar choice shows only its own binding in the page and Copy Markdown. Identify shared prerequisites separately and say when the starter already includes them.
- Landing copy buttons, terminal samples and Fumadocs use the same package manager preference and formatter. Verify that changing the manager updates both the displayed command and clipboard text.
- **Never expose monorepo-only commands or paths to external readers (`monorepo-internal`):** Readers do not have `../../native/rust/Cargo.toml`, `--root examples/...`, or `tests/e2e/...` on their machine. Use `bake dev --target mac|windows`, `bake run ios|android`, or tuck optional contributor source-checkout commands inside `<Accordion>`.
- **Verify facts against the repo:**
  - CLI binary (`bake`) lives in `bake-native` (never `@bake-native/react` or `@bake-native/octane`).
  - Components are imported directly from `@bake-native/react` or `@bake-native/octane` (no hidden `'react-native'` auto-aliasing).

## 3. Maximize Fumadocs UI components

All components below are wired in `docs/src/components/mdx.tsx`—use them instead of plain markdown walls:

| Pattern | Use this Fumadocs component |
| --- | --- |
| Sequential setup or walkthrough | `<Steps><Step>...</Step></Steps>` |
| Package manager & CLI commands | Native Fumadocs ` ```npm ` or ` ```package-install ` block (auto-generates persistent `pnpm` / `npm` / `yarn` / `bun` `CodeBlockTabs` via `remarkNpm`) |
| React vs. Octane code | `<FrameworkTabs><FrameworkTab value="React">...</FrameworkTab><FrameworkTab value="Octane">...</FrameworkTab></FrameworkTabs>` |
| Platform-specific tabs (iOS / Android / Desktop) | `<Tabs items={['iOS', 'Android', 'macOS & Windows']}>` |
| Directory / build output trees | `<Files><Folder name="dist" defaultOpen><File name="app.hbc" /></Folder></Files>` |
| Options, metrics, or API property reference | `<TypeTable type={{ ... }} />` |
| Tips, prerequisites, warnings | `<Callout type="info\|warn\|error" title="...">` |
| Highlighting added/changed lines in guides | Shiki diff annotations `// [!code ++]` and `// [!code --]` inside multi-line fenced code blocks (never minified onto one line) |
| Per-preset / multi-variant feature demos | One `###` section per preset (or symmetric pair) pairing options (`<TypeTable>`), `// [!code ++]` usage snippet, and focused `<TeaserVideo>` / screenshot |
| Optional deep dives / source-checkout commands | `<Accordions type="single"><Accordion title="...">` (never hide primary options, setup, or paired-screen wiring inside accordions) |
| Next-step navigation | `<Cards><Card title="..." href="..." description="..." /></Cards>` |
| Screenshots & diagrams | Standard Markdown image from `docs/public/images/` (auto-wrapped in `<ImageZoom>`, paired with `<Tabs>` for multi-platform captures) or `<TeaserVideo>` |

### Screenshot & visual evidence policy

- Save real platform captures under `docs/public/images/<topic>-<platform>.jpg` (or `.webp`) and embed with descriptive alt text (`![macOS GPUI window](/images/shadcn-mac-dark.jpg)`).
- Every Building Apps or Navigation page needs real visual evidence: whenever an interactive UI, gesture, animation, overlay, or transition can be recorded on a simulator, device, or browser, record and embed a focused `<TeaserVideo>` demo (whose video and poster files both exist in `docs/public/` and are visually frame-checked); fall back to a screenshot with descriptive alt text when motion does not apply or recording is unavailable. Never stack a duplicate static poster image right above its own `<TeaserVideo>`. Check that the result matches the example and both framework selections show relevant visuals. Place framework-specific captures in their own tabs.
- Every page of the **Built-in APIs** and **Universal UI components** categories shows its own example working (`missing-demo`): a recorded `<TeaserVideo>` of the interaction, or a registered `<…Motion />` graphic when the example cannot be recorded or a rule needs explaining. A static result gets a real screenshot beside the motion graphic. Record, encode and caption clips as [doc-page](../doc-page/SKILL.md#show-the-example-working) describes. The audit also rejects a clip without its files (`invalid-video`) and a motion graphic that is not registered (`invalid-motion`).
- Prefer showing real Web / iOS / Android / macOS / Windows captures on onboarding (`quick-start`), UI (`ui`, `shadcn`, `swift-ui`), and platform (`desktop`, `ios`, `android`) guides so newcomers immediately see what working output looks like.
- Never commit fabricated or placeholder screenshots; capture from a real run (`bake inspect capture`, Simulator/Emulator, or browser) or reuse verified captures in `docs/public/images/`.

### Platform and version audit

Check every public page: concepts, guides, API and component references and every registry module or view. Each one states its platforms and version (`missing-availability`), except the pages that document no feature (`NO_FEATURE_PAGES` in `tools/doc-evidence.ts`). Require the line before readers copy code. Use the `<Availability />` convention in [doc-page](../doc-page/SKILL.md). On multi-feature pages check each section, including exceptions to the common platform list.

Compare package versions, the registry's latest release and Bake range, and JSDoc on module exports in `registry/availability.d.ts` with the actual operations. A target with only placeholder code cannot count as supported. Keep OS minimums, hardware needs, framework-specific behavior and method limits explicit. Check that neighboring guides, mobile layout and exported Markdown agree. Do not infer an introduction version from a release number.

## 4. Verification commands

Run all three before finishing a category pass:

```sh
node tools/doc-category.ts
node tools/doc-page.ts <changed-mdx-files...>
pnpm --filter @bake-native/docs typecheck && pnpm --filter @bake-native/docs build
```
