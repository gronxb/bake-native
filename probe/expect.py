import re, sys
bad = 0
def check(name, ok, got=''):
    global bad; bad += not ok; print('ok  ' if ok else 'BAD ', name, got)
T = {s: open(f'{sys.argv[1]}/{s}.log', errors='replace').read() for s in ('landed', 'parent', 'mutant', 'js-landed', 'js-parent')}
for s in ('landed', 'parent'):
    v = re.findall(r'^ACC values (\S+) (\S+) rows=(\d+) as_touch=(\d+) as_mouse=(\d+)', T[s], re.M)
    check(f'{s}: 5 hosts x 7 places', len(v) == 35, len(v))
    for h, p, n, t, m in v:
        want = t if s == 'landed' and h in ('ios', 'android') else m
        check(f'{s} {h} {p} {n} rows', want == n and t != m, f'touch {t} mouse {m}')
    for h, p, o in re.findall(r'^ACC bar (\S+) (\S+) opacity=(\S+)', T[s], re.M):
        check(f'{s} {h} {p} #bar', o == ('1' if s == 'landed' and h in ('ios', 'android') else '0'), o)
    for h, l, hv, pr, c in re.findall(r'^ACC taps (\S+) looks=(\d+) hovered=(\d+) pressed=(\d+) control_sees_hover=(\S+)', T[s], re.M):
        check(f'{s} {h} taps', hv == '0' and int(pr) > 0 and c == '10/10', (l, hv, pr, c))
calls = {s: re.findall(r'^ACC calls .*', T[s], re.M) for s in ('landed', 'parent')}
check('calls equal', calls['landed'] == calls['parent'] and len(calls['landed']) == 10, len(calls['landed']))
for s, n in (('landed', 0), ('parent', 2), ('mutant', 2)):
    f = {x for x in re.findall(r'^    (\S+::\S+|a_\S+|acc_\S+)$', T[s], re.M)}
    check(f'{s}: {n} red Rust tests', len(f) == n and not re.search(r'^error(\[|: could not compile)', T[s], re.M), sorted(f))
for s, n in (('js-landed', (0, 7)), ('js-parent', (4, 3))):
    m = re.search(r'Tests\s+(?:(\d+) failed \| )?(\d+) passed', T[s]); g = (int(m[1] or 0), int(m[2])) if m else None
    check(f'{s}: failed, passed {n}', g == n, g)
sys.exit(bad > 0)
