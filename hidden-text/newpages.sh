#!/usr/bin/env bash
# newpages.sh <work folder with the trees `par` and `head`> <folder of the probes>
# The random pages, each built new: where do the parent and the change differ, and is the @container repair the only reason?
set -u
V=$1 HERE=$2 L=$1/logs; mkdir -p "$L"
git -C "$V/head" worktree add -q --detach "$V/ctl" HEAD
cp "$V/par/native/rust/crates/bake-core/src/doc/layout_queries.rs" "$V/ctl/native/rust/crates/bake-core/src/doc/layout_queries.rs"
git -C "$V/ctl" diff --stat
for s in par head ctl; do
  cp "$HERE"/rv_text.rs "$V/$s/native/rust/crates/bake-core/tests/"
  python3 - "$V/$s/native/rust/crates/bake-core/tests/rv_text.rs" <<'P'
import sys
p=sys.argv[1]; s=open(p).read(); a="        let (bits, why) = compare(&now, &new);\n        let mut h"
assert s.count(a)==1
s=s.replace(a,'''        let (bits, why) = compare(&now, &new);
        if let Ok(p) = std::env::var("RV_NEW") { use std::io::Write; let mut f = std::fs::OpenOptions::new().create(true).append(true).open(p).unwrap(); let css: Vec<&str> = s.sheets.iter().map(|x| x.1.as_str()).collect(); writeln!(f, "{seed}.{step}\\t{}\\t{}", new.iter().map(|t| t.join(" ~ ").replace('\\n', " ")).collect::<Vec<_>>().join(" @@ "), css.join(" ").replace('\\n', " ")).unwrap(); }
        let mut h''')
open(p,'w').write(s)
P
  (cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s" RV_NEW="$L/new-$s" RV_OUT="$L/out-$s" RV_SEEDS=3000 RV_SECS=900
   cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_text rv_random -- --nocapture > "$L/r-$s" 2>&1; echo "$s exit $?"; grep '^error' -A9 "$L/r-$s" | head -30; grep -o 'RANDOM from.*' "$L/r-$s")
  (cd "$V/$s"; export CARGO_TARGET_DIR="$V/t-$s"; cargo test --locked --manifest-path native/rust/Cargo.toml --profile unit-perf -p bake-core --features url-ffi --test rv_text rv_fixed -- --nocapture > "$L/f-$s" 2>&1)
done
python3 - "$L" <<'P'
import sys,re,collections
L=sys.argv[1]
def load(s): return {a:(b,c) for a,b,c in (l.rstrip("\n").split("\t") for l in open(f"{L}/new-{s}"))}
d={s:load(s) for s in ("par","head","ctl")}
for a,b in (("par","ctl"),("par","head"),("ctl","head")):
    keys=[k for k in d[a] if d[a][k][0]!=d[b].get(k,("",))[0]]
    print(f"NEW {a} against {b}: {len(d[a])} pages, {len(keys)} differ, {sum('@container' in d[a][k][1] for k in keys)} of them with an @container rule")
keys=[k for k in d["par"] if d["par"][k][0]!=d["head"][k][0]]
seen=collections.OrderedDict()
for k in keys: seen.setdefault(k.split(".")[0],k)
print("seeds:",len(seen))
for k in seen.values():
    p,h=(d[s][k][0].split(" @@ ") for s in ("par","head"))
    print("==",k,len(p),"texts on the parent",len(h),"on the head")
    print("  rules:",[r for r in re.findall(r"\.c\d+ \{ container-type[^@]*@container[^}]*\}+ \}?",d["par"][k][1])][:4])
    for x,y in zip(p,h):
        for i,(u,v) in enumerate(zip(x.split(" ~ "),y.split(" ~ "))):
            if u!=v: print(f"  part {i} PAR  {u[:900]}\n  part {i} HEAD {v[:900]}")
for s in ("par","head"):
    c=collections.Counter()
    ex={}
    for l in open(f"{L}/f-{s}"):
        m=re.search(r"FIXED ([^|]*)\|(.*?)\| (?:restored|script) \| WRONG \|(.*)",l)
        if m:
            bits=max(int(x) for x in re.findall(r"wrong (\d+)",m[3])); c[(m[1].strip(),bits)]+=1; ex.setdefault((m[1].strip(),bits),(m[2]+m[3])[:1200])
    print("FIXED WRONG",s,dict(c))
    if s=="head":
        for k,v in ex.items(): print("  ",k,v)
P
echo DONE
