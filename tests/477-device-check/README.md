# Focus ring probe for #477 on Android (never merge)

A control is **green** when it shows its focus ring (`:focus-visible`) and **grey** when it does not. The screens are the
catalog rows `probe-477` and `probe-477-view`, for React and Octane. One commit holds them and applies to both builds:

| Build | Product code |
|---|---|
| `head` | `0b247ea099af8a5024bfb67bf6c5cdd1b439f1d3` |
| `main` | `4458bceecc5e00120bbf2459e07d189b61fe8a65` |

The catalog of this commit is not meant for `pnpm check`: the probe rows have no E2E scenario.

## Run

Build the Brownfield app of each worktree as for any Android E2E run (`node tests/e2e/prepare.ts android`), install one, then
on the machine that hosts the emulator:

    node tests/477-device-check/run.ts --serial <serial> --build head
    node tests/477-device-check/run.ts --serial <serial> --build main     # after installing the other app

`E2E_ADB_SERVER_SOCKET` names the adb server of a leased device. `--only T1,T7`, `--renderer react` and `--out <folder>` narrow
the run or keep one image per case. **Images stay on the machine. None goes to GitHub.**

The script clears the app's data and launches it again before each case. It refuses a device that is not an emulator.
It prints the API level and the hash of the installed app. Exit code 1 means a `FAIL` or an `ERROR`.

**Animator scale.** The script reads the three scales in use, sets them to 1, checks that 1 is in use and prints it. At the end it
puts the earlier settings back and prints the scales again. It does that also after an error, Ctrl+C or a normal stop signal
(`withAnimationScales` of the E2E support). Only a hard kill cannot be caught. Then set them by hand:

    for s in window_animation_scale transition_animation_scale animator_duration_scale; do adb -s <serial> shell settings put global $s 1; done

## Cases

"Page" is what is on the screen after the first dialog has gone. Every case starts with a new launch.

| Case | Input | Steps | On `head` | On `main` |
|---|---|---|---|---|
| C1, control | touch, then key | tap Dismiss, tap the field, key `a` | field **green**, "Open modal" grey | the same |
| T1 | none | a dialog is open at launch | "Info" **green**, "Dismiss" grey | both grey |
| T2 | touch | tap Dismiss | "Open modal" grey | the same |
| T3 | touch | T2, tap Open modal | "Close" grey | the same |
| T4 | touch | T3, tap Close | "Open modal" grey, `close requests: 0` | the same |
| T5 | touch, then key | T3, key Escape | "Open modal" **green**, `close requests: 1` | "Open modal" grey, `close requests: 1` |
| T6 | touch, then Back | T3, system Back | "Open modal" grey, `close requests: 1` | the same |
| T7 | touch, then keys | tap Dismiss, tap the field, key `a`, key Enter | the second dialog opens, "Close" **green** | it opens, "Close" grey |
| T7s, `--by-hand` | touch, then soft keyboard | as T7, but tap `a` and Enter on the keyboard on the screen | as T7 | as T7 |
| V1 | none | a plain View with `aria-modal`; JavaScript focuses "Info" | "Info" **green**, "Other" grey | both grey |

- **C1 must be green on both builds.** It proves that a ring can show in this app. If it is not, "grey" proves nothing there.
- **T1, T7 and V1 tell the builds apart.** T2, T3, T4 and T6 only show that no ring appears where none belongs.
- **T5 is expected to say `NO ANSWER` on both builds:** Escape does not close a modal on Android (#633). That is no failure of the ring.
- **V1 on `main`** is grey only while nothing else makes a commit. If it is green there, V1 does not tell the builds apart. Report that.

The column `main` is from reading `4458bceec`, and from the run on an older `main`. No build of these two commits has run yet.
