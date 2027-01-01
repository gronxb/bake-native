#!/bin/bash
# steps.sh <program> <out> <set> <pattern>: instructions of one pass of each case, from the difference of 6 passes and 1.
bin=$1; out=$2; export SET=$3; $bin cases $SET | grep -E "${4:-.}" > $out.cases
one() { n() { valgrind --tool=callgrind --callgrind-out-file=/dev/null $1 steps $2 $3 $4 $SET 2>&1 | sed -n 's/.*Collected : \([0-9]*\).*/\1/p'; }; a=$(n $1 $2 $3 1); b=$(n $1 $2 $3 6); echo "$3 $2 $(( (b-a)/5 ))"; }
export -f one
for k in $(cut -f1 $out.cases); do for s in parent head; do echo "$s $k"; done; done | xargs -P4 -L1 bash -c 'one '$bin' $0 $1' > $out.raw
python3 - $out <<'P'
import sys
o=sys.argv[1]; d={}
for l in open(o+'.raw'):
    k,s,n=l.split(); d.setdefault(int(k),{})[s]=int(n)
for l in open(o+'.cases'):
    k,name,mode=l.rstrip('\n').split('\t'); x=d[int(k)]; print(f"STEPS {k} {name} [{mode}]: {x['parent']} -> {x['head']} ({x['head']/max(1,x['parent']):.4f})")
P
