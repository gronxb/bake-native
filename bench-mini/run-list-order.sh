#!/bin/zsh
# #1019's missing rows, in `slot bench`. No build. Rules and limits: RULES.txt beside this file.
#   zsh bench-mini/run-list-order.sh <out>         <out> is the folder of build-list-order.sh
# Exit 0: both parts ran, the verdicts are in the rows. 3: not quiet, nothing ran. 1: a part stopped before its last row.
[[ -n "$1" ]] || { echo "usage: run-list-order.sh <out>"; exit 2; }
here=${0:A:h}; out=${1:A}
for f in base/react base/octane head/react head/octane; do
  [[ -f $out/apps/$f/index.html ]] || { echo "NOT STARTED: no app $f"; exit 1; }
done
[[ ! -e $out/save ]] || { echo "NOT STARTED: this folder already holds a measurement; its result counts"; exit 1; }
cd $here/..
{
  date -u
  node bench-mini/quiet.mjs || { echo "#1019 NOT STARTED: not quiet"; exit 3; }
  mkdir $out/save
  bench=(node tests/e2e/list-order/time.ts --apps $out/apps --save $out/save)
  $bench --renderer octane --only scroll; date -u
  $bench --only tab,reorder,scrollend; date -u
  # Every row has all its rounds: a run that broke off is not a result.
  node -e 'const fs=require("fs");const n={scroll:12,tab:5};let bad=0;for(const row of process.argv.slice(2)){const kind=row.split("-")[1];let t;try{t=JSON.parse(fs.readFileSync(process.argv[1]+"/"+row+".json","utf8"))}catch{}if(!t||(n[kind]&&t.head.length!==n[kind])||(n[kind]&&(t.base.length!==n[kind]||t.control.length!==n[kind]))){console.log("INCOMPLETE ROW: "+row);bad=1}}process.exit(bad)' \
    $out/save octane-scroll react-tab octane-tab react-reorder octane-reorder react-scrollend octane-scrollend || exit 1
  echo "ALL ROWS COMPLETE"
} 2>&1 | tee -a $out/list-order-result.txt
exit $pipestatus[1]
