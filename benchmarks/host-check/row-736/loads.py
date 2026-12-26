"""Load jumps that the row's own readings show. Nothing else is read: no settings, no log and no process of another job."""
import time
def jumps(runs, by=1.0): # runs: (name, start time, load at the start). One line for each rise by at least `by` since the run before
    out = [f"load rose {a[2]:.1f} -> {b[2]:.1f} at {time.strftime('%H:%M:%S', time.localtime(b[1]))}, {b[0]}; no pair is dropped for it" for a, b in zip(runs, runs[1:]) if b[2] - a[2] >= by]
    return out or ["load: no rise by 1 or more between two runs"]
