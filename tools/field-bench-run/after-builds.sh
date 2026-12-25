# after-builds.sh   Places the three programs (x-main, x-head, x-plant), checks their build options and notes their sums. Runs none, prints no time.
cd /c/scratch/runs/field-bench
[ ! -e programs-single ] && mkdir programs-single && mv programs/main programs/head programs/plant programs/sha256.txt programs-single/ || exit 1
bad=0; for x in main head plant; do mkdir programs/$x && cp x-$x/field_bench.exe programs/$x/ && cp programs-single/head/field_bench.exe.manifest programs/$x/ || bad=1; for o in panic=abort lto=fat codegen-units=1 opt-level=3 strip=symbols; do grep -- '--crate-name field_bench' x-$x/build.err | grep -q -- "$o" || { echo "$x: no $o"; bad=1; }; done; done
sha256sum -b programs/*/field_bench.exe programs/*/field_bench.exe.manifest > programs/sha256.txt; cut -c1-12,65- programs/sha256.txt; exit $bad
