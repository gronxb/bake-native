#!/usr/bin/env bash
# scales-test.sh   from the repository root, no device: scales.sh against a small stand-in that keeps the last scale after a delete, as Android does.
set -eu
. tools/android-ime-probe/scales.sh
D=$(mktemp -d); trap 'rm -rf "$D"' EXIT; mkdir "$D/table" "$D/used"; A=device; QEMU=1; DISABLED=false; bad=0
device() { shift; case "$1 ${2:-}" in
  "settings put") echo "$5" >"$D/table/$4"; [ -n "${STUCK:-}" ] || echo "$5" >"$D/used/$4" ;;
  "settings get") cat "$D/table/$4" 2>/dev/null || echo null ;;
  "settings delete") rm -f "$D/table/$4" ;;
  "getprop ro.kernel.qemu") echo "$QEMU" ;; "getprop "*) echo ;;
  "dumpsys window") [ -n "${SILENT:-}" ] || printf '  mLayoutSeq=3\r\n  Animation settings: disabled=%s window=%s.0 transition=%s.0 animator=%s\r\n' "$DISABLED" \
    "$(cat "$D/used/window_animation_scale")" "$(cat "$D/used/transition_animation_scale")" "$(cat "$D/used/animator_duration_scale")" ;;
  esac; }
is() { if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got '$2', wanted '$3'"; bad=1; fi; }
reset() { local s; for s in $SCALES; do rm -f "$D/table/$s"; echo 1 >"$D/used/$s"; done; }

reset; device shell settings put global animator_duration_scale 0; device shell settings delete global animator_duration_scale
is "the stand-in keeps 0 after a delete" "$(device shell settings get global animator_duration_scale) $(scales_in_use)" "null 1 1 0"
is "a script stops then" "$( (need_normal_scales >/dev/null) && echo runs || echo stops)" stops
reset; is "it runs at 1 and says so" "$(need_normal_scales)" "animation scales in use: window=1 transition=1 animator=1"
device shell settings put global window_animation_scale 1
save_scales; set_scales 10 1 0.5; is "other scales are in use" "$(scales_in_use)" "10 1 0.5"
(restore_scales >/dev/null); is "after the restore 1 is in use" "$(scales_in_use)" "1 1 1"
is "a setting from before stays, the others are gone" "$(for s in $SCALES; do device shell settings get global $s; done | tr '\n' ' ')" "1 null null "
DISABLED=true; is "animations turned off count as 0" "$(scales_in_use)" "0 0 0"; DISABLED=false
is "a device that does not say stops the script" "$( (SILENT=1; need_normal_scales >/dev/null) && echo runs || echo stops)" stops
is "a scale that does not come into use stops it" "$( (STUCK=1; set_scales 0 0 0 >/dev/null) && echo runs || echo stops)" stops
is "a phone is never changed" "$( (QEMU=; set_scales 0 0 0 >/dev/null) && echo runs || echo stops) $(scales_in_use)" "stops 1 1 1"
# A script that is stopped or fails while the scales are 0: a process of its own for each case, side by side, each with its own device.
export -f device; export A QEMU DISABLED; root=$D
one() { # <what happens>
  local said code=0 end
  said=$(D=$1 bash -c 'set -eu; . tools/android-ime-probe/scales.sh; need_normal_scales; save_scales; trap restore_scales EXIT; set_scales 0 0 0; [ "$(scales_in_use)" = "0 0 0" ] || exit 9
    '"$2"'; sleep 0.1; exit 0' 2>&1) || code=$?
  D=$1; end="$(scales_in_use) | $(echo "$said" | tail -1) | $(ls "$D/table" | wc -l | tr -d ' ') settings left | exit $code"
  is "$2" "$end" "1 1 1 | animation scales put back, in use: window=1 transition=1 animator=1 | 0 settings left | exit $3"; return $bad
}
n=0; jobs=
while IFS='|' read -r how code; do
  n=$((n + 1)); D=$root/$n; mkdir -p "$D/table" "$D/used"; reset; one "$D" "$how" "$code" & jobs="$jobs $!"
done <<'CASES'
kill -TERM $$|143
kill -HUP $$|129
false|1
exit 3|3
true|0
CASES
for j in $jobs; do wait "$j" || bad=1; done
exit $bad
