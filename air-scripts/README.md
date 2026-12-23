# Scripts for the runs of 24 December (#794, #806, #817)

None of these scripts has run yet. They are from another machine, with its paths and ids taken out; only their syntax is checked. Report a script fault as such, not as a red test.

Set `OUT` (a folder for logs and pictures) and, for iOS, `UDID` (a booted simulator). Copy the scripts out of this branch, then run them in the root of the checkout of the commit in the table. Hermes files must be in place, as for every native build. Nothing is retried.

| Script | Commit to check out | Command | Expected |
| --- | --- | --- | --- |
| `safari-ios-794.py` | `d3d17ba4783f376e548ab1b9ed6069f6d2d34f6d`, with `safari-pages.mts` of `ae5f4c13a` serving on 4800 to 4805 | `python3 safari-ios-794.py` | 22 pairs planned, 22 same, 0 different, 0 not reached |
| `run-806.sh` | `efbbc3f492c04978d216aa55455d9ac169ea551d` | `sh run-806.sh zero` | 1 passed, 0 bytes over 1000 commits on both lines |
| `run-806.sh` | the same | `sh run-806.sh ios`, then `sh run-806.sh macos` | 2 of 2 on each |
| `run-817.sh` | `8d92d92df0a7424336dc360b7262eea6e343ab74` | `sh run-817.sh ios`, then `sh run-817.sh macos` | 2 of 2 on each |

`safari-ios-794.py` needs Pillow and `agent-device`. The 22 pairs: 6 normal, 8 focus, 2 scrolled to the end, 6 pressed. Its crop fits an iPhone 17 Pro; on another size change `S`, 62 and 110. It prints `DIFFERENT`, `not reached` or `not still` for each picture; look at the pictures too.
