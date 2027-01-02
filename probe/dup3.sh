cd /w1744; export BAKE_CSS_LINT=/w1744/tool/bake-css-lint; S=$1; r=/w1744/apps/j3-$S; rm -rf $r; mkdir -p $r/src; ln -s /w1744/$S/node_modules $r/node_modules
printf '%s\n' 'export function App() @{
  <view><div /><div /></view>
}' > $r/src/App.tsrx
for a in "check -t web" "build -t web" "check -t web,ios" "dev -t web --once"; do timeout 60 node $S/packages/cli/dist/bake.js $a --root $r > $r/o 2>&1; echo "== $S $a exit $? lines with <div>: $(grep -c '<div> is not' $r/o)"; grep '<div> is not' $r/o | cut -c1-110; done
timeout 60 node $S/packages/cli/dist/bake.js dev -t web --once --json --root $r > $r/o 2>&1; echo "dev json exit $?"; cut -c1-1500 $r/o; rm -rf $r
