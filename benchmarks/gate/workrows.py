"""workrows.py <runs.jsonl> : median instructions and cycles per commit of both sides, from the WORK lines, and how far the runs of one side differ.
Rule for nested flex, fixed on 25 December 2026 before any number: +4 % or more instructions = yes, below +2 % = no, between = open.
Runs of one side that differ by more than 1 % in instructions = cannot answer."""
import json, re, sys, statistics as st

def summary(lines):
    v, out, answer = {}, [], "no WORK lines"
    for x in map(json.loads, lines):
        for row, a, b in re.findall(r"WORK (\w+) instructions/commit (\d+) cycles/commit (\d+)", x["output"]):
            for name, n in (("instructions", a), ("cycles", b)):
                v.setdefault((row, name), {"base": [], "other": []})[x["side"]].append(int(n))
    for (row, name), s in v.items():
        a, b = st.median(s["base"]), st.median(s["other"])
        spread = [100 * (max(l) - min(l)) / st.median(l) for l in s.values()]
        change = 100 * (b / a - 1)
        out.append(f"{row} {name}: {a:.0f} -> {b:.0f} per commit, {change:+.2f} %, runs of one side differ by {spread[0]:.2f} / {spread[1]:.2f} %, {len(s['base'])}/{len(s['other'])} runs")
        if (row, name) == ("flex", "instructions"):
            answer = "cannot answer" if max(spread) > 1 else "yes" if change >= 4 else "no" if change < 2 else "open: between 2 and 4 %"
    return out + [f"nested flex, the same +5 % in instructions: {answer}"]

if __name__ == "__main__":
    print("\n".join(summary(open(sys.argv[1]))))
