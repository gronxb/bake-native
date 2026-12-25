# Rules of the timed row of #736

Written 2026-12-25 13:28:09 KST, before any run at the merged head. No number of that head exists. Audit said yes to sha256 `21cb50f5622815ffcc66f1b01b7d91f81586e99aa7a6ec360a5ed81f3cdc2a1e` and to `ee69c280d7a50d1e1df6b2406a7f3ff7564e75bb966e77695805c5dbc085df6c` on 25 December. Since then the pairs, the limits and the calculation did not change.

- **Pairs:** per variant (A, C, D) 20 pairs base/head and 20 control pairs base/base (was 4), in turns, 600 frames a run. Core text row: 40 + 40.
- **Windows:** the core rows, then each variant in a window of its own. A variant's control and comparison run on one boot of the simulator, checked at the start and at the end. Two boots: not valid, no numbers.
- **Control valid:** its whole range within 3 % on both sides and at most 3 points wide. The same for the core's text row.
- **Pass:** upper end of the bars + upper end of the core's text row (0 when negative) at most +3 % of the base's own commit.
- **Above:** the lower end of the bars is above +3 %.
- **Everything else is NOT DECIDED.** Then once, for that variant only: 20 further comparison pairs with 20 control pairs of their own, on one boot in one window. The answer comes from all 40 comparison pairs together, with the same limits. Both controls must be valid by themselves.
- **After that:** pass, above, or "not decided, goes to Audit" as it is. No third run. The script refuses one.
- A run that is not valid is reported as that. It is not repeated without Audit's word.
- Each raw file is written once and never over an old one.
- **Our own processes (rule of Audit, 25 December):** directly before the first pair of each window, after the simulator is up, the script runs the shared check `benchmarks/host-check/own.py` at `f7994ea38e3aeb83d0cdfb89791d68484e000f24`. A process of ours that is not on its list: that window measures nothing and the job stops.
- **A window kept after a stop** counts only with its own complete control: all 40 + 40 pairs of the core rows, or all 20 comparison and 20 control pairs of a variant with the same boot at its start and end, and that control valid. A window without that gives no numbers.
- **Cleaning job of the machine:** it runs every 30 minutes and is left alone. The row's own script reads one thing, the change time of its log, before the start and between two pairs (`benchmarks/host-check/cleaned.py`). When it has changed, that is written beside the pair. No pair is dropped for it, and it can only turn a verdict into "cannot answer". A part that fits between two runs begins just after one, when the time of the job allows it. That wait lasts 35 minutes at most, then the part starts anyway and says so. If the time cannot be read, the row prints "not known" and does not wait.
  Limits: the time says when the job last wrote its log, not when it began, so "just after" means after its last line. It is not read after the last pair, so a run beside that pair is not marked.
  - In this row: `cleaned.py` at `fdabec19aaa4e1575b3588724964b9e798ee7da3`. A part is a window plus 4 minutes: variant 23, core rows 9.
- **What runs beside the row (rule of Audit, 25 December):** the shared code at `cb7317ecc75cc1c9d279cf9e4707ad26d4e7b2f9`, folder `benchmarks/text-mount/`. `beside.mjs` looks once before the first pair of a window and once after each pair, never inside one. It sees our new processes and the turns of the lanes.
  - Ours without load, or a program that nobody knows: marks its pair, and a program also the next one. The pair stays.
  - Ours with load (a build, a test, an install, a bundle, one more device): void. If no lane of ours ran the build, Audit decides first.
  - A look that failed: "cannot answer".
  - A mark of the cleaning job counts like the others.
- **The verdict is made twice, before anybody sees a number,** by the shared `twice.py`: with all pairs and without the marked ones. The same answer: it holds, and the numbers of all pairs are reported. Another answer, or more than 15 % of the pairs marked: "cannot answer", to Audit, and no number is shown.
  - In this row: a variant's verdict needs the pairs of the core rows and of its own windows. The 15 %, the load and the failed look are judged for each of these windows by itself, which is stricter than for all together. One closed window closes each variant that needs it; a closed core window closes all three.
  - The scripts that measure print no time, also not in the short try before the row. Only `judge.py` prints numbers.
  - "Cannot answer" and void are no NOT DECIDED: they get no further pairs. Without Audit's word nothing is measured again.
- **Order of a window:** bench slot, `cleaned.py wait`, the quiet file, start of the simulator (not for the core rows), our own processes, the first look, the first pair.
- **The lists of the lanes and of the known programs stay on the machine.** Without both the row does not start. The sha256 of the list of programs stands beside the result.
- **Load:** each run in the raw files has its own time and load. The script also prints each rise of the load by 1 or more between two runs.

Calculation: `scratch/power.py`, `scratch/power2.py`, from `fd456b059`.

sha256 of the scripts: page.py d12f90bdd679d537cdafbcf5a7c2215674cb134e63cfc2ae09ee366bb249f296, core.py db77f3d152a4fd7b253fc30e6efc3f6be0fa358d1c9e4a85db08ccccada7785b, judge.py dbace6ca3b7e6529d7ab249faf3d311c2d3e4923f51d1109e4ae1eceaa3a3aed, watch.py a57ccda1dd6c5fb829230f94beb7d1fadc3d1cd84922ec6612375a9717df5815, loads.py 32a10e2e925f42716f23c0fee7d659cef09e69a635c6edd630edf5bc764db287, run.sh ec170ecb28304c641034e7ed092af92aaad387dfc84d65cf7a2aec53cb34f20a, quiet.sh 5c88e84337c87860efef36698c1498232b67a1c7aeebd3ecf7b4599437cb6f22
