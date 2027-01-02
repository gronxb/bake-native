# SETS: set:count:seed:width[:part/parts], one after the other in three lanes
source "$K/prep56.sh"
export LIMIT=500
one() { IFS=: read -r s n d w p <<< "$1"; PART=${p:-0/1} stdbuf -oL node "$K/drive56.mjs" "$s" "$n" "$d" "$w"; }; export -f one; tr ' ' '\n' <<< "$SETS" | xargs -P 3 -I{} bash -c 'one {}'
