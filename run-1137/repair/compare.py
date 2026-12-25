# compare.py <before> <after>: two outputs of table. Every name in both, the name the app sees equal, and every other difference printed. Exit 0: no difference.
import sys
def read(f):
    lines = open(f, encoding='utf8').read().splitlines(); rows = [l.split('\t') for l in lines[:-1]]
    if len(rows) < 600 or any(len(r) != 3 for r in rows) or not lines[-1].startswith('listed '): sys.exit(f'{f}: not a whole table')
    return {r[0]: r[1:] for r in rows}, lines[-1]
(a, x), (b, y) = read(sys.argv[1]), read(sys.argv[2])
if a.keys() != b.keys(): sys.exit('not the same names')
bad = [n for n in a if a[n] != b[n]]
for n in bad: print('DIFFERENT', n, '| before', *a[n], '| after', *b[n])
print('before:', x); print('after: ', y); print(f'{len(a)} names, {len(bad)} different'); sys.exit(bool(bad))
