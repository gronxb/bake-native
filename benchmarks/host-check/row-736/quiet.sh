# The rule of AGENTS.md: take the file away between two parts until `looked` is newer, 10 minutes at most.
Q=~/.merge-keeper/quiet; K=~/.merge-keeper/looked; T=~/.disk-keeper/lock; MINE=""
quiet_on() { for i in $(seq 60); do [ -e $Q ] || [ -e $T ] || break; sleep 3; done; [ ! -e $Q ] && [ ! -e $T ] || return 1
  echo "$1, expected end $(date -v+$2M +%H:%M)" > $Q; touch $T; MINE=1; for i in $(seq 36); do [ "$(sysctl -n vm.loadavg | awk '{print ($2<4)}')" = 1 ] && break; sleep 5; done; echo "quiet $(date +%T), load $(sysctl -n vm.loadavg)"; }
quiet_off() { [ -z "$MINE" ] || rm -f $Q $T; MINE=""; }
quiet_pause() { quiet_off; t=$(date +%s); while [ $(($(date +%s) - t)) -lt 600 ] && [ "$(stat -f %m $K 2>/dev/null || echo 0)" -le $t ]; do sleep 5; done; echo "pause over $(date +%T)"; }
