# same.py <a.apk> <b.apk> <file...>: both APKs hold the same files, in content and in the way they are stored, but for the files named and the signature. The first one named must differ.
import sys, zipfile
def read(f): return {i.filename: (i.CRC, i.file_size, i.compress_type) for i in zipfile.ZipFile(f).infolist() if not (i.filename.startswith('META-INF/') and i.filename.endswith(('.SF', '.RSA', '.MF')))}
a, b, named = read(sys.argv[1]), read(sys.argv[2]), sys.argv[3:]
differ = sorted(n for n in a.keys() | b.keys() if a.get(n) != b.get(n)); print(f'{len(a)} and {len(b)} files, different: {", ".join(differ) or "none"}')
sys.exit(named[0] not in differ or any(n not in named or n not in a or n not in b or a[n][2] != b[n][2] for n in differ))
