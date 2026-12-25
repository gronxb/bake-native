#!/bin/bash
# quiet.sh <name> <expected minutes> -- <command...>   One measurement of the night. Run it in `slot bench`.
# First it waits until mk has looked once with nothing left to do (its file `looked` is new), so a green train merges and the next one starts before it.
# Takes the merge tool's quiet file and disk-keeper's lock, waits for a quiet Mac, runs the command once, gives both back, also after an error.
# Quiet: at least 75 % idle three times in a row, and no process above 20 % of a core but dasd and the owner's programs in ~/.bench-host/quiet-exceptions.txt (that file stays on the machine; the log shows their neutral labels).
# <expected minutes> is a real estimate, for the end time in the file.
# Before the start own.py asks whether a process of ours runs that is not on its list (audit, 25 Dec 2026). It asks again for up to 10 minutes, then nothing starts: exit 6. It stops no process.
# Exit 3: a file is held by somebody else. 4: not quiet within 45 minutes. 5: no such look of mk in that time. All: nothing was measured. Else the command's own status.
Q=${QUIET:-$HOME/.merge-keeper/quiet}; D=${DISK:-$HOME/.disk-keeper/lock}; name=$1 min=$2; shift 3; q=; d=
say() { echo "$(date '+%F %H:%M:%S') $*"; }
trap '[ -z "$q" ] || rm -f "$Q"; [ -z "$d" ] || rm -f "$D"; say "$name: quiet time ended"' EXIT; trap 'exit 130' INT TERM HUP
case $min in '' | *[!0-9]*) say "$name: no estimate in minutes"; exit 2 ;; esac
K=${LOOKED:-$HOME/.merge-keeper/looked}; t0=$(date +%s); LIMIT=${LIMIT:-2700}
left() { [ $(($(date +%s) - t0)) -lt $LIMIT ]; }
X=${EXCEPTIONS:-$HOME/.bench-host/quiet-exceptions.txt}; [ -r "$X" ] || X=/dev/null
look() { # prints: idle, then every process above 20 % that counts
  ${TOP:-top} -l 2 -s 4 -n 40 -o cpu -stats cpu,command | awk -v L="$X" 'BEGIN{while((getline l < L)>0) if(l!~/^#/&&(i=index(l," # "))) N[substr(l,1,i-1)]=substr(l,i+3)} /^Processes:/{n++} n==2&&/^CPU usage/{idle=int($7)} /^%CPU/{h=1;next} /^Processes:/{h=0} n==2&&h&&$2~/^mediaanalys/{k=k" "$2" "$1} n==2&&h&&$1+0>20{c=$2; for(i=3;i<=NF;i++)c=c" "$i; sub(/ +$/,"",c); if(c in N)k=k" "N[c]" "$1; else if(c!~/^dasd|^top$/)b=b" ["c" "$1"]"; else k=k" "c" "$1} END{print idle+0; print b; print k}'
}
# Three quiet looks in a row, in at most $1 looks.
calm() { ok=0; for i in $(seq $1); do s=$(look); idle=$(sed -n 1p <<<"$s"); busy=$(sed -n 2p <<<"$s"); [ "$idle" -ge 75 ] && [ -z "$busy" ] && ok=$((ok+1)) || ok=0; [ $ok -ge 3 ] && return 0; left || return 1; sleep ${PAUSE:-2}; done; return 1; }
mklook() { local gap r=1; gap=$(mktemp ${TMPDIR:-/Volumes/SSD_2TB/.tmp/gate/tmp}/gap.XXXXXX) || return 1; while left; do [ "$K" -nt "$gap" ] && { r=0; break; }; sleep ${GAPSLEEP:-5}; done; rm -f "$gap"; return $r; }
# The owner's cleaning job is left alone. One thing is read, by cleaned.py: when its log changed, before the start (here, with CLEANWAIT=1) and between two pairs (between.py). Audit, 25 Dec 2026.
own() { ${OWN:-/usr/bin/python3 /Volumes/SSD_2TB/.tmp/own/benchmarks/host-check/own.py} ${SIM:+--sim "$SIM"} 2>&1; }
listed() { local o r t1=$(date +%s); while :; do o=$(own); r=$?; [ $r = 0 ] && { ownok=$o; return 0; }; [ $(($(date +%s) - t1)) -lt ${OWNWAIT:-600} ] || break; sleep ${OWNSLEEP:-20}; done; say "$name: NOT STARTED, a process of ours is not on the list"; echo "$o"; return 1; }
take() { (set -C; echo "$2" > "$1") 2>/dev/null; }
drop() { [ -z "$q" ] || rm -f "$Q"; [ -z "$d" ] || rm -f "$D"; q=; d=; }
# The files are held only for a Mac that is quiet already: first quiet, then the look of mk, then the files, then quiet once more. Else all again.
[ -z "$CLEANWAIT" ] || { w0=$(date +%s); say "$name: $(${CLEANED:-/usr/bin/python3 /Volumes/SSD_2TB/.tmp/own/benchmarks/host-check/cleaned.py} wait $min)"; t0=$((t0 + $(date +%s) - w0)); } # holds no file while it waits; the wait does not count for LIMIT
go=; while left; do
  listed || exit 6
  calm 1000 || break
  mklook || { say "$name: mk did not finish a look, nothing measured"; exit 5; }
  take "$Q" "#738 $name, expected end $(date -v+$((min + 1))M +%H:%M)" && q=1 && take "$D" "#738 $name" && d=1
  [ -n "$q" ] && [ -n "$d" ] || { drop; held=1; sleep 5; continue; }
  held=; calm 5 && { ownok=$(own) && { go=1; break; }; drop; say "$name: files given back, a process of ours came:"; echo "$ownok"; continue; }
  drop; say "$name: not quiet any more, files given back:$busy, idle $idle %"
done
[ -z "$held" ] || [ -n "$go" ] || { say "$name: a file is held by somebody else, nothing measured"; exit 3; }
ok=0; [ -z "$go" ] || ok=3
say "$name: idle $idle %, above 20 %:${busy:- none}, known:$(sed -n 3p <<<"$s")"
[ $ok -ge 3 ] || { say "$name: the Mac did not become quiet, nothing measured"; exit 4; }
echo "#738 $name, expected end $(date -v+${min}M +%H:%M)" > "$Q" # the wait for a quiet Mac is over: the real end
# When the run is longer than the estimate, the file gets a new end: half the estimate more, each time.
late() { local more=$(((min + 1) / 2)) nap=${MINUTE:-60}; sleep $((min * nap)); while [ -e "$Q" ]; do echo "#738 $name, longer than estimated, new expected end $(date -v+${more}M +%H:%M)" > "$Q"; say "$name: longer than $min min, new end written"; sleep $((more * nap)); done; }
late & w=$!
echo "$ownok"; say "$name: start"; "$@"; r=$?; pkill -P $w; kill $w 2>/dev/null; say "$name: exit $r"
s=$(look); say "$name: after it: idle $(sed -n 1p <<<"$s") %, above 20 %:$(sed -n 2p <<<"$s"), known:$(sed -n 3p <<<"$s")"; exit $r
