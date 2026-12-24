# Three measurements on the Mac mini (measuring branch only, never merged)

Rules and limits: [RULES.txt](RULES.txt). Build in a normal slot, measure in `slot bench`. `<out>` is a new folder outside the checkout.

| | Build first, in a normal slot | Measure, in `slot bench` |
| --- | --- | --- |
| #1019's missing rows | `zsh bench-mini/build-list-order.sh <out1>` | `zsh bench-mini/run-list-order.sh <out1>` |
| #1028's one measurement | `zsh bench-mini/build-reading-order.sh <out2>` | `zsh bench-mini/run-reading-order.sh <out2>` |
| #1060's first mount, at the repaired core | `zsh bench-mini/build-device-lengths.sh <out3>` (builds both rows) | `zsh bench-mini/run-first-mount.sh <out3>/mount` |
| #1060's style change, at the repaired core | the same build | `zsh bench-mini/run-device-lengths.sh <out3>/change` |

Each measurement first asks whether the machine is quiet. "Not quiet" ends it with exit code 3 and nothing is measured.
A measurement that ran counts: the script refuses to run again in the same folder.
