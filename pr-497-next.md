## What and why

> **Open before the merge:** the Swift host must compile and its tests must run on a Mac, because the node ID fix changes the C header and Swift types.
>
> **Open before #489 is closed:** an app with Hermes must run on `armeabi-v7a`. That has not happened on any device yet.

Part of #489. An app that ships `arm64-v8a` and `armeabi-v7a` cannot embed the Android runtime today, because it is only built for 64-bit. This PR adds `armeabi-v7a` to the native build and to the packaging, from Android 9 (API 28).

- **One ABI list.** `packages/codegen/src/link/android-abis.ts` holds the names each tool uses for an ABI and the native API level. The AAR build, the Hermes script, `build-rust.sh`, the CLI, the generated CMake file and the notices read it. A test compares the files that cannot import it.
- **AAR.** `build.ts` builds all three ABIs and checks the ELF class, machine and API level of each library.
- **Node IDs.** A node ID keeps all 64 bits in a 32-bit process, see below.
- **API level.** The Rust core, the bridge and the final link go from API 29 to 28. Kotlin and Gradle `minSdk` do not change here.
- **CLI.** `--abi armeabi-v7a` is accepted. The defaults do not change.
- **Intl.** The script that packs the FormatJS library for Android left `armeabi-v7a` out; it now includes it. No FormatJS package is on npm yet, for any platform (#505), and this PR publishes nothing. A host that compiles the generated Android module stops when CMake configures if its FormatJS SDK has no library for an ABI, with a clear message.
- **CI.** A new `Android ABIs` workflow builds the AAR for both phone ABIs, fails if one is missing, prints the library sizes and compares `arm64-v8a` with the base branch (limit 3%). A second, small workflow proves the 32-bit struct sizes with `cargo check`, also when only `bake-host` or `bake-abi` changes. A third one, `Android armv7 tests`, runs the tests of eight Rust crates as 32-bit ARM programs in user-mode QEMU. None of them is a required check. The `Android ABIs` workflow has a read-only token, no secrets and publishes nothing.

### Results

From the `Android ABIs` run at `46fc45e69`. Later commits change exports, docs, tests and the workflow, not the library.

| ABI | `libbakenative.so` | gzip | Change against `main` |
|---|---|---|---|
| `arm64-v8a` | 11,137,688 bytes | 5,156,967 | 0.00% |
| `armeabi-v7a` | 8,247,664 bytes | 4,741,808 | new |

`readelf` shows ELF32 ARM for `armeabi-v7a`, API 28 for both, and only `liblog`, `libandroid`, `libm`, `libdl` and `libc` as dependencies.

### `arm64-v8a` does not change

Commit `83c36da3d`, compared with `main` at `31b367050`:

- **Function by function.** 9,669 functions compared from the two Rust archives, 0 differ. 100 of the names belong to JNI code.
- **Whole library.** `libbakenative.so` was built from both commits in one source tree with one Hermes archive, `main` at API 29 and this branch at API 28. The files are 22,458,168 bytes each (not stripped) and differ in **four bytes**. One is the minimum API number in the Android note, 29 and 28. Three are source line numbers for panic messages, because the fix adds lines to `layout.rs` and `properties.rs`.
- **Control.** The same comparison finds the changed function in two small programs that differ only in one signed and one unsigned pointer cast.
- **Heap bytes per commit.** The Rust commit path without JNI and Kotlin requests the same number of bytes on `main` and here, on an arm64 phone: mount 3,259,056, one width of 512 boxes 135,208, opacity 0, text in a fixed box 22, transform 0. For a scroll offset there is no byte count yet: the row stopped at its own guard on the phone. It has 400 repeats now and passes the guard in QEMU; its first phone run comes with #498.
- **Core tests.** The same 82 test programs, built for arm64 and run in QEMU: 1,186 tests, 0 failed. One of them exists only for 64-bit.

The machine code is the same, so no timing comparison was needed.

For later timing work, the timing program of `main` was run against itself on an arm64 phone, 30 alternating pairs. This shows the noise, not a result of this PR:

| Row | Median difference | 95% range |
|---|---|---|
| mount 512 | -0.48% | -1.51% to +0.93% |
| width, 1 of 512 | -0.13% | -1.23% to +1.39% |
| opacity 512 | +0.47% | -0.48% to +1.11% |
| text in a fixed box | 0.00% | -0.59% to +0.59% |
| transform | 0.00% | -0.56% to 0.00% |

The output is complete (150 rows per file, all finite), but it carries no run numbers, so the pairing of the runs cannot be proven afterwards. The decision rests on the identical arm64 functions, not on this table. The start temperature was not recorded; it was 32.1 °C at the end.

### First run in 32-bit mode

The tests of eight Rust crates were built as static 32-bit programs and run on an arm64 phone whose kernel accepts 32-bit code, and in QEMU. The first run found a bug that would have broken presses, scroll positions and list rows: `NodeId` was a `usize`, so a 32-bit process lost the upper half of a 64-bit node ID (the generation) and the lookup found nothing.

**Fix.** `NodeId` holds 64 bits on every target, with a compile-time check. Its field is private, nothing converts it to a smaller integer, and `layout.rs` has the only two conversions between it and a layout ID. The C header and the Swift host use 64-bit types too.

**New tests.** Press, scroll offset, scroll limit and list row each read the ID from the raw batch, as Kotlin does, after the slot of the node was used again. As 32-bit programs all four fail before the fix, each in its own path, and pass after it.

| 32-bit run | Programs | Tests | Failed |
|---|---|---|---|
| Phone, before the fix | 82 | 1,181 | 2 |
| Phone, `83c36da3d` | 82 | 1,185 | **0** |
| QEMU 10.2.1, `83c36da3d` | 82 | 1,185 | **0** |

**Corrected tests.** Five tests, in six places, accepted the bug on 32-bit. They now expect the same on every target:

| Place | Before, in a 32-bit process | Now |
|---|---|---|
| `batch/tests.rs:36` | the sent ID is cut to its lower 32 bits | the sent ID is `0x12345678_90abcdef` |
| `batch/tests.rs:60` | the upper word in the batch is 0 | the upper word is `0x12345678` |
| `core_tests.rs:2448` | the root's ID, cut to 32 bits | the root's full ID |
| `layout_dump_transform.rs:158` | the list's ID, cut to 32 bits | the list's full ID |
| `native_host_oracles.rs:308` | the loaded node's ID, cut to 32 bits | the loaded node's full ID |
| `unit_tests.rs:84` | `NodeId` has the size of `usize`, 4 bytes | `NodeId` has 8 bytes |

The second failure of the first run, `dump_pointers_are_signed_64_bit_integers`, was only a test that used a 64-bit address as its example. It now has an address above 2 GB for 32-bit.

Hermes, JNI and an app have not run in 32-bit mode.

### Not proven here

- The full FormatJS workflow is not proven. It fails in the Windows library, on `main` too (#508). An Android-only run of the script produced all three libraries, `armeabi-v7a` as ELF32 ARM. They were not linked into an app or run.
- In apps built by the CLI, the FormatJS library is missing on every ABI. A built APK with local copies of the packages shows it (#505); this PR does not fix it.
- The `Android armv7 tests` workflow has not run on GitHub yet. It uses the same build flags as the runs above, on Linux and with the QEMU version of the runner.
- **Nothing here proves that an app runs on a 32-bit phone.** Hermes, Kotlin, JNI, views, the keyboard and a packaged 32-bit app are not tested on a device.
- Three places cast a JS length to `size_t` without a range check, which matters more on 32-bit. That fix and the 32-bit Hermes heap limit come in a second PR.

## How it was tested

- Unit tests for the ABI list, the AAR report, the ELF checks, the CLI ABI option and the notices pass locally.
- The 32-bit struct sizes are constants that the `layout` job checks. `addresses_above_2_gb_survive_handles_and_node_keys` is a new Rust test. Both pass in the 32-bit run above.
- The native builds run in the `Android ABIs` workflow of this PR.
- `native-link.test.ts` in full on Windows: 42 passed, 4 failed, 1 skipped. The same four are red on `main` too; no CI job runs this file (#487).
- The docs pass `tools/doc-page.ts`. Three separate reviews each found problems. They are fixed, but the last fixes were not reviewed again.

- [ ] `pnpm check` (or `pnpm check:quick`) passes: not run in full
- [x] Tests added or updated
- [x] Docs updated if behavior or an API changed

🤖 Generated with [Claude Code](https://claude.com/claude-code)

