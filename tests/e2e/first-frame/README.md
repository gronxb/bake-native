# Tap → first frame

`first-frame.e2e.ts` (`pipeline.first-frame.config.ts`, a measurement pipeline) taps a catalog row and reads the device's own
screen recording (`app.startRecording`: simctl on iOS, screenrecord on Android), not the app's
report. **The current numbers are from iOS simulators only.** The macOS results are old (#652), and Android waits for
[#665](https://github.com/gronxb/bake-native/issues/665).

`@bake-native/testing/first-frame` (`analyzeFirstFrame`, ffmpeg) finds in it:

- **tap**: the first frame after 400 ms (the test taps at 600 ms) that differs from the list at
  400 ms: the row's highlight. It is looked for down to the bottom edge, where the tapped row can
  stand. When the first changed frame is already the new screen or a blank one, the start was not
  seen: the analyzer gives no time and the run fails as "start not seen". The macOS list has no
  highlight, so 0 ms is normal there (`tapShows: false`);
- **blank frames**: frames after the tap whose content area (below the bars, above the home
  indicator) is flat (98.5 % of it within 8 gray levels of one level): white, or the page's
  background before its first frame;
- **content**: the first frame after the tap that is not blank and differs from the list in 15 %
  of the content area, with its changes spread over at least 60 % of the area's height. The tapped
  row's highlight is a band (14 to 47 % of the height on a folded iPhone Duo, where it covers 15 to
  29 % of the area); counted as content, it and the blank frames after it read as frames of
  another screen (`jumpFrames`), which no recording showed.

The screen is pushed without the slide (`-BakeE2ENoTransitions 1`), so a frame shows one screen
whole. Each test runs `FIRST_FRAME_REPEAT` (10) fresh launches; `cold` is the first open
after a launch, `cached` opens the screen once in an earlier launch. There is no frame cache in this repository, so both
draw the bundle's `frame.baked`; the name `cached` is from a version that had one. The hosts start Hermes after the baked frame commits.
The gate A/B measurements below describe the earlier worker-thread runtime.

## macOS

`mac.e2e.ts` (target `macos` in the same config) runs both checks on macOS: FirstFrameMac
(`first-frame/mac`) shows a catalog list in a window, the test starts the window's recording,
and 600 ms in `macHost.open()` sends the click (SIGUSR1: the example's screen replaces the list,
no transition). The recording is bakeMac's (`@bake-native/testing` `mac-capture.ts`,
`tools/bake-mac` `bake-mac-capture`): ScreenCaptureKit, the window server's pixels of that window.
It needs screen recording permission for the process the run starts from; without it the
recorder exits with the reason and the test fails. The macOS host keeps no frame cache, so every
open is `cold` (the bundle's own `frame.baked`). The list is mid gray so that a light screen and a
white blank frame both read as a change; the window's title bar is outside the content area.

```sh
node tests/e2e/first-frame/build.ts --target mac          # bundles (900x700, baked) + FirstFrameMac
pnpm --filter @bake-native/e2e-tests exec e2e run --config pipeline.first-frame.config.ts --target macos
```

These results are from a test host that is no longer in the repository
([#652](https://github.com/gronxb/bake-native/issues/652)), so they say nothing about today's
macOS host.

MacBook Air (2x), macOS 27.2.1, Debug host, 1-minute load 8 to 12, `FIRST_FRAME_REPEAT=3`: every
example (showcase, norrow, shadcn, pretext, padded) no blank frame, click → content 0 ms (the
screen is in the first frame that changed); stale snapshot: no run with another screen first.
With `FIRST_FRAME_PAIRING=off` (the pair checked at adoption only) 3 of 3 runs showed build A's
screen first (2 to 3 frames), which the check catches.

## Pass

- no blank frame in any run;
- tap → the screen's first frame (its snapshot) within `FIRST_FRAME_BUDGET_MS`, **500 ms**.

The time until JS took the screen over (hydrated, interactive) is not a pixel event, so it is
recorded, not judged: brownfield's OpenTrace (`-BakeOpenTrace <example>`) reports `interactive`
next to `firstFrameCommitted`.

<a id="old-recorder"></a>

> **Numbers from the old recorder are not reliable:** it could miss the start of the tap when the row
> was at the bottom, and the row's position was not noted. This is about the iOS times below that were
> read from a recording. That version ignored the lowest 5 % of the screen; a tap there read as a false
> 0 ms or came out too short. No videos are linked and most single runs are not listed, so they cannot
> be checked. Blank-frame counts and OpenTrace times are not affected. New recordings are an open point
> of [#596](https://github.com/gronxb/bake-native/issues/596).

## Why 500 ms

**The times in the next table are not reliable** ([old recorder](#old-recorder)).

iOS simulator (iPhone 17 Pro, iOS 26.4, Debug app, M-series Mac at a 1-minute load of 5 to 15),
3 runs per cell, tap → content ms, p50 / max:

| example | cold, gate on | cold, gate off | cached, gate on | cached, gate off |
| --- | --- | --- | --- | --- |
| showcase | 83 / 83 | 67 / 67 | 67 / 83 | 83 / 117 |
| norrow | 67 / 100 | 67 / 67 | 67 / 83 | 50 / 67 |
| shadcn | 83 / 1033* | 50 / 50 | 50 / 67 | 67 / 1033* |
| pretext | 283 / 350 | 317 / 417 | 317 / 1083* | 250 / 267 |
| padded showcase, 10.1 MB app.hbc | 0 / 83 | 67 / 83 | 83 / 1133* | 0 / 100 |

No run had a blank frame. \* Runs near 1 s took the tap from a change before it (a frame of the
list that moved early in the recording, e.g. run 3 of padded/cached: "tap" at frame 6); the
analyzer now takes its reference at 400 ms (`afterMs`), which these runs predate. The 0 ms values
are not reliable: the new screen was the first changed frame, so the start was not seen. Such a
run fails now.

**These conclusions rest on that table, so they are not reliable either.** It was concluded that every
screen but pretext shows its content within 120 ms of the tap, and that pretext needs 250 to
420 ms: its first screen has its header and an empty body (its text is laid out by JS, which the
snapshot does not contain), so "content" is when the body text appears. The 500 ms limit was
chosen to keep that inside with room for a loaded machine. It stays the limit until the new
recordings confirm or change it.

### Throttled (`FIRST_FRAME_THROTTLE=1`)

**The times in the next table are not reliable** ([old recorder](#old-recorder)).

The simulator runs on the Mac's fast cores, so `FIRST_FRAME_THROTTLE=1` puts the app's process
(only it, found by this simulator's path) in the background policy (`taskpolicy -b`: throttled
CPU and I/O) just before the tap. With `pnpm check --full` running beside it (1-minute load 7 to
85), cold, tap → content ms p50 / max:

| example | round | gate on | gate off |
| --- | --- | --- | --- |
| showcase | 1 (3 runs) | 667 / 700 | 183 / 200 |
| showcase | 2 (4 runs) | 250 / 267 | 217 / 250 |
| pretext | 1 (3 runs) | 733 / 933 | 1317 / 1583 |
| pretext | 2 (4 runs) | 1150 / 1167 | 633 / 683 |
| padded showcase | 1 (3 runs) | 217 / 317 | 200 / 233 |

Still no blank frame in any run, gate on or off. The gate's effect is within the run-to-run
spread here (the two rounds disagree). Pretext's "content" is its JS-laid body, which comes after
JS runs, so the gate (JS after the first frame) can only delay it; its first frame (header,
empty body) is not what the time measures. A white first frame did not reproduce on the
simulator, throttled or not: runs on real devices have to decide the gate, and there are none yet.

The slowest open seen was the first Octane screen after the app was installed: 265 ms from the
frame lookup to the root launch and 525 ms drawing the first screen, all on main before the push
(brownfield OpenTrace, `-BakeOpenTrace pretext -BakeOpenTraceWarmup 0`); every later open,
including the first open of later processes, took 55 to 120 ms to present. It is a one-time cost
of a cold install, not of pretext.

### First open after an install (`installed`, `FIRST_FRAME_APP`)

Right after an install, the first Octane screen used to stall its push on main. Brownfield
OpenTrace, `-BakeOpenTraceWarmup 0 -BakeOpenTracePrewarm 0`, the app installed again before each
open, ms from the row's selection:

| step (main, before the push) | before | after |
| --- | --- | --- |
| native control sizes (`UIKitControlMetrics`: real UIKit controls, kept in UserDefaults after the first time) | 79 to 95 | 1 |
| pretext's `.tab.on` box-shadow bitmap (Core Image context + Gaussian kernel, built at first use) | 236 to 322 | 20 |
| first frame presented, showcase | 196 to 235 | 110 to 124 |
| first frame presented, pretext | 387 to 510 | 125 to 134 |

Both moved off the tap: `BakeNativePrewarm.process` (run by the first `BakeNativeBundle.prewarm` too)
builds Core Image's blur, CoreText and the rasterizer's paths, the bundle's files, fonts and CSS
font families on a background thread, and the UIKit `process(bundles:in:)` measures the control
sizes at the main run loop's next turn, at app start. Every later open took 55 to 120 ms before
and after. The same in this test, from the recording (`installed`, 3 runs each).
**The times in the next table are not reliable** ([old recorder](#old-recorder)).

| example | warm-up on | warm-up off (`FIRST_FRAME_WARMUP=off`) |
| --- | --- | --- |
| pretext | 67 / 83 | 283 / 300 |
| showcase | 67 / 67 | 67 / 67 |

(showcase: the catalog's prewarm of its visible row already measured the control sizes before
the tap.)

### The gate, interleaved (`FIRST_FRAME_GATE=both`, throttled)

Runs alternating the gate on and off, so both see the same load, cold, throttled; tap → first
frame ms. The times are **not reliable** ([old recorder](#old-recorder)); the 0 ms run is a false one:

| example | gate on | gate off |
| --- | --- | --- |
| showcase (round 1) | 300 317 333 | 200 233 333 |
| showcase (round 2) | 283 300 300 317 | 250 267 317 317 |
| pretext | 267 283 283 | 200 200 233 |
| padded showcase | 283 317 333 | 0 317 333 |

No blank frame. As far as these times can be used, the two showcase rounds disagree and the spreads
overlap: no gate effect shows on the simulator beyond its run-to-run spread. In the slow runs the list stays on screen (the tapped row
highlighted) until the screen comes in whole: the time is main's, before the push, not a late
snapshot.

**Android: not supported yet** ([#665](https://github.com/gronxb/bake-native/issues/665)). A tap on a
catalog row shows a faint highlight there or none, so the clock has no start. The Android build also lacks the two
rows of the stale-snapshot test. A run with `--target android` stops at once with that issue's number, and there are no
Android numbers from it.

## Where the bundle gate opens (iOS)

The gate opens as main starts creating the first screen's views (the snapshot's ops have arrived,
so the first frame is decided): app.hbc loads on the runtime thread while main builds them. Before,
it opened after the first frame's Core Animation commit (`-BakeBundleGate first-frame`, kept for
A/B). `FIRST_FRAME_GATE=both-first-frame` alternates the two in one run. iPhone Duo simulator,
5 runs each, interleaved. The times are **not reliable** ([old recorder](#old-recorder)):

| | blank runs | tap -> content p50 |
| --- | --- | --- |
| showcase / norrow / padded, cold and cached, gate at the ops | 0/30 | 83 ms each |
| the same, gate after the first frame | 0/30 | 83 to 100 ms |

(One run of 450 ms, gate at the ops: the first open after the install, run 1.) JS takes over
earlier, from brownfield OpenTrace (`-BakeOpenTraceGateAB 1`, 12 opens each, cached first screens,
no prewarm, ms from the row selection to adoption, p50 / p90):

| | gate after the first frame | gate at the ops |
| --- | --- | --- |
| norrow | 72 / 73 | 57 / 62 |
| showcase | 168 / 171 | 142 / 154 |
| stress-views | 1381 / 1395 | 1376 / 1391 |

In this measurement, stress-views mounted all 2,400 tiles on the first frame. That took 1.26 s
on the main thread with either gate, delaying the JS commit. The iOS example now mounts 100
tiles on the first frame and adds the rest during the fly-in.

## A snapshot of another build (`stale-snapshot.e2e.ts`)

An update that replaced app.hbc and not frame.baked (`build.ts` `stale`: build B's app.hbc opens on
Stats, build A's frame.baked shows Starter). The first screen compares app.hbc's identity (56 bytes)
with the `hbcHash` in frame.baked's header before it shows anything, keeps the result for adoption,
and refuses a snapshot of another app.hbc; the prewarm does the same in its file step. Then the
root mounts from JS, in every open: this repository has no frame cache
([native hosts](../../../docs/design/first-screen-locales/native-hosts.md)).

`stale-hbc` is build A's folder with only its code (app.hbc and chunks/) replaced by build B's. `build.ts`
makes both (`stale-fixture.ts`). The tests ask each open for only build B's screen and no blank frame.

A recording cannot tell a refused snapshot from a missing or broken one. So each open also proves the refusal
(`stale-proof.ts`): the app reports that the root read `frame.baked` and did not use it, the installed file
decodes in full, and it names build A's app.hbc instead of the one beside it. One more test opens build A, where the
same file (byte for byte) is adopted.

**iOS 26.4.1 simulator, Debug app with Hermes bytecode, December 2026.** Each open is a fresh launch:

| | frames of A's screen before B's | blank frames | tap -> content |
| --- | --- | --- | --- |
| `stale`, first test, 5 opens | 0 in each | 0 in each | 117, 117, 133, 117, 117 ms |
| `stale`, opens 1 to 6 | 0 in each | 0 in each | 133, 133, 133, 133, 117, 133 ms |
| `stale-hbc`, opens 1 to 6 | 0 in each | 0 in each | 133, 150, 150, 150, 117, 117 ms |

The list with the pressed row stays until build B's first screen is there. An older runtime showed 1 to 3 blank frames
here while JS mounted.

The check of the pair itself, measured with an older runtime from brownfield OpenTrace: 60 to 80 µs the first time
after an install, 21 to 28 µs after.

Before it ships, `bake release check <bundle folder> --against <package>` refuses both folders (a
file whose SHA-256 is not the one manifest.json records, a frame.baked baked from another app.hbc).

The judgment counts `jumpFrames` (frames from the content on that differ from the last one): the
Stats screen is static. The content area starts at 20 % of the height, below a large-title
navigation bar (at 13 % its title kept a white frame from counting as blank).

