# What each source file and each function costs, main and new: parts.py <case> <main> <new>, two lists of callgrind_annotate
import re, sys
from collections import Counter
def read(path):
    files, functions = Counter(), Counter()
    for line in open(path):
        found = re.match(r'\s*([\d,]+) \(\s*[\d.]+%\)\s+(\S+?):(.*)', line)
        if not found: continue
        cost, file, name = int(found[1].replace(',', '')), re.sub(r'.*/w-[0-9a-f]+/|.*/crates/|.*/library/', '', found[2]), re.sub(r' \[.*', '', found[3])
        name = re.sub(r'<taffy::tree::taffy_tree::TaffyView<.*', '<view>', name)
        files[file] += cost; functions[file + ' ' + name] += cost
    return files, functions
case, main, new = sys.argv[1], read(sys.argv[2]), read(sys.argv[3])
for kind, a, b, most in (('FILE', main[0], new[0], 30), ('PART', main[1], new[1], 60)):
    print('SUM', case, kind, sum(a.values()), sum(b.values()))
    for key in sorted(a.keys() | b.keys(), key=lambda key: -abs(b[key] - a[key]))[:most]:
        print(kind, case, b[key] - a[key], a[key], b[key], key[:170])
