# On the phone: pairs.sh <dir> <pairs> <cpu>. One line per run: <case> <pair> <side> <first us> <second us> <peak kB> <result>
cd $1 || exit 1; export LD_LIBRARY_PATH=$1
one() { # case pair side library count
  export BAKE_INTL_DATA=$1$6; echo "$2 $3 $4 $(taskset $CPU ./load-main ./libhost.so ./lib$5.so "$(cat prepare-$7.js)")"; }
D=$1; CPU=$3; i=0
run() { one $D/ $1 $i $2 $3 data-$4.bin $4; }
for c in c1 file; do one $D/ warmup 0 $c $c data-1.bin 1; done; for c in c10 file; do one $D/ warmup 0 $c $c data-10.bin 10; done
while [ $i -lt $2 ]; do
  if [ $((i % 2)) = 0 ]; then
    run base A c1 1; run base B c1 1; run one A c1 1; run one B file 1; run ten A c10 10; run ten B file 10
  else
    run base B c1 1; run base A c1 1; run one B file 1; run one A c1 1; run ten B file 10; run ten A c10 10
  fi
  i=$((i + 1))
done
