# Vendored taffy 0.17.0 (BakeNative)

The [crates.io archive](https://static.crates.io/crates/taffy/taffy-0.17.0.crate)
has SHA-256 `53d148f24fdaab91dc43a46c92c0f7e5723ed36d5a6b1f3c7bda93203420a574`
in the [registry index](https://index.crates.io/ta/ff/taffy).
Its source revision is [c74da34](https://github.com/DioxusLabs/taffy/commit/c74da34971bf2dceb597dedb937e7dbbf83a96dc).
Both manifests and the crate lockfile match the archive. Keep the separate MIT
[LICENSE](LICENSE) alongside them because the archive omits it.
The workspace patches crates.io to this directory and `bake-core` pins exactly 0.17.0.

## Review against the archive

Compare the unpacked `src` tree with this one using `git diff --no-index -w`.
The numbers refer to [the patch history](BAKE-PATCHES.md).

- 1 and 20. Definite available space still takes the line length for a single row.
  Keep the fit-content clamp and definite item contributions until upstream #1298 covers both.
  The extracted intrinsic calculation uses 0.17.0's grow-factor and min/max rules.
- 6. The upstream tree still passes distinct intrinsic height constraints to layout.
  Keep coalescing until #1407 lands, even if #1298 lands first.
- 2, 3, 4, 15 and 17. The host needs work counters, written nodes, inline layout,
  dirty propagation through inline placements and baseline overrides. Upstream lacks these hooks.
- 5 and 7. Upstream does not propagate block last baselines or align last-baseline groups.
  Grid lanes use the same local item fields and two-sided baseline shim as grid.
- 8, 13 and 19. Use upstream LeafSizing for preferred and used sizes, including its
  clamped ratio floor. Keep ContentSize transfer, auto-only minimum transfer and
  LayoutUnit precision. Flex item generation still transfers before constraining the cross axis.
- 9 and 14. Percentage products still use raw floats and BakeNative needs public LayoutUnit conversion.
  The device scale from 12 stays removed.
- 10 and 16. The upstream calc callback does not implement BakeNative's packed linear values
  or its handles for non-linear expressions.
- 11. Grid area resolution changed, but transformed containing blocks and viewport positioning
  still need the host's out-of-flow rules.
- 18. Upstream line collection does not support forced breaks in inline rows.
- 21. Upstream block layout still allocates item lists per pass.
- 22. The new short circuit and hypothetical stretch-fit floor do not floor the final
  stretched size used for alignment. Keep the padding and border floor there.
