"""The verdict of a timed row twice, for a kit in Python: with all pairs and without the marked ones. The same rule as judgedTwice in beside.mjs.

It needs no other file and no package. twice-cases.json holds the cases that both have to answer in the same way.

    from twice import judged_twice
    found = judged_twice({"pairs": [25, 26], "load": False, "unknown": False}, 160, judged)

- marks: from marks_of, or your own: the numbers of the marked pairs, from 1, in the order they ran. `beside.mjs marks <state.json> <pairs>` prints them so.
  load: a build, a test, an install or a device of ours ran beside a pair. unknown: a look failed.
- total: the number of pairs of the row.
- judged(keep): the kit's own verdict for the pairs with keep(number) true, as a dict with "answer".

Back comes {"closed": reason}: print that line and no number. Or {"all": ..., "without": ..., "said": ...}: the verdict holds, and "all" is
reported. When a control gives a limit, take the narrower one of "all" and "without".
"""
MOST_MARKED = 0.15  # of the pairs


def is_alarm(one):
    """Something that marks. A known program does not, and neither does a start whose parent is proved to be a standing service (standing.mjs)."""
    return bool(one.get("load")) or not (one.get("listed") or one.get("service"))


def marks_of(looks):
    """The marks of one lease, the same as marksOf in beside.mjs. looks: what was found new after pair 1, 2, ..., each a list of
    {"process": name, "listed": bool, "load": bool}, {"lane": name} or {"unknown": True}. A process marks the pair in which it was first seen and the next
    one, also when it stays. A lane marks its pair only. One that is "listed", so known, marks nothing, unless it is load.
    The same for the start of a standing "service"."""
    pairs = set()
    for number, found in enumerate(looks, 1):
        alarms = [one for one in found if is_alarm(one)]
        if alarms:
            pairs.add(number)
        if any(one.get("process") for one in alarms) and number < len(looks):
            pairs.add(number + 1)
    seen = [one for found in looks for one in found]
    return {
        "pairs": sorted(pairs),
        "load": any(one.get("load", False) for one in seen),
        "unknown": any(one.get("unknown", False) for one in seen),
    }


def closed_by(marks, total):
    """Why nobody may see a number, before any verdict is known. None: it may be judged."""
    if marks.get("load"):
        return "VOID: a build, a test, an install or a device ran beside it"
    if marks.get("unknown"):
        return "CANNOT ANSWER: a look failed. To the audit"
    count = len(set(marks["pairs"]))
    if count > total * MOST_MARKED:
        return f"CANNOT ANSWER: {count} of {total} pairs are marked, more than {MOST_MARKED * 100:g} %. To the audit"
    return None


def judged_twice(marks, total, judged):
    marked = set(marks["pairs"])
    if not marked <= set(range(1, total + 1)):
        raise ValueError(f"a mark is no pair of 1 to {total}")
    closed = closed_by(marks, total)
    if closed:
        return {"closed": closed}
    both = judged(lambda pair: True)
    without = judged(lambda pair: pair not in marked) if marked else both
    if both["answer"] != without["answer"]:
        return {"closed": "CANNOT ANSWER: with all pairs and without the marked ones the verdict is not the same. To the audit"}
    said = f"the same verdict without the {len(marked)} marked of {total} pairs" if marked else "no pair is marked"
    return {"all": both, "without": without, "said": said}
