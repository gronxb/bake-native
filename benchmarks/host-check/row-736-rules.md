# Rules of the timed row of #736

Written 2026-12-25 13:28:09 KST, before any run at the merged head. No number of that head exists. Final: Audit said yes to sha256 `21cb50f5622815ffcc66f1b01b7d91f81586e99aa7a6ec360a5ed81f3cdc2a1e` on 25 December; and to `ee69c280d7a50d1e1df6b2406a7f3ff7564e75bb966e77695805c5dbc085df6c` with two additions. Those are the last two rules below; pairs, limits and the calculation did not change.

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
- **The owner's cleaning job (name left out here, every 30 minutes) is left alone.** Each run in the raw files has its time and the load. The script reads the job's counter and the time of its log directly before the first pair and after the last, never between, and prints each start inside the window beside its pair with the load. No pair is dropped for it. When less than the window's length and 4 minutes (variant 23, core rows 9) is left before the job's next start, the window begins just after that start.

Calculation: `scratch/power.py`, `scratch/power2.py`, from `fd456b059`.

sha256 of the scripts: page.py b3701d5197f022badbb6e6cfce3722d9e52d51e83a9f43f6b4f0e20f96445ca4, run.sh d651db135f9d41fa6cf36bc2e58d96b8ae80c3900210c2833916e9f5cd7e6548, core.py fbe412cb13313ee63e9c4b48678fb589b3d5ea5fb087a2d570a3d00bdb9c50d5, quiet.sh 5c88e84337c87860efef36698c1498232b67a1c7aeebd3ecf7b4599437cb6f22, hu.py dd98fb84b76608f628a634fb98f9729d0ff8e45553f8c46cc5c94e811b734a09
