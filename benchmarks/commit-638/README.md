# The cost of #638 in a commit

Compares `6fbd563e2` (`old.hbc`) with `0ebdc8359` (`new.hbc`) and with `3e2b4c32d` (`pair.hbc`, one `enter` and
`leave` for a batch) in Hermes, on the core and the native host of a device. All sides run in the same host build, so only the JavaScript of `packages/core` differs. No renderer runs: its work
would hide a part of the cost.

```sh
node benchmarks/commit-638/run.mjs prepare ios <simulator id>        # or: prepare android <serial> [abi]
node benchmarks/commit-638/run.mjs run ios <simulator id>            # or: run android <serial>
```

`run` does 40 rounds of old, new, pair and old again. Each value comes from a new process, and the order rotates. It writes
the median of each process, then the paired differences with their 95 % range. The limit of 3 % holds for the rows
`commit`, `text` and `press-commit`. If old against old is wider than the limit, the answer is "cannot answer".
