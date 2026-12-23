#!/bin/sh
# All 20 runs of four-cases.md, then the result: four-cases.sh <serial> <app.apk> <output directory>. About 25 minutes.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
block=0
for order in "none collect purge both" "collect both none purge" "purge none both collect" "both purge collect none" "none both collect purge"; do
  block=$((block + 1))
  for mode in $order; do sh "$here/measure.sh" "$1" "$2" "$3/$block-$mode" $mode > "$3-$block-$mode.txt" 2>&1 || { tail -5 "$3-$block-$mode.txt"; exit 1; }; echo "$block $mode done"; done
done
python3 -I "$here/four-cases.py" "$3"
