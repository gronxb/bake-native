# first-look.py <beside.json> <pid of the part>: Audit's wish. Started before the first look. Its own line has to be on the list. An early check, as good as its 2 s allow: it waits until it sees the state change, and reads all that was found until then, mostly up to the middle or the end of the first pair.
# CPU and agent alarms only mark pairs. Builds and foreign devices void the part. It starts no program, prints no path, and opens nothing but the state of beside.mjs, so it reads no time of the row.
import json, os, signal, sys, time
def inspect():
    state, pid = sys.argv[1], int(sys.argv[2]); first = None
    def alive():
        try: os.kill(pid, 0); return True
        except ProcessLookupError: return False
    while alive():
        try: now = os.stat(state).st_mtime_ns
        except FileNotFoundError: time.sleep(2); continue
        if first is None: first = now
        if now == first: time.sleep(2); continue
        time.sleep(.2) # the file is written whole by then
        found = json.load(open(state))['found']
        loads = sum(x.get('count', 1) for x in found if x.get('load'))
        line = 'first look: ' + ('LOAD DETECTED' if loads else 'no load') + f', count={loads}'
        open(state.replace('.json', '-first.txt'), 'w').write(line + '\n')
        if loads: os.kill(pid, signal.SIGTERM)
        break

try:
    inspect()
except Exception:
    sys.exit('first look unavailable')
