---
name: doc-page
description: Write any doc (internal engineering docs under docs/design/, or public website docs under docs/content/docs/) so it fits the reader’s task and sidebar category, stays accurate and readable, passes node tools/doc-page.ts, and clears an adversarial review by a fresh doc-critic subagent. Use whenever you are asked to write, draft, document, summarize into a doc, or update a doc under docs/. Not for code comments, commit messages, chat answers or generated API references.
argument-hint: "<what the doc is about> [path]"
---

# doc-page: clear structure, visual-first public docs, verified facts, adversarial review

Every doc ends the same way: it passes `node tools/doc-page.ts <path>` and a fresh reviewer subagent says PASS.
Never hand over a doc that has not done both. Pick the right mode for the path:

| Path | Mode | Shape |
|---|---|---|
| `docs/design/*.md` (internal engineering doc) | `design` | One-page decision doc (`Problem`, `Decision`, `Alternatives`, `Expected result` proof table, `Not doing`, `Risks`) |
| `docs/content/docs/concepts/*.mdx` (public concept doc) | `public` | **Visual-first**: color-coded diagrams/cards (`<...Diagram />`, `<...Chart />`, `<Callout>`, `<Tabs>`, `<Cards>`), plain-English headings, zero raw CLI proof tables |
| `docs/content/docs/guides/**/*.mdx` (public guide / how-to) | `public` | **Code-first**: lead with minimal, copy-pasteable code blocks (`<Tabs>` for React/Octane or iOS/Android) and 1–2 line captions, not prose essays |

Copy this checklist into your work and tick it off:

```text
[ ] 1 Brief     write down the brief verbatim (the user's words + what the doc must answer)
[ ]   Placement public pages: choose a reader task, sidebar category and page or section before drafting
[ ] 2 Facts     probe the repo; every claim, number, and diagram label has a file:line or command you ran
[ ] 3 Draft     design mode: fill template.md · public mode: build/use visual diagrams + crisp plain-English prose
[ ] 4 Proof     design mode: run Expected result rows · public mode: verify every number, API, and snippet directly
[ ] 5 Gate      node tools/doc-page.ts <path>  → exit 0
[ ] 6 Review    new reviewer subagent; fix; repeat (max 3 rounds)
[ ] 7 Report    verdict, path, public sidebar placement, open findings
```

## 1–3 Draft: Internal engineering docs (`docs/design/*.md`)

- Start from [template.md](template.md). [example.md](example.md) is a finished doc that passes; match its density.
- Path: the one given, else `docs/design/<kebab-slug>.md`. One doc per decision; two subjects make two pages.
- Language: the user's language for the prose. Section headings stay as in the template (the gate reads them).
- Sections, in order: Problem, Decision, Alternatives (optional), Expected result, Not doing (optional), Risks (optional).
- Lead with the answer. The TL;DR is the decision plus what a reader sees when it works, not the topic.
- Prefer a table to prose for anything with 3+ attributes, a numbered list for steps, a code block for code.
  One idea per paragraph, at most 3 sentences; sentences at most 25 words.
- Long material (full API lists, logs, data) does not go on the page: link the file or put it in its own doc.

## Choose where a public answer belongs

Do this before drafting, even when changing one section.

1. Write down the reader's question and the outcome they need. Identify the audience and where they start, such as a new app or an existing native host.
2. Read `docs/content/docs/meta.json`, relevant folder metadata and neighboring pages. Search titles, headings, code and links across categories for an existing answer. Use [doc-category](../doc-category/SKILL.md) for the category definitions.
3. Choose one main location. Extend the guide where readers perform the task. Put field names, defaults and limits in Reference. Link other entry points to the relevant heading.
4. Merge duplicate instructions. Move misplaced content to the category where readers look for it. Add a page only for a distinct task that needs its own steps and outcome. Keep prerequisites before those steps and link the next action.
5. Record the chosen sidebar path, the closest alternative and why the chosen location fits in your working notes. Verify a newcomer can find it from the sidebar in at most two clicks using the labels alone.

For example, explain how to set a launcher icon in the mobile setup guide. Link to it from packaging, document `app.icon` under app settings and explain who owns the icon in the embedding guide.

## 1–3 Draft: Public website docs (`docs/content/docs/**/*.mdx`)

Public pages are read by developers learning BakeNative, not reviewers grading an internal PR:

- **Lead with shared code.** Explain what readers can reuse on iOS, Android, macOS, Windows and the web. Let them start on their own platform. Link to the [platform launch commands](/docs/quick-start#run-the-counter) from shared examples. Keep platform-specific instructions scoped to the platforms they support.
- **Show what carries over.** Use the same interaction and expected result across hosts. Label screenshots with their actual platform and framework. Distinguish building a bundle from launching an app. Document platform exceptions next to the affected API.
- **Visual first for concepts, never a monochrome wall of text:** Explain architecture, timelines, comparisons, and trade-offs with color-coded diagram/chart components (`docs/src/components/concept-diagrams.tsx`, `comparison-charts.tsx`) using dark cards (`bg-fd-card` / `border-fd-border`) and semantic accents (`sky`, `emerald`, `amber`, `rose`) so a reader gets the core idea in 10 seconds.
- **Code first for guides, not prose essays:** Every step in a guide (`docs/content/docs/guides/**`, `modules/**`, `quick-start.mdx`) leads with the smallest complete, copy-pasteable code block (`<Tabs>` when React/Octane or iOS/Android differ) plus 1–2 crisp sentences explaining *why* or *what changes*. Never write a paragraph describing code that 6 lines of real code would show directly.
- **Highlight added/changed lines with `// [!code ++]`:** Whenever a guide adds an API, prop, option, or native registration onto existing code, annotate the key lines with `// [!code ++]` (and `// [!code --]` when replacing an older line) so developers see the exact diff at a glance. Format code cleanly across multiple lines—never minify objects onto one line to save line count.
- **Document multi-preset APIs one by one (with options, usage, and demo):** When a feature exposes multiple named presets or modes (such as stack transition templates), give each preset or symmetric pair its own `###` section with: (1) its allowed options and defaults (`<TypeTable>` or narrow table), (2) a minimal copy-pasteable snippet with `// [!code ++]`, and (3) a focused demo clip or screenshot of that exact behavior. Never dump 10+ distinct motions into one summary table and a single long compilation video.
- **Show both ends of paired flows inline:** When a feature connects two screens or two files (for example, shared-element `zoom` matching a source `id` on the origin screen to a destination `id` on the target screen), show both sides inline in readable code with `// [!code ++]`. Never hide required wiring behind file-download links or inside `<Accordion>`.
- **Keep core options and setup out of `<Accordion>`:** Put primary options, configuration, and copy-pasteable examples directly on the page. Reserve `<Accordion>` strictly for optional deep dives, edge-case troubleshooting, or contributor source-checkout commands.
- **Split distinct developer workflows across pages:** Keep "using built-in JS/TS APIs" and "writing custom Swift/Kotlin host extensions" on separate sibling pages under the same sidebar category, linked with `<Cards>`.
- **No internal proof tables on public pages:** Never put `## Expected result` or `| # | Check | How | Expect | Seen |` tables or wide `node -e "..."` shell commands in tables on `bake-native.com`. Keep verification commands in tests, `docs/design/`, or collapsed `<details>` when needed.
- **Human headings and plain language:** Use natural topic headings (`## How it works`, `## React vs. Octane`), frontmatter `title:` + `description:` (never a duplicate `# H1` in the body), short sentences (≤ 25 words), short paragraphs (≤ 3 sentences), and narrow readable tables (≤ 4 columns, inline code in table cells ≤ 90 chars).
- **Use Fumadocs hierarchy:** Pair diagrams with `<Callout>`, `<Tabs>`, `<Steps>`, `<Files>`, `<TypeTable>`, and `<Cards>` for next steps. Hide low-level binary/internal details inside `<Accordions>` or link to reference pages.
- **Attach real demo videos whenever recordable (else real screenshots):** For any interactive UI, gesture, animation, overlay, sheet, context menu, navigation, or platform feature that can be recorded on a simulator, device, or browser, record a focused, trimmed real demo video under `docs/public/videos/` with a poster image under `docs/public/images/`, register it in `docs/src/components/teaser-video.tsx`, and embed it with `<TeaserVideo>` (visually verify frames before committing). When motion/interaction does not apply or recording is unavailable, include real screenshots under `docs/public/images/` (e.g. `![iOS preview](/images/shadcn-ios-dark.jpg)` — automatically click-to-zoom via Fumadocs `<ImageZoom>`). Never use placeholder or fabricated media.

## Show platform and version support

- Put a standalone `<Availability scope="core" />` before the first example in an API reference or feature guide. Use `renderer`, `router` or `cli` for the corresponding package family. Set `targets="ios android"` when the example covers a subset of `ios android mac windows web`. Label narrower operations beside their examples.
- Put `<Availability module="location" />` below each catalog heading. Fumadocs expands it for the site and Markdown. Read the version, Bake compatibility and implementation targets from the latest registry release. Never infer a first supported version from the current version.
- Verify actual behavior in the host and browser. A placeholder, an unavailable result or a rejected call does not establish support. For exceptions, document the module's type export in `registry/availability.d.ts` with one JSDoc tag per target, such as `@platform windows unavailable`, `@platform ios 17+` or `@platform web React`. The AST reader attaches tags to the exported spec. Keep immutable registry releases intact.
- Explain permissions, hardware, fallback behavior and method-level limits near the call. Check minimum OS versions against host settings or implementation guards. Verify the generated support line in the site and copied Markdown. Use platform tabs for different steps and a callout for exceptions.

## Converting an existing doc

- The original (`git show HEAD:<path>`) is the source. Before writing, list its load-bearing facts in a
  scratch ledger: rules, decisions and rejected options, type mappings, limits, paths, commands, error texts.
- Every ledger fact lands on the new page set, or is dropped only because the repo shows it is no longer
  true (say which file shows it). Report the drops.
- Check each fact against the current repo; fix stale ones rather than copying them.
- For internal docs, one page is the cap, not a reason to cut facts; split into `<dir>/<name>/` if needed.
- When moving or merging public pages, update sidebar entries, landing links, cards and anchors. Before launch, link directly to the new location without adding redirects.
- The critic's brief names the original: "Every load-bearing fact of `HEAD:<path>` survives or is dropped
  because the repo shows it untrue."
- Not converted: living state files that a tool or skill reads by section (`five-platform-parity-plan.md`).

## 4 Expected result (internal engineering docs only)

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | the promise being proven | `exact command` or `file:line` or [link](path) | the exact output, number or state that means pass | ✅ date · ❌ what happened · ⏳ |

- Each row must be able to fail. "works", "is correct", "as expected" are not an Expect; `10 passed`, `exit 0`,
  `p95 4.2 ms → 1.1 ms`, "the button shows `Saved`" are.
- Cover the main promise of the Decision first, then the edge that would hurt most. 1 to 8 rows.
- ✅ only for what you ran or saw in this session, with the date. A row you could not run stays ⏳ and the
  report says why. A ❌ stays on the page with what happened; never delete a failing row to pass.
- For a before/after, put both numbers in Expect (`before → after`) and the command that measures them in How.

## 5 Gate

Run `node tools/doc-page.ts <path>` and fix every line it prints. It auto-detects `docs/content/docs/**/*.mdx` as `public` mode and everything else as `design` mode. For public pages, also run `node tools/doc-category.ts --strict` to catch missing pages, duplicates and broken links.
Check the actual category fit and reading order separately. Start review once the applicable checks pass.

## 6 Adversarial review (always a subagent, a new one every round)

The reviewer's instructions are [critic.md](critic.md), the same for every agent. Start a fresh reviewer
with only this prompt:

```text
Read .agents/skills/doc-page/critic.md and follow it as your instructions. Do not edit any file and do not start agents.
Review round <N>.
Doc: <path>
Brief (verbatim): <the brief from step 1>
<round 2+: Open findings from round N-1, with my rebuttal for each one I did not fix:>
<the previous findings, verbatim, each followed by "fixed" or "rebuttal: <one line + evidence>">
```

| Agent | How to start the reviewer |
|---|---|
| Claude Code | Agent tool, `subagent_type: "doc-critic"` ([.claude/agents](../../../.claude/agents/doc-critic.md)); before a restart loads it, `general-purpose` |
| Codex | `spawn_agent` with the prompt, then wait for it |
| Gemini CLI | the `doc-critic` subagent ([.gemini/agents](../../../.gemini/agents/doc-critic.md)) |
| No subagent tool | a new headless run: `claude -p`, `codex exec` or `gemini -p` with the prompt |

Never add your reasoning, your self-assessment, or why the doc is good: the critic judges the page, not you.
Never resume a previous critic; a fresh one has not seen the earlier draft.

Then:

1. Run `git status --short`: the critic must not have changed a file (only its prompt forbids Bash writes).
   Fix every BLOCKER and MAJOR, rerun the gate, and update Seen for any proof you reran.
2. If you think a finding is wrong, do not drop it: write a one-line rebuttal with evidence for the next round.
   Only a critic can accept a rebuttal.
3. Stop when the critic returns PASS (zero BLOCKER, zero MAJOR) and the gate exits 0.
4. After round 3 without PASS, or when two rounds in a row return the same findings, stop and hand the
   open findings to the user. Never call that a pass.

## Calibrate the critic

When `critic.md` or this skill changes, prove the critic still bites: copy [example.md](example.md) to
the scratchpad, change E2's Expect to `9 passed`, and run one review round on the copy (brief: "the
doc-page harness decision doc"). It must return FAIL with a BLOCKER R3 on E2. A PASS means the critic
is broken; fix the rubric before trusting any review.

## 7 Report to the user

Keep it short, in the user's language:

```text
<path>  ·  doc-critic PASS in round N  (or: NOT PASSED after 3 rounds)
Proof: E1 ✅ E2 ✅ E3 ⏳ (or verified repo checks for public docs)
Fixed in review: <the 1–3 findings that changed the doc most>
Open: <MINOR findings left, or the unresolved BLOCKER/MAJOR findings>
```

Do not paste the doc into the chat; link the path.
