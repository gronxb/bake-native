# #845: what was tried so far, not for main

The issue: while the iOS keyboard opens, the page is sometimes laid out for two frames as if the keyboard were almost closed.
The cause is not known. Nothing here is a fix that was proven.

- `Logged.swift`: `BakeRootKeyboardAvoidance.swift` of `main` at `dbb46bef6` with `KBLOG` lines: duration, target and height per frame.
- `m92-applog.sh`, `helpers.sh`: 8 runs of `smooth-scroll.e2e.ts` with that app (16 results, no retries). **Never run.** The next step.
- `KeyboardMotionProbe.swift`: prints the animation UIKit makes. Result: a spring of 0.5 s, whatever duration (0.25, 0.383, 0.4 or 0.5 s) was asked for.
- `KeyboardMotionTests.swift`: a first native test. It assumes that the asked duration is the real one, which the probe shows to be wrong. Its red results do not prove the jump.
- `Fixed.swift`: a first idea, an earlier `beginTime` in place of `timeOffset`. Not proven, do not take it over as it is.

Numbers so far: red in 4 of 20 on `main` (`92030e160`) and in 2 of 20 with #731's app (`21fc49707`).
Red results of a repeat need a plan first: the red test, then product code, Apple only, and the E2E test unchanged.
#890 changes the same file: the document pointer is reached through `doc.use { … }` there.
