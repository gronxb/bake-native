# Instructions per frame inside the source files of the page's end, and how often their functions are called, from one callgrind file.
import re, sys
path, side, case, nodes, frames = sys.argv[1:]; frames = int(frames)
names, cost, calls = {}, {}, {}
where = {'fl': '', 'fn': '', 'cfn': ''}; skip = False; total = 0
def name(kind, text):
    m = re.match(r'\((\d+)\)(?: (.*))?', text)
    if m[2]: names[kind, m[1]] = m[2]
    return names[kind, m[1]]
for l in open(path, errors='ignore'):
    l = l.rstrip('\n'); m = re.match(r'(fl|fi|fe|fn|cfn|cfi|cfl|ob|cob)=(.*)', l)
    if m:
        k = m[1]; v = name('file' if k in ('fl', 'fi', 'fe', 'cfi', 'cfl') else 'ob' if k in ('ob', 'cob') else 'fn', m[2])
        if k in ('fl', 'fi', 'fe'): where['fl'] = v
        elif k in ('fn', 'cfn'): where[k] = v
    elif l.startswith('calls='): calls[where['cfn']] = calls.get(where['cfn'], 0) + int(l[6:].split()[0]); skip = True
    elif re.match(r'[+\-*\d]', l):
        if skip: skip = False; continue
        c = int((l.split() + ['0'])[1]); total += c; f = where['fl'].split('/')[-1]; cost[f] = cost.get(f, 0) + c
page = {f: c for f, c in cost.items() if re.match(r'(page_|fixed_box|scroll|sticky)', f)}
print('FILES', side, case, nodes, 'all', round(total / frames), {f: round(c / frames, 1) for f, c in sorted(page.items())})
print('CALLED', side, case, nodes, {re.sub(r'<.*?>', '', f)[-60:]: round(c / frames, 2) for f, c in calls.items() if re.search(r'page_root|page_style|page_hold|page_extent|page_end|set_page_height', f)})
