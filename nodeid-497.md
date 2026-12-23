# #497: every place that keeps or passes a node ID or a node address

Read at `e921b2ed9` (source only, nothing run for this list). Result: **no place is wrong on 32 bit.**

There are two different numbers, and they are never compared with each other on Android:

| | Node ID | Node key |
|---|---|---|
| What | slot (lower 32 bits) and generation (upper 32 bits) of the layout tree | address of the `Node`, masked to 48 bits |
| Made in | `bake-core/src/layout.rs:32-38` | `node_event_key`, `node_key_from_ptr`, `dump_ptr` |
| Used for | handlers, events from the host, scroll, lists, paint links | JS lookup (`byKey`), view commands, focus after a commit, layout dump, accessibility |
| Size | 64 bits on every target | the pointer; always fits 32 bits in a 32-bit process |
| Wrong on 32 bit if | stored in `usize`, `size_t`, `Int` or a pointer: the generation is lost | converted through a signed 32-bit number: an address above 2 GB turns negative |

Paths: `R` = `native/rust/crates`, `K` = `native/android/bakenative/src/main/kotlin/com/bakenative`, `U` = `native/uikit/Sources`.

## Node ID

| Place | Type | Why it is right on 32 bit |
|---|---|---|
| `R/bake-host/src/types.rs:92-104` | `NodeId(u64)`, private field | Size checked at compile time (`:94`); no conversion to a smaller number exists. Before this PR it was `NodeId(pub usize)`, and here the generation was lost |
| `R/bake-core/src/layout.rs:29-38` | `taffy::NodeId` to and from `NodeId` | taffy's own ID is a `u64`; both directions go through `u64`. taffy also has `From<NodeId> for usize`; a search for such a conversion of `layout_id` found none |
| `R/bake-core/src/node.rs:128` | `layout_id: taffy::NodeId` | `u64` inside |
| `R/bake-core/src/host_compat.rs:71-80` | `NodeId` | Native hosts: the ID as above. Old C table only: it holds an address, see "Node key" |
| `R/bake-core/src/doc/properties.rs:17-27` | `u64` | `node_by_id` compares all 64 bits, so an expired ID finds nothing |
| `R/bake-core/src/doc/display_list.rs:37,45` and `:143,145` | `[u32; 2]` | Both halves are written |
| `R/bake-host/src/paint.rs:26,35`, `paint.h:6,15` | `[u32; 2]`, `uint32_t node_id[2]` | Offset checked at compile time in Rust and in C |
| `R/bake-host/src/config.rs:101`, `c_vtable.rs:102,359` | `NodeId` by value | `repr(transparent)` over `u64`, so it is a `uint64_t` in C |
| `native/rust/apple/Sources/CBakeNativeRust/include/bake_native_host.h:198` | `uint64_t node_id` | Was a pointer-sized number before this PR. This is the C API change of the PR |
| `bake_native_host.h:224`, `R/bake-abi/src/native_host.rs:83` | `uint64_t` / `u64` | Same width on both sides |
| `R/bake-abi/src/native_host_effects.rs:192` | `(u64, usize)` | ID as `u64`; the `usize` is the view pointer |
| `U/BakeNativeUIKitHost.swift:48,201`, `U/BakeUIKitHost.swift:91`, `U/BakeUIKitHostMount.swift:190`, `U/BakeUIKitHostA11y.swift:141`, `U/BakeRootEngineSetup.swift:260`, `U/Host/BakeHostControls.swift:104` | `UInt64` | Same width as the header. Apple targets are 64 bit, so the value does not change there |
| `R/bake-host-android/src/batch/wire.rs:45-47`, `wire_ops.rs:182-186` | two `i32` | `as i32` keeps the bits; both halves are written |
| `K/batch/BakeCommitBatchDecoder.kt:73-77,221-223` | `Long` | Both halves are masked with `0xffff_ffffL`, so a lower half with its top bit set does not change the upper one |
| `R/bake-host-android/src/batch/decode.rs:129-133,247` (test decoder) | `u64` | The ID uses `wide()`, not the pointer-sized `id()` |
| `K/batch/BakeCommitBatchApplier.kt:20`, `AndroidBatchRegistry.kt:332`, `K/BakeViewHost.kt:353` | `Long` | |
| `K/BakeViewHostEvents.kt:176-188`, `BakeWidgetHandlers.kt`, `BakeRootBindings.kt`, `BakeRootLifecycleAndDev.kt:177,197`, `BakeViewHostViews.kt:85,93,118,129`, `BakeViewHostContent.kt:284,289` | `Long`, called `nodePtr` | The name is old, the value is the ID. No `toInt()` on it |
| `K/BakeViewHostEvents.kt:182`, `BakeViewHostViews.kt:40` (`nodeViews`) | `Long and NODE_KEY_MASK` | Drops the upper 16 bits of the generation, the same on 64 bit. One slot has one live node, so two live nodes never share an entry |
| `K/BakeNativeRootView.kt:477,479,493-498` | `Long` in JNI | `jlong` is 64 bits on every ABI |
| `R/bake-host-android/src/host_jni/jni_events.rs:76,140`, `jni_geometry.rs:138,154,175,194,224,245`, `node_ops.rs:10` | `jlong`, then `as u64` | Every use goes through `node_by_id`. These functions were 64 bit before too; the ID they got back was already cut |
| `jni_events.rs:32-33` with `K/BakeNativeRootView.kt:146-149` | `(id << 1) \| changed` in a `jlong`, `ushr 1` | Only the top bit of the generation is lost, the same on 64 bit: it needs 2^31 reuses of one slot |
| `jni_events.rs:39-41,106`, `instance.rs:48` | `Option<u64>` | |
| `jni_events.rs:362,371,388`, `K/BakeViewHost.kt:379` (`onMotionEnd`) | `u64`, `as i64`, `Long` | `as i64` keeps all 64 bits |
| `R/bake-host-gpui/src/native_host.rs:59,480`, `host/image_sync.rs:163`, `host.rs:143` | `NodeId` / `u64` | Desktop, 64 bit only |

## Node key (address)

| Place | Type | Why it is right on 32 bit |
|---|---|---|
| `native/jsi/bake_jsi.h:33-36` | `uintptr_t`, then `double` | Unsigned before the conversion; 32 bits are exact in a `double` |
| `native/jsi/bake_jsi_dom.cpp:363,371`, `bake_jsi_bridge.cpp:129,146,269`, `bake_jsi.cpp:55,282`, `bake_jsi.h:62,152`, `bake_jsi_c.h:74`, `bake_jsi_c.cpp:124` | `double` | Same function on both sides, compared as equal numbers |
| `packages/core/src/signal/node-store.js:78-103`, `events.js:200,629,689`, `geometry.js:28` | JS number in a `Map` | No `\| 0` or `>>> 0` on it |
| `R/bake-host-android/src/host_jni/encode.rs:70-81` | `usize`, then `jlong` / `u64` / `f64` | `usize` first, so it is zero-extended. Test: `addresses_above_2_gb_survive_handles_and_node_keys` (`:383`) |
| `encode.rs:83-98`, `jsi_bridge.rs:341-357,390`, `jni_views.rs:359-367` | `f64` / `u64` / `jlong` | The live tree is searched for the key; the number is never used as an address |
| every `handle as usize as *mut AndroidDirectInstance` in `host_jni/` | `jlong` | Made by `handle_from_ptr` from an address, so the lower 32 bits are the whole address |
| `R/bake-core/src/doc.rs:560`, `doc/layout_dump.rs:278-311` | `usize`, then `i64` | `p as u64 as i64` zero-extends. Test: `dump_pointers_are_signed_64_bit_integers` has a 32-bit case |
| `K/BakeRootGeometryLogic.kt:25-26`, `BakeNativeRootView.kt:531` | `Long` | Reads that number back |
| `R/bake-core/src/a11y/snapshot.rs:330` | `usize`, then `u64` | Zero-extended |
| `R/bake-core/src/host_compat.rs:75,215`, `R/bake-core/include/bake_core.h:293` | address inside a `NodeId`, then `bake_node *` | Old C table: the number was an address, so the way back to `usize` loses nothing |
| `U/BakeStorageAndStreamLogic.swift:345-349`, `BakeUIKitHostModules.swift:16-20`, `BakeRootManifestLogic.swift:306-307`, `R/bake-abi/src/native_host_query.rs:315-345` | `UInt`, `uintptr_t` | An address in a pointer-sized number; Apple is 64 bit |
| `R/bake-wasm/src/session.rs:27,140-146`, `inspector.rs:20-46`, `paint.rs:406`, `lib.rs:146` | `u32` | wasm is 32 bit. This `node_id` is neither of the two: a counter from 1 per frame, with a map to the address |
| `packages/core/src/views/generated/VideoView*.h` | `int64_t` | Takes the node key from a `double` |

## View ID (looks similar in the batch, is not a node ID)

`AndroidViewId(usize)` (`R/bake-host-android/src/batch/bridge.rs:14`) is a small number that the host counts itself.
It is written with `wide()` too and read as `Long` in Kotlin. On 32 bit it needs 32 bits only.
The paint link writes it as two `u32` (`display_list.rs:38,51`) and Kotlin reads both (`BakePaintApplier.kt:85-86`).

## What this list does not prove

It is a reading of the source. The 32-bit test program covers events, scroll, lists and sizes through `node_ops.rs`;
no app has run on `armeabi-v7a`. `BakeViewHost.invokeViewCommand` (`K/BakeViewHost.kt:389`), which looks a node up in
`nodeViews`, has no caller in the repository.
