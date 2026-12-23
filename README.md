# Notes and scripts for #505, #667, #700 and #701

Not for merging. `CHECKOUT`, `NOTES`, `HERMESC` and `CSS_LINT` stand for paths on the machine that runs a script.

| Path | What |
|---|---|
| `npm-list.md` | what would have to be published for #505: contents, licences, sizes |
| `plan-505.md` | design (variant C) and order of proof |
| `mac505/` | 32-bit Hermes and the two C++ tests on a Mac: `run.sh --check <checkout>`, then `run.sh <checkout>`. The compiled FormatJS libraries are not here; they come with the package `i505.tgz` |
| `667/plan.md`, `667/chromium-667.mjs` | plan for the number options; Chromium's values |
| `clock/` | seven small apps for the plan of #701 (`Date.now()`, `new Date()`, `Math.random()`), `builds.sh`; `self.mjs` tries the wrapper shapes of #700 |
| `issues/` | `run.mjs` builds the apps of #700 and #701; `octane-now.md` is an issue text that is not filed yet |
| `survey/` | scripts of the library survey for `formatRange` and hidden `Intl` uses |
| `pr-497-next.md` | the text #497 gets with its next push |
