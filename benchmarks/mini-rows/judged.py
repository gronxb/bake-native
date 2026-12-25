"""judged.py <gate.py> <kind> <control|compare> <results-dir> <log of the run> : the result of one part, the only thing anybody sees of it.

Each row's verdict is made twice, with all pairs and without the marked ones (twice.py, b015's shared rule), before a number is printed.
Rows whose name fits $JUDGED decide the exit status: 0 = each has a verdict, 2 = at least one is closed. 1 = the part did not end."""
import importlib.util, json, os, re, sys
from twice import judged_twice
MOST_UNEVEN, FEWEST = 1.5, 10  # times as many starts of the standing services in one side as in the other, from so many in all


def load(path):
    sys.path.insert(0, os.path.dirname(os.path.abspath(path)))
    spec = importlib.util.spec_from_file_location("gate", path); gate = importlib.util.module_from_spec(spec); spec.loader.exec_module(gate)
    return gate


def pairs_of(path):
    """{number from 1: (base rows, other rows)} of the pairs in which both sides have the same rows."""
    sides, rows = {}, None
    for l in open(path):
        r = json.loads(l); rows = rows or set(r["rows"]) or None
        sides.setdefault(r["pair"] + 1, {})[r["side"]] = r["rows"] if r["rows"] and set(r["rows"]) == rows else None
    return {i: (s["base"], s["other"]) for i, s in sides.items() if s.get("base") and s.get("other")}


def starts_line(starts, path):
    """How many starts of the standing services fell in each side: a look after a pair sees what still runs, so it belongs to the side that ran last.
    The same rule as startsLine in standing.mjs."""
    last = {r["pair"] + 1: r["side"] for r in map(json.loads, open(path))}
    n = {side: sum(k for i, k in enumerate(starts, 1) if last.get(i) == side) for side in ("base", "other")}
    said = f"starts of standing services, no marks: base {n['base']}, other {n['other']}"
    return said + (". UNEVEN, to Audit with the verdict" if sum(n.values()) >= FEWEST and max(n.values()) > MOST_UNEVEN * min(n.values()) else "")


def answer(gate, row, n, control, mode):
    """The kit's own verdict: the text after the numbers of its line. A control's is good or not."""
    if "change" not in n: return gate.line(row, n, control, mode).rsplit(": ", 1)[1]
    if mode == "control": return "good" if gate.steady(n) else "NOT GOOD"
    return gate.verdict_ns(row, n, control) if row in getattr(gate, "MOST", {}) else gate.verdict(n, control)


def main(gate_path, kind, mode, results, log):
    gate, name = load(gate_path), f"{results}/{kind}-"; text = open(log).read()
    if not os.path.exists(f"{name}{mode}.json"):
        print("the part did not end, no number:\n" + "\n".join(l[:400] for l in text.splitlines()[-6:])); return 1
    print("\n".join(l for l in text.split(f"== {kind} {mode}")[0].splitlines()))  # what quiet.sh and the settings check said before the pairs
    kept, done = pairs_of(f"{name}{mode}.jsonl"), json.load(open(f"{name}{mode}.json")); total = done["pairs"]
    if gate.rows_of(list(kept.values())) != done["rows"] or len(kept) + len(done["dropped"]) != total: print("CANNOT ANSWER: the raw file gives other rows than the kit"); return 2
    try: marks = json.load(open(f"{results.rstrip('/')}-{mode}-marks.json"))
    except (OSError, ValueError): marks = {"pairs": [], "load": False, "unknown": True, "why": ["the file of the marks cannot be read"]}
    print(f"{kind} {mode}: {len(kept)} of {total} pairs, dropped {done['dropped'] or 'none'}; marked: {'; '.join(marks['why']) or 'none'}")
    print(starts_line(marks.get("starts", []), f"{name}{mode}.jsonl"))
    control = json.load(open(f"{name}control.json"))["rows"] if mode == "compare" else {}
    shut, made = False, {}
    def rows(keep):
        k = tuple(i for i in kept if keep(i))
        if k not in made: made[k] = gate.rows_of([kept[i] for i in k])
        return made[k]
    for row in done["rows"]:
        found = judged_twice(marks, total, lambda keep: {"answer": answer(gate, row, rows(keep)[row], control.get(row), mode)})
        if "closed" in found:
            print(f"{row}: {found['closed']}"); shut |= bool(re.search(os.environ.get("JUDGED", "."), row)); continue
        said = gate.line(row, done["rows"][row], control.get(row), mode); print(said if mode == "compare" else f"{said.split(': CANNOT')[0]}: {found['all']['answer']}", f"({found['said']})")
    if mode == "control" and not shut: print(open(f"{name}control.txt").read().splitlines()[-1])
    return 2 if shut else 0


if __name__ == "__main__": sys.exit(main(*sys.argv[1:]))
