# machine.py <log> <least MiB>: one line with the time, the three loads and the free space of this machine; starts no program.
# Exit 3: less is free. machine.py start <least MiB>: waits until the load is at or below 8, at most 10 minutes; exit 2: too high, or less is free.
import os, sys, time
free = lambda: (lambda s: s.f_bavail * s.f_frsize >> 20)(os.statvfs('/System/Volumes/Data')); least = int(sys.argv[2])
if sys.argv[1] == 'start':
    for _ in range(60):
        if os.getloadavg()[0] <= 8: break
        time.sleep(10)
    load, mib = os.getloadavg()[0], free(); ready = load <= 8 and mib >= least
    print(f'load {load:.2f}, {mib} MiB free' + ('' if ready else f': NOT STARTED, wanted are at most 8 and at least {least} MiB')); sys.exit(0 if ready else 2)
mib = free()
with open(sys.argv[1], 'a') as log: print(time.strftime('%T'), *(f'{x:.2f}' for x in os.getloadavg()), mib, file=log)
if mib < least: print(mib); sys.exit(3)
