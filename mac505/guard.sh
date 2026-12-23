#!/usr/bin/env bash
# Runs a command and ends it, with everything it started, when the disk gets too full.
#   guard.sh <stop below GB> <folder the command writes to> <command...>
# Exit code: the command's, or 90 after a stop.
set -uo pipefail
stop=$1; own=$2; shift 2
free() { df -Pk "$(dirname "$own")" | awk 'NR==2{print int($4/1048576)}'; }
used() { [ -d "$own" ] && du -sk "$own" 2>/dev/null | awk '{print int($1/1024)}' || echo 0; }
low=$(free); peak=0; t=$SECONDS; code=
set -m; "$@" </dev/null & p=$!; set +m   # its own process group
end_all() {
  kill -TERM -- "-$p" 2>/dev/null; sleep 3          # ninja passes this on to its compilers
  kill -KILL -- "-$p" 2>/dev/null
  pkill -KILL -f "$own/" 2>/dev/null                # a process that left the group still names the folder
  return 0
}
trap 'end_all; exit 130' INT TERM HUP
while kill -0 "$p" 2>/dev/null; do
  sleep 2; f=$(free); [ "$f" -lt "$low" ] && low=$f
  u=$(used); [ "$u" -gt "$peak" ] && peak=$u
  if [ "$f" -lt "$stop" ]; then echo "STOP: only $f GB free, limit $stop"; end_all; code=90; break; fi
done
wait "$p"; code=${code:-$?}
echo "guard: exit $code after $((SECONDS - t)) s; $own peak $peak MB, now $(used) MB; lowest free space $low GB (other programs included)"
echo "guard: processes left: $(pgrep -f "$own/" | grep -vx "$$" | wc -l | tr -d ' ')"
exit "$code"
