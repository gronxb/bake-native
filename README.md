# 5,184 pages with a container query, against Chromium 159

1,664 cards (pages 2000000 to 2001663) and 3,520 containers that are inline, or change to or from it (2001664 to 2005183).

Run for a commit, and for its parent (`<name>` is `head` or `parent`), on Linux:

```sh
cp rv_seq.rs <repository>/native/rust/crates/bake-core/tests/
cd <repository>/native/rust
RV_MODE=web RV_TAIL=1 RV_FROM=2000000 RV_SEEDS=5184 RV_OUT=$PWD/<name>.jsonl \
  cargo test --locked --profile unit-perf -p bake-core --features url-ffi --test rv_seq -- --exact rv_seq
```

`RV_FROM` and `RV_SEEDS` split the pages for parallel runs. Join the files with `cat`. Then, with Node 24:

```sh
node compare.mjs head.jsonl parent.jsonl
```

Exit 1 when a text is right at the parent and wrong at the commit. Each such text is printed.

| Commit | Parent | Cards, first screen | Inline, first screen | After the commits | Last line |
|---|---|---|---|---|---|
| `c008801c` | `0c8de7a5` | 16 | 358 | 0 | `RIGHT -> WRONG 374` |
| `0c8de7a5` | itself | 0 | 0 | 0 | `RIGHT -> WRONG 0` |

- `pages.txt`: each page in words. `pages.jsonl.gz`: its HTML, CSS and size. `answers.jsonl.gz`: Chromium's answer for each text.
- `wrong-at-c008801c.txt`: the 374 texts, each on its own page.
- `chrome.mjs`: makes the answers again. Not needed for a comparison.
- "Chromium keeps the old result here": the answer is the one of a page opened new. A page changed in Chromium gives another one. These texts are a limit, not a fault.
- Many texts are wrong on both commits. Part of it is this test: it gives no font metrics, so one text with a `line-height` counts as one line. Do not fix the product for `lines` from here.
