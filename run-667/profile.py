# profile.py <apk> [<mapping.txt>]: what assets/dexopt/baseline.prof (version 010, Android 9 to 11) names, beside the methods with code in the APK.
import re, struct, sys, zipfile, zlib
z = zipfile.ZipFile(sys.argv[1]); raw = z.read('assets/dexopt/baseline.prof'); assert raw[:8] == b'pro\0' + b'010\0', raw[:8]
count, size, packed = struct.unpack_from('<BII', raw, 8); data = zlib.decompress(raw[17:17 + packed]); assert len(data) == size
names, lines = {}, {}
if len(sys.argv) > 2:
    owner = None
    for l in open(sys.argv[2], encoding='utf8'):
        if l[0] not in ' #':
            a, b = l.rstrip(':\n').split(' -> '); owner = b; names[b] = a
def dex(b):
    u = lambda o, n=1: struct.unpack_from(f'<{n}I', b, o)
    sn, so, tn, to, pn, po, fn, fo, mn, mo, cn, co = u(0x38, 12)
    def leb(o):
        r = s = 0
        while True:
            c = b[o]; o += 1; r |= (c & 127) << s; s += 7
            if c < 128: return r, o
    def string(i): o = leb(u(so + 4 * i)[0])[1]; return b[o:b.index(0, o)].decode('utf8', 'replace')
    types = [string(u(to + 4 * i)[0]) for i in range(tn)]
    methods = [struct.unpack_from('<HHI', b, mo + 8 * i) for i in range(mn)]; code = set()
    for i in range(cn):
        o = u(co + 32 * i + 24)[0]
        if not o: continue
        n = []
        for _ in range(4): v, o = leb(o); n.append(v)
        for _ in range(n[0] + n[1]): _, o = leb(o); _, o = leb(o)
        for k in (n[2], n[3]):
            at = 0
            for _ in range(k):
                d, o = leb(o); at += d; _, o = leb(o); c, o = leb(o)
                if c: code.add(at)
    return types, methods, code, string, struct.unpack_from('<I', b, 8)[0]
o, heads = 0, []
for _ in range(count):
    k, c, h, crc, m = struct.unpack_from('<HHIII', data, o); o += 16; heads.append((data[o:o + k].decode(), c, h, crc, m)); o += k
total = {}
for key, classes, hotsize, crc, mn in heads:
    end = o + hotsize; hot = set(); at = 0
    while o < end:
        d, ic = struct.unpack_from('<HH', data, o); o += 4; at += d; hot.add(at)
        for _ in range(ic):
            _, k = struct.unpack_from('<HB', data, o); o += 3
            if k not in (6, 7):
                for _ in range(k): g = data[o + 1]; o += 2 + 2 * g
    o += 2 * classes; o += (mn * 2 + 7) // 8
    types, methods, code, string, _ = dex(z.read(key.split(':')[-1])); assert len(methods) == mn, (len(methods), mn)
    for i in code:
        t = types[methods[i][0]][1:-1].replace('/', '.'); real = names.get(t, t)
        g = 'com.bakenative (library)' if real.startswith('com.bakenative.') and not real.startswith('com.bakenative.examples') else 'kotlin' if real.startswith('kotlin.') else 'other'
        for kind in [g] + (['numbers: ' + real] if re.search(r'bakenative\.(BakeNativeIntl|Number|OlderNumber|newer\.Numbers)', real) else []):
            a = total.setdefault(kind, [0, 0, []]); a[1] += 1; a[0] += i in hot
            if i not in hot: a[2].append(f'{t}.{string(methods[i][2])}')
print(sys.argv[1], '|', len(raw), 'bytes, dex files', [h[0] for h in heads])
for k, (a, b, miss) in sorted(total.items()): print(f'   {k:62} {a:5} of {b:5} in the profile', *(miss[:4] if a < b and k.startswith(('num', 'com')) else []))
