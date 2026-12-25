# Two measurements on the Mac mini (measuring branch only, never merged)

Rules and limits: [RULES.txt](RULES.txt). Build in a normal slot, measure in `slot bench`. `<out>` is a new folder outside the checkout.

| | Build first, in a normal slot | Measure, in `slot bench` |
| --- | --- | --- |
| #1019's last rows, reorder and scrollend | `zsh bench-mini/build-list-order.sh <out1>` | `zsh bench-mini/run-list-order.sh <out1> <lanes>` |
| #1028's one measurement | `zsh bench-mini/build-reading-order.sh <out2>` | `zsh bench-mini/run-reading-order.sh <out2> <lanes>` |

Each measurement first asks whether the machine is quiet. "Not quiet" ends it with exit code 3 and nothing is measured.
The scripts set `~/.merge-keeper/quiet` themselves, after the wait and before their checks, and remove it at the end. Do not set it before.
#1028 runs in two parts of 300 pairs with the same rules, about 6 minutes each (an estimate). Audit fixed this split before any number. No group of four starts later than 20 minutes after the start of its part, and a run over 60 seconds is killed and its group lost; in both cases the part ends with exit code 5 and the next call goes on to the same end. Exit code 5 means "call it again". Between two parts leave `slot bench` and wait until
`~/.merge-keeper/looked` is newer than the end of the part, 10 minutes at most, so that the merge queue can look.
Exit code 7 means that a build, a test, an install or a device ran beside a pair: send the lines to Audit, open no number and call nothing. When Audit
says that no lane of ours ran it: `node bench-mini/reading-order.mjs <out2> --decided`. It runs no program, marks the pairs, and exit code 5 means the parts go on.
Nobody computes a range before the last part has printed the answer.
Both `run` scripts need two lists that stay on the machine and go into no branch and no message: `<lanes>` ("<short name> <absolute path>", each lane
names its own, see `beside.mjs`) and `bench-mini/host-processes.txt` (see `host-processes.mjs`). For #1019 the second one must let the Chromium of the measurement through. A third one, `bench-mini/standing-services.txt`, names the two standing services whose `simctl` and `devicectl` are no mark (see `standing.mjs`).
Before the quiet check `cleaned.py` may wait up to 35 minutes for the owner's cleaning job, inside `slot bench`. It takes
the path of the log from a local file on the machine (`PATH_FILE` in `cleaned.py`). Without that file it says "not known" and does not wait.
Run `/usr/bin/python3 bench-mini/own_test.py` and `cleaned_test.py` once on the machine before the first measurement. A measurement script starts nothing
when `own.py` finds a process of ours that is not on its list (exit code 6). It is made for the Mac mini only.
A measurement that ran counts: the script refuses to run again in the same folder.
