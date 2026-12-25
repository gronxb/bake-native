# Checklist for the start of judged-4 (only on the coordinator's "start", after fdb5's "ended")

1. `node pairs2.mjs --selftest` directly before it: 0 wrong, else no start.
2. `sha256sum -c programs/sha256.txt`: all OK (judged4.sh checks it too, before and after). The programs:
   - 974e183924f98ef3b0cbeb9bcfd70e3d5fd0bfe9fb4fde0e8b8d08c2f8393ba6 *programs/head/field_bench.exe
   - 988b7b3185cf717e2a79ba050a611cffafa8c503bd441c46cb60b3d2f0b8e4a5 *programs/main/field_bench.exe
   - 76b07f79f76b22b4f96ee7ef96cb48046d5f0a921d82873f3ad521ef2daec1ef *programs/plant/field_bench.exe
3. No cargo, no other lane's work; no file `judged-4.*` exists.
4. `bash judged4.sh start > judged-4.log 2>&1`, in the background, limit 90 min.
5. One run. When the run is void (plant), no row of the head is printed and `judged-4.json` stays unopened.
6. First message: end time, exit code, the numbers or what stopped it, "PC free".
