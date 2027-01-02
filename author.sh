# The author's pages with a new seed: every set in $SETS, by the author's own tools at a022cfae.
set -euo pipefail; W=$RUNNER_TEMP/w; mkdir -p "$W/out"; cd "$GITHUB_WORKSPACE/repo"; test "$(git rev-parse HEAD 'HEAD^{tree}' | xargs)" = "$HEAD_SHA $TREE"; git fetch -q --depth 1 origin "$BASE_SHA"; git fetch -q --depth 1 origin a022cfae66742101880c9b5ff5db1c9321aab8b4
git archive a022cfae66742101880c9b5ff5db1c9321aab8b4 .github/probe/layout-pages | tar x -C "$W"; git status --porcelain | head; A=$W/.github/probe/layout-pages; export PW=$RUNNER_TEMP/pw/package.json CARGO_TARGET_DIR=$W/t SEED=$NEWSEED
# its charts read the font at a path made from PW
perl -pi -e 's/process\.env\.PW\.replace\([^)]*\)/process.env.FONT/' "$A/ref-charts.mjs"; export FONT=$PWD/packages/core/fonts/GeistMono-Variable.ttf
for s in $SETS; do echo "== $s seed $SEED"; stdbuf -oL bash "$A/run.sh" "$PWD" "$BASE_SHA" "$HEAD_SHA" "$W/out/$s" "$s" 2>&1 | grep -vE '^ *(Compiling|Downloaded|Updating)'; cp "$W/out/$s/sets/$s.json" "$W/out/pages-$s.json"
python3 - "$W/out/$s" "$s" <<'P'
# What compare.py does not say: pages that differ from a new page after a change, and the control of compare.py.
import json,sys,glob,subprocess,shutil,os
o,s=sys.argv[1:]; rd=lambda f:{l.split('\t',1)[0]:json.loads(l.split('\t',1)[1]) for l in open(f) if l[0]!='#'}
for side in('before','after'):
    R=rd(f'{o}/{side}-{s}.tsv'); print('BAD',s,side,'pages',len(R),'states unlike a new page',sum('bad' in st for r in R.values() if isinstance(r,list) for st in r[0]),'panics',sum(isinstance(r,dict) and 'panic' in r for r in R.values()))
L=json.load(open(f'{o}/lost.json')); P={p['id']:p for p in json.load(open(f'{o}/sets/{s}.json'))}; seen=[]
for l in L:
    if l[1] not in seen: seen.append(l[1]); print('LOSTPAGE',s,l[1],'values',sum(x[1]==l[1] for x in L),json.dumps(l[2:]),json.dumps([P[l[1]]['css']]+[k[:2] for k in P[l[1]]['kids']]) if len(seen)<=40 else '')
P
rm -rf "$W/out/$s/sets"; done
