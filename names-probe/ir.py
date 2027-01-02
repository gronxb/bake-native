"""ir.py <logs> <profile> <style>: instructions a commit, in total and for each function, parent against change."""
import re, sys
logs, profile, style = sys.argv[1:]
def read(tree, n, r):
    out, total = {}, None
    for line in open(f"{logs}/cg-{tree}-{profile}-{style}-{n}-{r}.fn"):
        m = re.match(r"\s*([\d,]+)\s+(\S.*)$", line)
        if not m: continue
        v, name = int(m[1].replace(",", "")), m[2]
        if "PROGRAM TOTALS" in name: total = v; continue
        if "events annotated" in name or not re.search(r":", name): continue
        if name.startswith(("=>", "<=")): continue
        name = re.sub(r"^\*\s*", "", re.sub(r"\s*\[[^\]]*\]$", "", name)); name = re.sub(r"\s*\([\d,]+x\)$", "", name); name = re.sub(r"'\d+$", "", name)
        name = re.sub(r"::h[0-9a-f]{16}", "", name); name = re.sub(r"^(.*?/)?(par|head)/", "", name)
        name = re.sub(r"^/rustc/[0-9a-f]+/", "std/", name)
        out[name] = out.get(name, 0) + v
    return total, out
few, many = (1000, 11000) if style.startswith('empty') else (2, 4) if re.match('struct.*-5000|gone|loose', style) else (10, 30) if re.match('(inside|born).*-5000', style) else (100, 1100) if re.match('all.*-5000|fixed-', style) else (10, 30) if re.match('still|early|late|deep|own|many|all|struct|hundred', style) else (50, 250)
per = {}
for tree in ("par", "head"):
    for r in (1, 2):
        (ta, a), (tb, b) = read(tree, few, r), read(tree, many, r)
        per[tree, r] = (tb - ta) / (many - few), {k: (b.get(k, 0) - a.get(k, 0)) / (many - few) for k in a.keys() | b.keys()}
p, h = per["par", 1], per["head", 1]
print(f"IR {profile} {style}: parent {p[0]:.0f} (again {per['par', 2][0]:.0f}), change {h[0]:.0f} (again {per['head', 2][0]:.0f}), {100 * (h[0] / p[0] - 1):+.2f}%")
rows = sorted(((h[1].get(k, 0) - p[1].get(k, 0), k) for k in p[1].keys() | h[1].keys()), key=lambda x: -abs(x[0]))
for d, k in rows[:12 if re.match('(inside|born).*-(1000|5000)', style) else 26 if style[:4] in ('gone', 'loos') or style in ('fixed-for-10', 'fixed-for-1000', 'fixed-target-10', 'fixed-target-1000', 'fixed-ten-10', 'fixed-group-10', 'empty-none', 'empty-other', 'empty-ten', 'all-10', 'allten-10') else 0]: print(f"  {d:+10.0f}  {p[1].get(k, 0):10.0f} -> {h[1].get(k, 0):10.0f}  {k[:170]}")

if style[:4] in ('gone', 'loos') or style.startswith('fixed') or style.startswith('all'):
    print(f"  SUM of all functions {sum(d for d, _ in rows):+.0f}, whole difference {h[0] - p[0]:+.0f}, left over {h[0] - p[0] - sum(d for d, _ in rows):+.0f}; in the lines above {sum(d for d, _ in rows[:26]):+.0f}")
