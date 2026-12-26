# first-look.py <beside.json> <pid of the part>: Audit's wish. Started before the first look. Its own line has to be on the list. An early check, as good as its 2 s allow: it waits until it sees the state change, and reads all that was found until then, mostly up to the middle or the end of the first pair.
# An agent of the list only marks its pair. A process that is no lane and on no list: it stops the part and writes down why. It starts no program, prints no path, and opens nothing but the state of beside.mjs, so it reads no time of the row.
import json, os, signal, sys, time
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
    strangers = [f"{x['process']} at {x['at']}" for x in json.load(open(state))['found'] if 'process' in x and not x.get('listed') and not x.get('agent')]
    line = 'first look: ' + ('no program that is not on the list' if not strangers else 'the part is stopped, NOT ON THE LIST: ' + ', '.join(strangers))
    open(state.replace('.json', '-first.txt'), 'w').write(line + '\n')
    if strangers: os.kill(pid, signal.SIGTERM)
    break
