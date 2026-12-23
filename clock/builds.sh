# after the #623 slot and with no compiler running; three at a time, no cargo
while [ "$(date +%H%M)" -lt 1231 ] || powershell.exe -NoProfile -Command "if (Get-Process cargo,rustc,clang,clang-cl,ninja -ErrorAction SilentlyContinue) { exit 0 } else { exit 1 }"; do sleep 20; done
export BAKE_CSS_LINT='CSS_LINT' BAKE_HERMESC='HERMESC'; export PATH=$(echo "$PATH" | tr ':' '\n' | grep -v '\.cargo' | paste -sd:)
D=NOTES/clock; cd CHECKOUT
one(){ date +"$1 start %s" > $D/$1.log; timeout 120 node packages/cli/dist/bake.js build --target android --root $D/$1 >> $D/$1.log 2>&1; echo "exit $?" >> $D/$1.log; }
one react-all & one octane-all & one octane-top & wait; one react-unbaked & one octane-unbaked & one react-kept & wait; one plain-js
cd $D; for a in react-all octane-all octane-top react-unbaked octane-unbaked react-kept plain-js; do echo "=== $a"; grep -E "start|exit|✓|✗|error|the first render|AOT" $a.log | cut -c1-230; f=$a/dist/android/frame.baked; [ -f $f ] && { echo "frame.baked:"; grep -aoE "[a-zA-Z]+(Shown|Render)=[0-9.]+" $f | sort -u; } || echo "no frame.baked"; ls $a/dist/android 2>/dev/null | tr '\n' ' '; echo; done
