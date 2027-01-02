cd /w1744; export BAKE_CSS_LINT=/w1744/tool/bake-css-lint; S=$1
t(){ r=/w1744/apps/j4-$S-$1; rm -rf $r; mkdir -p $r/src; ln -s /w1744/$S/node_modules $r/node_modules; printf '%s\n' "$2" > $r/src/App.tsrx; [ -n "$3" ] && printf '%s\n' "$3" > $r/src/B.tsrx
for a in "" "--no-strict-aot" "--no-strict-aot --no-aot-check"; do timeout 60 node $S/packages/cli/dist/bake.js check -t web $a --root $r > $r/o 2>&1; echo "== $S $1 [$a] exit $?: error lines $(grep -c 'error' $r/o)"; grep -i 'error' $r/o | cut -c1-170; done; rm -rf $r; }
t syntax 'export function App() @{
  <view><text>a</text>
}'
t syntaxB 'import { B } from "./B.tsrx";
export function App() @{
  <view><B /></view>
}' 'export function B() @{
  <view><text>a</text>
}'
t noimport 'import { B } from "./gone.tsrx";
export function App() @{
  <view><B /></view>
}'
t input 'export function App() @{
  <view><input type="color" /></view>
}'
