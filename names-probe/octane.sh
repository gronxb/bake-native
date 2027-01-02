#!/usr/bin/env bash
# One small Octane app for each case, through the whole `bake build`.
cd "$1"; V=$PWD; bad=0; [ -x "${BAKE_HERMESC:-}" ] || { echo "::error::no hermesc"; exit 1; }; for c in "plain|<Text id=\"zzid\">word</Text>" "text|<Text htmlFor=\"zzfor\" id=\"zzid\">word</Text>" "textfor|<Text for=\"zzfor\" id=\"zzid\">word</Text>" "texttype|<Text type=\"zzfor\" id=\"zzid\">word</Text>" "view|<View htmlFor=\"zzfor\" id=\"zzid\"><Text>word</Text></View>" "control|<View aria-owns=\"zzfor\" id=\"zzid\"><Text>word</Text></View>"; do
  n=${c%%|*}; d=$(mktemp -d)/app; mkdir -p $d/src; ln -s $V/node_modules $d/node_modules
  printf "import { View, Text } from '@bake-native/octane';\nexport function App() @{\n  <View>%s</View>\n}\n" "${c#*|}" > $d/src/App.tsrx
  echo "== $n: ${c#*|}"
  for t in android windows; do node packages/cli/dist/bake.js build --root $d --target $t --json > $d/out.json 2> $d/err.txt; echo "$t exit $?: $(node -e 'const r=JSON.parse(require("fs").readFileSync(process.argv[1])).targets[process.argv[2]];console.log(JSON.stringify({ok:r.ok,errors:(r.errors??[]).map(e=>e.id+": "+e.message),diagnostics:r.diagnostics}))' $d/out.json $t 2>/dev/null || head -c 1500 $d/out.json $d/err.txt)"
  if [ $n = plain ]; then grep -q '"ok": *true' $d/out.json && ! grep -q '"ok": *false' $d/out.json || { echo "::error::the plain page does not build on $t"; bad=1; }; fi
  if [ $n = control ]; then grep -q 'aria-owns' $d/out.json && grep -q '"attribute-aria"' $d/out.json || { echo "::error::the control was not refused for aria-owns on $t"; bad=1; }; fi
  grep -q 'not found' $d/out.json $d/err.txt && { echo "::error::the build of $n on $t stopped for a missing tool"; bad=1; }
  grep -v '^$' $d/err.txt | head -5; for w in zzid zzfor; do echo "  files of the build with $w: $(cd $d; grep -rlaF $w . --exclude-dir=node_modules --exclude-dir=src --exclude=out.json 2>/dev/null | tr '\n' ' ')"; done; done
  find $d -name '*.baked' -not -path '*/node_modules/*' | head -4 | while read -r b; do echo "  ${b##*/}: $(grep -cF zzid -a $b) zzid, $(grep -cF zzfor -a $b) zzfor, $(wc -c < $b) bytes"; done
done; echo DONE; exit $bad
