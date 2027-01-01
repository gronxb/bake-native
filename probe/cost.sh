# cost.sh <head program> <parent program>: instructions and allocations for each time more, from two runs
one() { valgrind --tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null "$1" cost --nocapture 2>&1 | awk '/^ALLOC/{a=$4;b=$5} /^VALUE/{v=$3" "$4} /I +refs/{gsub(",","",$NF);i=$NF} END{print i,a,b,v}'; }
row() { read i1 a1 b1 v < <(COST=$3 N=$4 one $2); read i2 a2 b2 v < <(COST=$3 N=$5 one $2); echo "COST $1 $3 each: instructions $(awk "BEGIN{printf \"%.1f\",($i2-$i1)/($5-$4)}") allocations $(awk "BEGIN{printf \"%.3f\",($a2-$a1)/($5-$4)}") bytes $(awk "BEGIN{printf \"%.1f\",($b2-$b1)/($5-$4)}") value $v"; }
export -f one row
for w in fixed:3 fixed:60 absolute:3 absolute:60 static:3 static:60 fixedText:3 fixedText:60 $(for p in none full rel held; do for k in static absolute fixed; do echo $k@$p:3 $k@$p:10 $k@$p:60; done; done) static:10 absolute:10; do for s in head parent; do echo "$s $([ $s = head ] && echo $1 || echo $2) $w 1000 21000"; done; done > list
for w in mount:100 layout:100 paint:100; do for s in head parent; do for again in 1 2; do echo "$s $([ $s = head ] && echo $1 || echo $2) $w 2 22"; done; done; done >> list
xargs -P 4 -L 1 bash -c 'row "$@"' _ < list | sort
