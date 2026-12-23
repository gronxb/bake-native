# scales.sh   for the other scripts: `. tools/android-ime-probe/scales.sh` from the repository root. They set A="adb -s <serial>" before a call.
# Android's animation scales in use, not those in the settings table. The window manager keeps each one in a field, and when a setting changes
# it reads the table with the field's present value as the default. So `settings delete` alone keeps the last scale in use while `settings get`
# says null. `dumpsys window windows` prints the fields on API 28 to 36. tests/e2e/support/animation-scale.ts has the same rule for the E2E tests.
SCALES="window_animation_scale transition_animation_scale animator_duration_scale"

scales_in_use() { # prints "<window> <transition> <animator>", or nothing when the device does not say
  local all; all=$($A shell dumpsys window windows | tr -d '\r' |
    sed -nE 's/.*Animation settings: disabled=(true|false) window=([0-9.]+) transition=([0-9.]+) animator=([0-9.]+).*/\1 \2 \3 \4/p')
  # shellcheck disable=SC2086
  set -- $all; [ $# -ge 4 ] || return 0
  if [ "$1" = true ]; then echo "0 0 0"; else echo "${2%.0} ${3%.0} ${4%.0}"; fi
}

scales_name() { # "1 1 1" as words
  # shellcheck disable=SC2086
  set -- $1; echo "window=${1:-unknown} transition=${2:-unknown} animator=${3:-unknown}"
}

need_normal_scales() { # reads only: prints the scales in use, and stops the script when one of them is not 1
  local now; now=$(scales_in_use); echo "animation scales in use: $(scales_name "$now")"
  [ "$now" = "1 1 1" ] && return 0
  echo "STOP: this script needs 1 for all three. Write 1, do not delete: for s in $SCALES; do $A shell settings put global \$s 1; done"; exit 1
}

# `return 0`: in an EXIT trap a plain `return` gives back the status of the failure before it.
set_scales() { # <window> <transition> <animator>: only on an emulator; returns when they are in use, else stops the script
  local want="$1 $2 $3" now='' s
  case "$($A shell getprop ro.kernel.qemu | tr -d '\r') $($A shell getprop ro.boot.qemu | tr -d '\r') $($A shell getprop ro.hardware | tr -d '\r')" in
    1\ * | *\ 1\ * | *goldfish | *ranchu) ;;
    *) echo "STOP: animation scales are only changed on an emulator"; exit 1 ;;
  esac
  for s in $SCALES; do $A shell settings put global "$s" "$1"; shift; done
  for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do now=$(scales_in_use); [ "$now" = "$want" ] && return 0; sleep 0.1; done
  echo "STOP: the scales in use are $(scales_name "$now"), wanted $(scales_name "$want")"; exit 1
}

save_scales() { # call it after need_normal_scales and before set_scales, and end the script's EXIT trap with restore_scales
  trap 'exit 129' HUP; trap 'exit 130' INT; trap 'exit 143' TERM # a stop signal runs the EXIT trap too
  local s; SCALES_UNSET=; for s in $SCALES; do [ "$($A shell settings get global "$s" | tr -d '\r')" != null ] || SCALES_UNSET="$SCALES_UNSET $s"; done
}

restore_scales() { # 1 first and in use, only then delete the settings that were not there before. Stops with an error when 1 is not in use.
  local s; trap '' HUP INT TERM; set_scales 1 1 1; for s in $SCALES_UNSET; do $A shell settings delete global "$s" >/dev/null; done
  echo "animation scales put back, in use: $(scales_name "$(scales_in_use)")"
}
