# counts.py --trace <file.trace> <n> | --dump <file> <pid> | <folder>: calls and Java objects of each later formatter with its first number, ko-KR, base against head. Rules: RULES-COST.md.
# Reads ART's method trace with --streaming (Android 9: runtime/trace.cc) and the text a process writes at SIGQUIT (Heap::DumpGcPerformanceInfo). No times.
import re, struct, sys
CLASS = 'com.bakenative.BakeNativeIntl'; UNIT = {'B': 1, 'KB': 1 << 10, 'MB': 1 << 20, 'GB': 1 << 30}
def trace(file):
    """(requests by method, calls from other code into ICU, all ICU calls, constructors) of the process, for calls inside a request of the engine."""
    b = open(file, 'rb').read(); magic, version, start = struct.unpack_from('<IHH', b)
    if magic != 0x574f4c53: raise ValueError('not a method trace')
    size = struct.unpack_from('<H', b, 16)[0] if version & 15 == 3 else 10
    names = {}; stack = {}; requests = {}; entered = icu = made = 0; at = start; ended = False
    while at + 3 <= len(b):
        tid = struct.unpack_from('<H', b, at)[0]
        if tid == 0:
            op = b[at + 2]
            if op == 1: n = struct.unpack_from('<H', b, at + 3)[0]; f = b[at + 5:at + 5 + n].decode().rstrip('\n').split('\t'); names[int(f[0], 16)] = tuple(f[1:3]); at += 5 + n
            elif op == 2: at += 7 + struct.unpack_from('<H', b, at + 5)[0]
            elif op == 3: ended = b'data-file-overflow=false' in b[at:]; break
            else: raise ValueError(f'unknown record {op} at {at}')
            continue
        v = struct.unpack_from('<I', b, at + 2)[0]; at += size; name = names[v & ~3]; open_ = stack.setdefault(tid, [])
        if v & 3 == 0:
            if not open_ and name[0] != CLASS: continue # not inside a request
            if not open_: requests[name[1]] = requests.get(name[1], 0) + 1
            if name[0].startswith('android.icu.'): icu += 1; entered += not open_[-1][0].startswith('android.icu.')
            made += name[1] == '<init>'; open_.append(name)
        elif open_ and open_.pop() != name: raise ValueError(f'{name} ended, but another call was open')
    if any(stack.values()): raise ValueError('a request did not return')
    if not ended: raise ValueError('the trace has no end, or it overflowed')
    return requests, entered, icu, made
def dump(file, pid):
    """(objects, bytes) that the process has made since its start."""
    t = open(file, encoding='utf8', errors='replace').read()
    if f'----- end {pid} -----' not in t: raise ValueError('the dump has no end')
    objects = re.findall(r'^Total number of allocations (\d+)$', t, re.M); size = re.findall(r'^Total bytes allocated (\d+)(B|KB|MB|GB)$', t, re.M)
    if len(objects) != 1 or len(size) != 1: raise ValueError('no total of the allocations')
    return int(objects[0]), int(size[0][0]) * UNIT[size[0][1]]
def main():
    if sys.argv[1] == '--trace':
        requests, *_ = trace(sys.argv[2]); n = requests.get('numberFormat', 0); print(f'{sys.argv[2]}: {n} numbers'); return n != int(sys.argv[3])
    if sys.argv[1] == '--dump': dump(sys.argv[2], sys.argv[3]); return 0
    d = sys.argv[1]; rows = {k: {'base': [], 'head': []} for k in ('requests of the engine to the host (JNI)', 'our calls into ICU', 'all calls in ICU', 'Java objects')}; extra = {'base': [], 'head': []}; sorts = {}
    for side in ('base', 'head'):
        for k in '12':
            n = int(open(f'{d}/{side}-{k}-n.txt').read()); requests, entered, icu, made = trace(f'{d}/{side}-{k}.trace'); m = requests['numberFormat']; sorts[side, k] = requests
            pid = open(f'{d}/{side}-{k}-pid.txt').read().strip(); (a, x), (b, y) = (dump(f'{d}/{side}-{k}-{w}.txt', pid) for w in ('before', 'after'))
            for row, v in zip(rows.values(), (sum(requests.values()) / m, entered / m, icu / m, (b - a) / n)): row[side].append(v)
            extra[side].append((made / m, (y - x) / n))
    print('== each later formatter with its first number, ko-KR, API 28, from JavaScript: 97667d187 (two processes) -> the merge with #1137 (two processes)'); higher = []; unclear = []
    for name, r in rows.items():
        a, b = r['base'], r['head']; apart = max(max(a) - min(a), max(b) - min(b)) > 0.1; more = max(b) - max(a) > 0.1 # one more in every tenth formatter
        if apart: unclear.append(name)
        elif more: higher.append(f'{name} {max(a):.2f} -> {max(b):.2f}')
        print(f'   {name:42} {a[0]:9.2f} {a[1]:9.2f} -> {b[0]:9.2f} {b[1]:9.2f}  {"NOT CLEAR, two processes of one side differ" if apart else "HIGHER" if more else "equal or lower"}')
    for i, name in enumerate(('constructors, for information', 'bytes, rounded by Android, for information')): print(f'   {name:42} ' + ' -> '.join(' '.join(f'{x[i]:9.2f}' for x in extra[s]) for s in ('base', 'head')))
    print('   requests by name: ' + '; '.join(f'{s} {k}: ' + ', '.join(f'{m} {c}' for m, c in sorted(r.items())) for (s, k), r in sorted(sorts.items())))
    print('each later formatter, ko-KR: ' + ('HIGHER, goes to Audit with its cause and cost: ' + '; '.join(higher) if higher else 'NOT CLEAR, goes to Audit: ' + '; '.join(unclear) if unclear else 'all counts equal or lower')); return 0
try: sys.exit(main())
except (ValueError, OSError, KeyError, struct.error, IndexError, ZeroDivisionError) as e: print(f'{" ".join(sys.argv[1:])}: {type(e).__name__} {e}'); sys.exit(1)
