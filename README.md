# Review cases for #1733 (head a95b7972a0b1, parent 92b7b56feecc)

Read `findings.md` first. This branch holds no product code and is not to be merged.

| File | What it is |
| --- | --- |
| `job/probe/fix.rs.txt`, `fix2.rs.txt` | The repair that the review measured on a copy. An experiment: take the idea, write it properly |
| `w/mini.json` | The 776 hand-made pages |
| `w/gen2.mjs` | Makes `mini.json` and the 4,000 random pages `aim.json` (seed 17330777). Made again, both files are equal byte for byte |
| `w/gen.mjs` | Makes `rnd`, `page`, `span` (seeds 17330101, 17330102, 17330103), `dir` and `author`. It reads the repository at `../tree` |
| `w/chromium-mini.json`, `chromium-aim.json` | The values of Chromium 159.0.8154.6 for the 4,776 pages |
| `w/chromium.mjs` | Asks Chromium; change the folder `/rv1733/` at its top. Needs Liberation Mono |
| `w/p2642.json` | The page of section 2 |
| `w/bad-run2-k.json` | Right -> wrong rows of the large sets, with page and cause |
| `job/probe/rv1733.rs` | The probe of the core: an integration test of bake-core |
| `job/probe/prepare.mjs` | Puts the probes into a checkout. Each patch must fit exactly once and says so if not |
| `job/probe/wrong.mjs`, `prepare.mjs` | The 33 wrong changes |
| `job/review.yml.txt` | The order of all steps on Linux, as text so that it starts nothing |

Other files that `findings.md` names were left out: they are made by these scripts.

## Run the 4,776 pages

1. In `w/`: `node gen2.mjs`. Copy `mini.json` and `aim.json` to `job/probe/`.
2. Put the same probe into two checkouts, `head` and `parent`: `node job/probe/prepare.mjs <checkout> probe` (on Linux first `linux`; for the parent also `graft <head checkout>`, see the yml).
3. In `native/rust` of each: `cargo test -p bake-core --features url-ffi --test rv1733 --no-run`, then for `F=mini` and `F=aim`, `WIN=` and `WIN=1`:
   `RV_P=<job/probe> RV_OUT=<out> SIDE=head F=mini WIN= <test program> dump` (`SIDE=parent` for the parent).
4. Link `tree/` beside `w/` to the head checkout. In `w/`: `FILES="mini aim" node compare.mjs <out>`, then `node groups.mjs bad.json` (causes) and `node consist.mjs bad-k.json <out>` (does the value fit the core's own boxes).

In the line `SUM`, right -> wrong is `clean + ownOnly + elsewhere`. `clean`: the own rectangle and all around it are at Chromium's place. `ownOnly`: only the own one. `elsewhere`: the own one is not. Your measure, "0 where our rectangle is right", is `clean + ownOnly = 0`. `compare.mjs <out> swap` is the wrong control and must find many.
