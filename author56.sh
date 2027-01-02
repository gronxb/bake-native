# The author's generators and comparison with a seed of this review. Counted apart.
set -euo pipefail; W=$RUNNER_TEMP/w; mkdir -p "$W/out"; cd "$GITHUB_WORKSPACE/repo"; test "$(git rev-parse HEAD 'HEAD^{tree}' | xargs)" = "$HEAD_SHA $TREE"; git fetch -q --depth 1 origin "$BASE_SHA"; git fetch -q --depth 1 origin ca0f58cd0909ccd5c48f4fd1a5782252a48b8c5c
git archive ca0f58cd0909ccd5c48f4fd1a5782252a48b8c5c .github/probe/kit | tar x -C "$W"; A=$W/.github/probe/kit; export CARGO_TARGET_DIR=$W/t SEED=756199 PW=$RUNNER_TEMP/pw/package.json FONT=$PWD/packages/core/fonts/GeistMono-Variable.ttf
perl -pi -e "s/process\.env\.PW\.replace\('tests[^)]*\)/process.env.FONT/" "$A/ref-charts.mjs"; cp packages/core/fonts/GeistMono-Variable.ttf "$W/font.ttf"; export FONT=$W/font.ttf
echo "SEED $SEED sets $SETS"; bash "$A/run.sh" . "$BASE_SHA" "$HEAD_SHA" "$W/out/a" $SETS 2>&1 | grep -vE '^ *(Compiling|Downloaded|Updating)'
python3 - "$W/out/a" <<'P'
import json,sys,os
o=sys.argv[1]; L=json.load(open(o+'/lost.json')); seen=set(); S={}
for l in L:
    if (l[0],l[1]) in seen: continue
    seen.add((l[0],l[1])); P=S.setdefault(l[0],{p['id']:p for p in json.load(open(f'{o}/sets/{l[0]}.json'))})
    if len(seen)<60: print('ALOST',l[0],l[1],json.dumps(l[2:]),json.dumps([k[:2] for k in P[l[1]]['kids']]),P[l[1]].get('w'),P[l[1]].get('dpr'))
print('ALOST pages',len(seen),'values',len(L))
P
rm -rf "$W/out/a/sets"
