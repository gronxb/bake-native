"""shown.py [trial] : a filter for the output of a trial. It lets no measured value and no verdict through.

A trial is output from the kit's own trial line on, or everything with the argument `trial`. Of a trial only the kinds of line in
SHOWN pass, and a decimal number in them becomes `#`. Every other line is counted, never printed: a new kind of line is hidden.
"""
import re
import sys

START = re.compile(r"^(a trial with few rounds|one trial round)")
SHOWN = [re.compile(p) for p in (
    r"^(a trial with few rounds|one trial round|machine: |chromium |BUILT: |usage: )",
    r"^part \d+: pairs \d+ to \d+ of \d+ in ",
    r"^(NOT STARTED|INCOMPLETE ROW|ALL ROWS COMPLETE|STOPPED|QUIET|quiet|OWN PROCESSES|not on the list)",
    r"^#\d+ NOT STARTED",
    r"^(react|octane) (scroll|tab|reorder|scrollend): (CANNOT ANSWER|LOAD OF OURS|SOMETHING RAN|NOT KNOWN|VOID)",
    r"^(CANNOT ANSWER|LOAD OF OURS|SOMETHING RAN|NOT KNOWN|VOID)",
    r'^  (pair \d+: )?\{"(process|lane)":',
    r"^  (nothing of ours was seen|new processes of known programs)",
    r"^(\w*Error\b|Uncaught|\s+at )",
)]


def shown(lines, trial=False):
    hidden = 0
    for line in lines:
        line = line.rstrip("\n")
        trial = trial or bool(START.search(line))
        if not trial:
            yield line
        elif any(p.search(line) for p in SHOWN):
            yield line if line.startswith(("chromium ", "machine: ", "BUILT: ")) else re.sub(r"\d+\.\d+", "#", line)
        elif line.strip():
            hidden += 1
    if hidden:
        yield f"({hidden} lines with values or verdicts, not shown)"


if __name__ == "__main__":
    for line in shown(sys.stdin, sys.argv[1:] == ["trial"]):
        print(line, flush=True)
