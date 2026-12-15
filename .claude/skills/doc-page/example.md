# One-page doc harness

> **TL;DR** Internal design docs fit on one page with fixed sections and a proof table. Public guides lead with examples and concepts with visuals. Both pass a script and a fresh review.

Status: Accepted · Owner: gronxb · Date: 2026-12-12 · Type: decision

## Problem

Before this harness, agent-written docs in `docs/design/` ran from 16 to 662 lines, each with its own outline.
A reader cannot find the decision or tell whether it was ever checked.
The writer also grades its own work, and a self-review misses what it argued itself into.

## Decision

Use the `doc-page` skill for both formats. Internal design docs follow these three stages.

| Stage | Who | Passes when |
|---|---|---|
| Draft | the writer, from `template.md` | every fact has a source in the repo or a probe |
| Gate | `node tools/doc-page.ts` | exit 0: section order, one page, short sentences and paragraphs, proof table |
| Review | a new `doc-critic` agent each round | zero BLOCKER and zero MAJOR findings |

Problem, Decision and Expected result are required; Alternatives, Not doing and Risks are optional.
The skill lives in `.agents/skills/doc-page`, which Codex and Gemini CLI load; Claude Code loads a copy under `.claude/skills`.

The reviewer's rules are one file, `critic.md`, for every agent.
`.claude/agents/doc-critic.md` and `.gemini/agents/doc-critic.md` only point to it; Codex passes it to `spawn_agent`.

The critic gets the doc path, the brief and the open findings, never the writer's reasoning.
It tries to break the doc, quotes the line behind each finding, and reruns cheap proofs.

After three rounds, or two rounds with the same findings, the open findings go to the user.
This page is also the fixture of `tools/doc-page.test.ts`: keep every section and keep it passing the gate.

## Alternatives

| Option | Why not |
|---|---|
| A style guide alone | nothing enforces it; drift comes back in a week |
| The writer reviews itself | it shares the blind spots of the draft it just wrote |
| One score from 1 to 10 | a score cannot name the line to fix; pass or fail per check can |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | This example passes the gate | `node tools/doc-page.ts .agents/skills/doc-page/example.md` | exit 0, prints `passes` | ✅ 2026-12-12 |
| E2 | Each gate rule rejects its bad case | `pnpm exec vitest run tools/doc-page.test.ts` | `15 passed`, 0 failed | ✅ 2026-12-15 |
| E3 | The blank template fails | `node tools/doc-page.ts .agents/skills/doc-page/template.md` | exit 1, `[unfinished]` lines | ✅ 2026-12-12 |
| E4 | The critic's prompt carries no reasoning | [SKILL.md](SKILL.md), step 6 | only round, path, brief, findings and rebuttals | ✅ 2026-12-12 |
| E5 | Both critic agents read the one rule file | `git grep -c "doc-page/critic.md" -- .claude/agents .gemini/agents` | `.claude/agents/doc-critic.md:1` and `.gemini/agents/doc-critic.md:1` | ✅ 2026-12-12 |
| E6 | The critic catches a false proof | [SKILL.md](SKILL.md), Calibrate the critic | `FAIL`, a BLOCKER R3 on E2 | ✅ 2026-12-15, run on the shared `critic.md` while E2 said `9 passed` |
| E7 | The Claude copy matches the shared skill | `pnpm exec vitest run tools/doc-page.test.ts -t "copy"` | `1 passed`, 14 skipped | ✅ 2026-12-15 |
| E8 | Codex and Gemini CLI list the skill | `codex exec` or `gemini -p`: "is doc-page in your skills?" | `doc-page` with path `.agents/skills/doc-page/SKILL.md` | ⏳ the Codex CLI here rejects its model; no Gemini CLI |

## Not doing

- Long references and API listings: they stay in `docs/content` and are linked from the page.
- `five-platform-parity-plan.md`: a living state file the parity loop skill reads by section number.

## Risks

| Risk | Signal | Response |
|---|---|---|
| The critic passes everything | the E6 calibration returns PASS | tighten the rubric in `critic.md`, rerun E6 |
| The critic writes a file | a file changes during a review | every critic can write through Bash or its shell; check `git status --short` after each round |
| The page cap hides real detail | a doc needs a second page | split it into two linked one-pagers |
