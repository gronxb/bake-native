# Checklist for tonight (control-4, then judged-4)

Only after fdb5's "ended" and the coordinator's word.

1. Builds in slot 1, one at a time, each only with 41.9 GiB free (45 GB); stop at 40 GiB. Tell the coordinator before a build that would go under 40 GiB.
   - Proof: `proofbuild.ps1 -Name p3-main -Sha f5728e01c7fd2aa47fe11a91fa638aec0bbccb5a`, `-Name p3-head -Sha 129bb6fc418802e9f339b9f7387eea3f58148be1`; then `field_bench.exe calls > calls.tsv` in each, `node proof.mjs > proof3.md`: 26 rows, 0 to explain.
   - Shipped: `fieldbench.ps1 -Shipped -Floor 41.9 -Name x-main|x-head|x-plant -Sha ...`. Slot 1 back to bae9942c9, clean.
2. `bash after-builds.sh`: options right, sums noted. `node roundtime.mjs`: seconds only. A round has to stay well under 40 s.
3. Message to the coordinator: sums of the three programs, proof, seconds of a round.
4. No cargo, no other lane's work. `bash judged4.sh control > control-4.log 2>&1` in the background. Nothing else runs.
5. Exit 0 (START ALLOWED): `bash judged4.sh start > judged-4.log 2>&1` at once. Exit 3: no judged run; send the rows and the rounds each needs.
6. One run. When it is void (plant), no row of the head is printed and `judged-4.json` stays unopened.
7. First message: end time, exit code, the numbers or what stopped it, "PC free".
