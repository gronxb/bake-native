# lists.py <folder A> <folder B>: compares the names of all files, then the bytes.
import collections, hashlib, os, re, sys
END = r'(?=\.(?:js|mjs|css|woff2?|ttf|wasm|svg|png|json|map)$)'
def names(root):
    return sorted(os.path.relpath(os.path.join(d, f), root) for d, _, fs in os.walk(root) for f in fs)
def plain(n):  # the bundler puts a hash of 8 letters only into files of a folder `assets`
    return re.sub(r'-[A-Za-z0-9_-]{8}' + END, '-#', n) if '/assets/' in n else n
a, b = sys.argv[1:]
A, B = names(a), names(b)
pa, pb = collections.Counter(map(plain, A)), collections.Counter(map(plain, B))
print(f'files {len(A)} and {len(B)}; names with a hash {sum(plain(n) != n for n in A)} and {sum(plain(n) != n for n in B)}; pages {sum(n.endswith(".html") for n in A)} and {sum(n.endswith(".html") for n in B)}')
print(f'raw names only in one: {len(set(A) ^ set(B))}; the same plain name more than once: {sum(c - 1 for c in pa.values())}')
for n in sorted(set(A) ^ set(B))[:12]: print('   raw', n)
gone, new = pa - pb, pb - pa
print('LISTS', 'SAME' if not gone and not new else 'DIFFERENT', f'missing {sum(gone.values())} {list(gone)[:5]} added {sum(new.values())} {list(new)[:5]}')
for side, root, ns in (('A', a, A), ('B', b, B)):
    with open(os.path.join(os.environ['OUT'], os.path.basename(root) + '.sha256'), 'w') as f:
        for n in ns: f.write(hashlib.sha256(open(os.path.join(root, n), 'rb').read()).hexdigest() + '  ' + n + '\n')
hashes = {m.group(1).encode() for n in A + B if '/assets/' in n for m in [re.search(r'-([A-Za-z0-9_-]{8})' + END, n)] if m}
def body(root, ns):  # the hashes are also written in the files
    o = collections.defaultdict(list)
    for n in ns:
        t = open(os.path.join(root, n), 'rb').read()
        if n.endswith(('.html', '.js', '.css', '.json', '.txt', '.map')):
            for x in hashes: t = t.replace(x, b'#')
        o[plain(n)].append(hashlib.sha256(t).hexdigest())
    return {k: sorted(v) for k, v in o.items()}
ba, bb = body(a, A), body(b, B)
diff = sorted(k for k in ba if k in bb and ba[k] != bb[k])
print(f'contents differ in {len(diff)} names; not a page or its data: {[k for k in diff if not k.endswith((".html", ".txt"))][:12]}')
with open(os.path.join(os.environ['OUT'], f'differ-{os.path.basename(a)}-{os.path.basename(b)}.txt'), 'w') as f: f.write('\n'.join(diff) + '\n')
