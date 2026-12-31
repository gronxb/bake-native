---
name: empirical-research
description: >-
  Procedure for judging a new request, idea or bug fix against BakeNative's
  design principles and project goals with evidence from the repository's own
  probes, tests and benchmarks. Use before building a non-trivial change, when
  choosing between approaches, or when a result needs a decision.
---

# Empirical research

Decide with evidence, not with the request's wording. Keep the write-up short: one line per step is enough.

1. **Restate.** Write the ask in one sentence: who needs what, and what observable result would show it is done. Separate what was asked from what was assumed.

2. **Check principles.** Read `.agents/skills/design-principles/SKILL.md`. List each principle the ask touches and whether the ask fits it. A conflict is a finding, not a reason to bend the principle; if the ask needs an exception, say so and leave it to the maintainers.

3. **Pick the goals.** Read `.agents/skills/project-goals/SKILL.md`. Name the goals the change can move, the command that measures each, and the recorded baseline. If no baseline is recorded, measure one on the unchanged code first.

4. **Hypothesize.** Write what you expect to happen and what result would prove you wrong.

5. **Probe.** Call the real code with a small script or a focused test and show what it prints (AGENTS.md "Probe first"). For behavior across platforms, reproduce on the platform where it fails.

6. **Measure.** Use the repository's own commands, before and after, on the same machine and inputs:
   - correctness: `pnpm check:quick` or `pnpm check`; the relevant `pnpm e2e:<platform>`; parity5 for visual parity
   - standards: `pnpm conformance:hermes`, `pnpm conformance:css-diff`, `pnpm oracles`
   - performance: `BENCH_SKIP_VIDEO=1 pnpm bench:run --target ios|android`, `pnpm bench:resumability`, `pnpm bench:trace-diff`
   - boundaries: `node tools/check-deps.ts`, `pnpm check:support`
   Run each side several times and alternate sides when comparing. A gap smaller than the run-to-run spread is no measurable difference.

7. **Explain the number.** For every number, name what limits it and rule out that it measured something else (a cached build, a stale binary, a skipped step, video overhead). Report the value, unit, run count and range. If you cannot name the limiter, call the result inconclusive.

8. **Decide.** Choose one: accept, accept with a smaller scope, reject, or ask the maintainers. Give the principles that decided it and the goals that moved, with before and after numbers. Name any goal that got worse.

9. **Lock it in.** Turn the confirmed behavior into a test, check or oracle so it cannot regress, and prefer that over a new paragraph in the docs.

Report format:

```text
Ask: <one sentence>
Principles: <names, fit or conflict>
Hypothesis: <expected result, and what would disprove it>
Evidence: <command> — before <n> <unit>, after <n> <unit>, <runs>, limiter: <what>
Decision: <accept | smaller scope | reject | ask maintainers>, because <principle/goal>
Locked in by: <test, check or oracle path>
```

The measurement questions follow "Explain the Number" and `benchmark-checklist` from [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (MIT).
