# Remaining host production files (>= 300 LOC)

Measured on PR #235 code head `fd4d0a0f4` against `origin/main` (`f01f2bc65`).

## Counting command and filter

Each host counts non-test production source files in its host language:

- `native/uikit`: `.swift`, `.m`, `.h`
- `native/android`: `.kt`, `.java`
- `native/rust/crates/bake-host-android`: `.rs`
- `native/rust/crates/bake-host-gpui`: `.rs` (excludes `mac/RegistryBridge.swift` because Rust crate totals count `.rs` sources only)

Exclusions across all four hosts: paths under `test/`, `tests/`, `__tests__/`, `src/test/`, `androidTest/`, `Tests/`, `fixture/`, `fixtures/`, `example/`, `examples/`, `demo/`, `native/android/demo/`, `benches/`, and filenames matching `*_test.*`, `*_tests.*`, `*Test.*`, `*Tests.*`, `tests.rs`, `oracles.rs`, `*_oracle.*`, `*_oracles.*`, `jvm_test.rs`, or `dev_tests.rs`.

Runnable Node command from the repository root (reproduces the exact totals and 153 `>= 300` LOC rows below):

```sh
node -e '
const { execFileSync } = require("node:child_process");
const hosts = [
  ["native/uikit", [".swift", ".m", ".h"]],
  ["native/android", [".kt", ".java"]],
  ["native/rust/crates/bake-host-android", [".rs"]],
  ["native/rust/crates/bake-host-gpui", [".rs"]],
];
const keep = (p, exts) =>
  exts.some((e) => p.toLowerCase().endsWith(e)) &&
  !/(^|\/)(tests?|__tests__|fixtures?|examples?|demo|benches)\//i.test(p) &&
  !/\/src\/test\/|\/androidTest\/|\/Tests\//.test(p) &&
  !p.startsWith("native/android/demo/") &&
  !/(^|\/)[^/]*(_tests?|Tests?|_oracles?|oracles)\.(swift|kt|rs|m|h)$/i.test(p) &&
  !/(jvm_test|dev_tests)\.rs$/.test(p);
const count = (rev, root, exts) => {
  const files = execFileSync("git", ["ls-tree", "-r", "--name-only", rev, "--", root], { encoding: "utf8" })
    .split(/\r?\n/).filter((p) => p && keep(p, exts));
  let total = 0, ge300 = 0;
  for (const f of files) {
    const buf = execFileSync("git", ["show", `${rev}:${f}`]);
    let n = 0; for (const b of buf) if (b === 10) n++; if (buf.length && buf[buf.length - 1] !== 10) n++;
    total += n; if (n >= 300) ge300++;
  }
  return { files: files.length, total, ge300 };
};
for (const [root, exts] of hosts) {
  console.log(root, count("f01f2bc65", root, exts), "->", count("fd4d0a0f4", root, exts));
}
'
```

## Totals (origin/main f01f2bc65 -> fd4d0a0f4)

| Host | Main files -> Branch files | Main LOC -> Branch LOC | Delta LOC | >= 300 LOC rows |
| --- | ---: | ---: | ---: | ---: |
| `native/uikit` | 79 -> 103 | 29,890 -> 28,892 | -998 | 42 |
| `native/android` | 93 -> 109 | 28,114 -> 28,123 | +9 | 45 |
| `native/rust/crates/bake-host-android` | 17 -> 26 | 6,624 -> 6,278 | -346 | 7 |
| `native/rust/crates/bake-host-gpui` | 102 -> 127 | 44,658 -> 40,746 | -3,912 | 59 |
| **Total** | **291 -> 365** | **109,286 -> 104,039** | **-5,247** | **153** |

### `native/uikit`

Main (`f01f2bc65`) → branch (`fd4d0a0f4`) · 79 → 103 files (+24) · 29,890 → 28,892 LOC (−998) · 42 non-test production files with ≥ 300 LOC on the branch under the ledger’s file filter.

| File | LOC (main → branch) | Responsibility | Why it stays on platform | Follow-up to Rust core |
| --- | --- | --- | --- | --- |
| `Sources/BakeCollectionList.swift` | 780 → 780 | Binds reusable list cells, measures slots and preserves scroll anchors | platform widget — UICollectionView controls cell reuse, layout callbacks and scrolling | Share prepend anchoring and measured slot updates in batches |
| `Sources/BakeSupport.swift` | 730 → 750 | Handles gestures, display ticks, deep links and bundle resources | OS API binding — UIKit recognizers arbitrate touches and CADisplayLink delivers frame callbacks | None — irreducible UIKit/CoreText binding |
| `Sources/BakeFontFaceRegistry.swift` | 688 → 694 | Registers font faces and selects fallback runs for measurement | text shaping — CoreText resolves installed faces, glyph coverage and advances | Share CSS weight, Unicode range and family matching |
| `Sources/BakeScreenAnimationModel.swift` | 635 → 635 | Resolves navigation presets into timed push and pop tracks | other — the UIKit animator consumes this portable model locally for interactive transitions | Resolve presets, easing and timing once per transition in Rust |
| `Sources/BakeControlViews.swift` | 656 → 623 | Creates and updates checkboxes, radios, menus, sliders and spinners | platform widget — UIKit controls handle activation, menu presentation and VoiceOver actions | Share selection, activation and slider value rules |
| `Sources/BakeListLayout.swift` | 606 → 605 | Indexes measured row heights and computes visible rows and frames | platform widget — UICollectionViewLayout supplies item attributes and invalidates layout on scroll | Share the height index and visible ranges through bulk queries |
| `Sources/SwiftUI/SUIView.swift` | 865 → 604 | Builds SwiftUI lists, controls, navigation and tabs from scene data | platform widget — SwiftUI owns view identity, state bindings and child composition | None — irreducible UIKit/CoreText binding |
| `Sources/BakeTextDrawing.swift` | 736 → 594 | Draws shaped lines, decorations and clamped text | text shaping — CoreText supplies glyph positions, ink bounds and ellipsis runs | None — irreducible UIKit/CoreText binding |
| `Sources/BakeChromeViews.swift` | 581 → 581 | Builds headers, tab items and modal dismissal handlers | platform widget — UIKit buttons, tab delegates and key presses drive interaction | Share header item parsing and button row geometry |
| `Sources/BakeImageDecodeAndSvg.swift` | 584 → 578 | Decodes images and displays SVG rasters and charts | OS API binding — ImageIO decodes image data and UIKit presents the resulting bitmaps | None — irreducible UIKit/CoreText binding |
| `Sources/BakeRootLayoutLogic.swift` | 561 → 557 | Calculates safe areas, viewport changes and keyboard avoidance | other — this portable policy currently translates window and keyboard measurements into root layout actions | Share viewport, inset and keyboard transition calculations |
| `Sources/BakeRootBundleAndHermes.swift` | 661 → 547 | Loads bundles and binary `.baked` files and schedules Hermes startup | OS API binding — the root coordinates local resources and JS startup with first-frame presentation | Share snapshot fallback and development reload decisions |
| `Sources/BakeRootLayoutAndViewport.swift` | 552 → 547 | Synchronizes page frames, scroll insets, traits and viewport events | OS API binding — UIKit supplies safe areas, scroll offsets and window trait changes | Share viewport change detection and event payloads |
| `Sources/BakeNativeRootView.swift` | 675 → 550 | Mounts the document and manages root view lifetime and input routing | platform widget — UIView delivers window, layout, hit-test and accessibility escape callbacks | None — irreducible UIKit/CoreText binding |
| `Sources/BakeTextView.swift` | 546 → 523 | Applies styled text, refreshes line clamps and handles activation | text shaping — UIKit drawing callbacks use CoreText runs and the label’s actual bounds | Share line-height selection and clamp invalidation rules |
| `Sources/BakeRootEngineSetup.swift` | 593 → 504 | Creates the document, registers modules and drives motion updates | OS API binding — main-thread display ticks drive motion and UIKit presents error panels | None — irreducible UIKit/CoreText binding |
| `Sources/BakeBoxDecorations.swift` | 729 → 488 | Builds border rings, gradients and clipped backgrounds | OS API binding — Core Animation owns layer ordering, shape masks and gradient layers | Share inset and inner-radius calculations |
| `Sources/BakeUIKitHostModules.swift` | 477 → 479 | Dispatches view commands and storage, network and system UI calls | OS API binding — native handlers access UserDefaults, the keyboard and live media views | Share command validation and argument decoding |
| `Sources/BakeRootTabBarAndScrim.swift` | 643 → 478 | Lifts fixed backdrops over system bars and restores their views | platform widget — UIKit reparenting preserves coordinates and routes backdrop taps | Share full-viewport scrim candidate selection and offsets |
| `Sources/BakeViewGeometryLogic.swift` | 649 → 471 | Builds rounded paths and computes paint and transform geometry | OS API binding — Core Graphics constructs paths and layer transforms use native anchor points | Share border geometry, gradient endpoints and visual equality checks |
| `Sources/BakePrefetchStore.swift` | 867 → 461 | Manages speculative requests, redirects and response handoff | OS API binding — URLSession delegates control live tasks, redirects and cancellation | Share URL and header normalization and claim expiry rules |
| `Sources/BakeRootModalAndSheetHost.swift` | 627 → 450 | Coordinates backdrops, modal viewports, dismissal and restoration | platform widget — UIKit moves views between page and window containers and restores their hierarchy | Share dismissal decisions and modal viewport calculations |
| `Sources/BakeViews.swift` | 466 → 457 | Defines custom view contracts and applies colors, fonts and frames | OS API binding — registered Swift views use UIColor, UIFont and UIView state | None — irreducible UIKit/CoreText binding |
| `Sources/BakeBoxView.swift` | 682 → 447 | Applies frames, effects and direct opacity and transform updates | platform widget — UIView routes hits and updates backing layers during motion | None — irreducible UIKit/CoreText binding |
| `Sources/BakeUIKitHost.swift` | 837 → 440 | Connects document services and JS callbacks to native view state | other — Swift owns callback lifetimes and weak references to UIKit views and portals | Share timer bookkeeping and cancellation with the services crate |
| `Sources/BakeStorageAndStreamLogic.swift` | 439 → 439 | Routes storage keys and decodes requests, event flags and commands | other — Swift converts request values to URLRequest and writes UTF-8 into C buffers | Share storage routing, request parsing and event flag decoding |
| `Sources/BakeTextEditing.swift` | 430 → 430 | Translates edits, marked text and return keys into input events | input/IME — UIKit controls composition callbacks and keyboard traits | Share edit classification and composition event ordering |
| `Sources/BakeUIKitHostViewsAndHierarchy.swift` | 617 → 427 | Creates views, attaches children and updates portals and sticky owners | platform widget — UIKit owns subview order, intrinsic sizing and scroll ancestors | None — irreducible UIKit/CoreText binding |
| `Sources/BakeScreenStack.swift` | 417 → 417 | Mounts pages and coordinates navigation, tabs and interactive pop | platform widget — UINavigationController controls page appearance and transition completion | Share pending navigation and cancellation rules |
| `Sources/BakeRootChromeSync.swift` | 663 → 415 | Synchronizes headers and system bars after commits | platform widget — UIKit owns navigation items, bar appearance and restoration | Supply header candidate IDs from the document |
| `Sources/SwiftUI/BakeSwiftUIHostView.swift` | 412 → 406 | Hosts SwiftUI scenes, binds portal children and reports intrinsic size | platform widget — UIHostingController manages containment, safe areas and native measurement | Share scene traversal for explicit portal widths |
| `Sources/BakeImageView.swift` | 440 → 401 | Loads images, reports natural size and fits content to its box | platform widget — UIImageView presents decoded frames and tracks window attachment | Share image fit rectangles using natural size and view bounds |
| `Sources/BakeInputViews.swift` | 668 → 385 | Styles text fields and forwards marked text, edits and key events | input/IME — UITextField owns marked text, keyboard input and editing rectangles | None — irreducible UIKit/CoreText binding |
| `Sources/BakeTextLayoutLogic.swift` | 404 → 366 | Computes baselines, line fit, overflow and ellipsis placement | text shaping — CoreText provides font metrics, glyph lookup and measured widths | Share baseline, alignment, shadow padding and fit calculations |
| `Sources/BakeOverlayViewControllers.swift` | 362 → 368 | Presents sheets and modals and handles touches and dismissal snapshots | platform widget — UIKit presentation delegates and controllers own interactive dismissal | None — irreducible UIKit/CoreText binding |
| `Sources/ModuleSpec.swift` | 352 → 352 | Defines generated Swift module contracts, conversions and promise settlement | other — generated Swift modules require native protocols, closures and typed value conversion | None — irreducible UIKit/CoreText binding |
| `Sources/BakeVideoView.swift` | 346 → 346 | Plays media, updates controls and reports playback state | OS API binding — AVPlayer and AVPlayerLayer own playback, seeking and presentation | None — irreducible UIKit/CoreText binding |
| `Sources/SwiftUI/SUIModifiers.swift` | 337 → 337 | Applies typography, placement, button styles and glass effects | platform widget — SwiftUI resolves typed modifiers and platform availability | None — irreducible UIKit/CoreText binding |
| `Sources/BakeScreenTimelineAnimator.swift` | 331 → 331 | Animates page transitions and handles interactive edge swipes | platform widget — UIViewPropertyAnimator and gesture recognizers drive transition progress and cancellation | Share keyframe sampling with the transition model |
| `Sources/BakeDevClient.swift` | 328 → 328 | Exchanges framed development messages and reconnects to the server | OS API binding — Network.framework delivers asynchronous TCP connection and receive callbacks | Share frame encoding, decoding and address parsing |
| `Sources/BakeCameraView.swift` | 324 → 324 | Manages camera permission, capture sessions and barcode events | OS API binding — AVFoundation owns camera access and metadata callbacks | None — irreducible UIKit/CoreText binding |
| `Sources/BakeUIKitHostEventsAndHandlers.swift` | 281 → 305 | Binds gesture, editing, scroll and control handlers and queues custom events | OS API binding — UIKit supplies gesture locations, live view identities and text editing callbacks | Share event payload formatting and the rule for coalescing pending events by view and event name |

#### Follow-up: move to Rust core / shared crates (UIKit)

- Share measured row heights, visible ranges and prepend anchoring in batches. Keep cell reuse in UICollectionView.
- Share viewport and keyboard calculations, overlay placement and header selection using window measurements from UIKit.
- Resolve navigation presets and sample keyframes once per transition. Keep interactive gestures and animation playback in UIKit.
- Share font matching, baseline and line-fit calculations, control activation and edit event ordering. Keep glyph measurement in CoreText.
- Share border, gradient and image fit geometry using measured view bounds.
- Consolidate timer cancellation, request parsing, prefetch expiry and development protocol framing in shared services.

### `native/android`

Main (`f01f2bc65`) → branch (`fd4d0a0f4`) · 93 → 109 files (+16) · 28,114 → 28,123 LOC (+9) · 45 non-test production files with ≥ 300 LOC on the branch under the ledger’s file filter.

| File | LOC (main → branch) | Responsibility | Why it stays on platform | Follow-up to Rust core |
| --- | --- | --- | --- | --- |
| `bakenative/src/main/kotlin/com/bakenative/BakeRecyclerList.kt` | 1208 → 752 | Binds and recycles list slots, flushes queued updates and corrects measured rows | platform widget — RecyclerView owns holders, adapter notifications and scroll positioning | Batch row measurements and share anchor corrections |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootChromeAndViewport.kt` | 711 → 711 | Synchronizes system bars, safe areas, page headers, tabs and root layout | OS API binding — WindowInsets and the activity supply live window and bar dimensions | Share inset and header placement calculations |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootInputAndIme.kt` | 652 → 689 | Handles keyboard visibility, back presses, viewport panning and touch dispatch | input/IME — window inset animations and MotionEvent callbacks drive keyboard avoidance and presses | Share keyboard overlap and pan calculations |
| `bakenative/src/main/kotlin/com/bakenative/BakeCameraView.kt` | 630 → 630 | Manages camera permission, preview sessions and barcode events | OS API binding — Camera2 delivers frames to TextureView and ImageReader surfaces | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeViews.kt` | 662 → 565 | Hosts custom views and draws framed children with overflow and group opacity | platform widget — ViewGroup controls child drawing, touch interception and accessibility traversal | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeNativeRootView.kt` | 754 → 550 | Exposes mounting, bundle loading, hydration and teardown to Android apps | OS API binding — the public ViewGroup receives window callbacks and declares JNI entry points | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootLifecycleAndDev.kt` | 538 → 540 | Tracks visibility, schedules motion, replays early events and handles reloads | OS API binding — activity observers and Choreographer supply lifecycle and frame callbacks | Share reload sequencing and early event replay rules |
| `bakenative/src/main/kotlin/com/bakenative/BakeControlViews.kt` | 530 → 530 | Binds switches, selectors, sliders and progress indicators | platform widget — Android controls own click, selection and drag callbacks | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootDialogs.kt` | 488 → 503 | Presents modal and sheet dialogs, updates viewports and restores detached views | platform widget — Dialog windows own focus, back handling and view attachment | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeListMetrics.kt` | 500 → 495 | Tracks measured row extents, inverted offsets and bottom pinning | other — the list adapter queries this local index while translating visible positions into scroll offsets | Share prefix sums, inversion and prepend anchoring with batched measurements |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootOverlayScrims.kt` | 493 → 493 | Draws overlay scrims, cuts out visible content and routes outside taps | platform widget — decor views supply live bounds, canvas clips and touch targets | Share cutout geometry and sheet bounds |
| `bakenative/src/main/kotlin/com/bakenative/BakeViewHost.kt` | 697 → 487 | Exposes view mutations, direct updates, measurement and services to Rust | OS API binding — JNI callbacks resolve live Android views and dispatch to their handlers | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeViewHostModules.kt` | 479 → 470 | Routes module requests to storage, dialogs and haptic feedback | OS API binding — Android supplies activity windows, persistent preferences and haptic APIs | Share request validation and built-in module dispatch rules |
| `bakenative/src/main/kotlin/com/bakenative/BakeScreenTimelineTransition.kt` | 467 → 467 | Plays, seeks and restores screen transitions and scrims | platform widget — AndroidX transitions bind ValueAnimator updates to live view properties | Share track timing and interpolation parameters |
| `bakenative/src/main/kotlin/com/bakenative/BakePrefetchStore.kt` | 968 → 463 | Fetches responses, refreshes tokens and orders replay with live chunks | OS API binding — platform HTTP connections and callback queues own stream delivery | Consolidate claim, expiry, replay and cancellation rules in `bake-services` |
| `bakenative/src/main/kotlin/com/bakenative/BakeImageView.kt` | 457 → 461 | Loads images, reports intrinsic size and updates the image matrix | platform widget — drawable lifetimes and SVG raster sizes follow view attachment and measured bounds | Share object-fit geometry using measured dimensions |
| `bakenative/src/main/kotlin/com/bakenative/BakeAnimatedImage.kt` | 463 → 459 | Decodes animated GIF, WebP and APNG images and schedules frames | OS API binding — Android bitmaps and drawables handle frame display and invalidation | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeFontRegistry.kt` | 458 → 451 | Matches font faces, builds Unicode runs and applies spans | text shaping — Android resolves Typeface instances for measurement and drawing | Share CSS weight, family and Unicode range matching |
| `bakenative/src/main/kotlin/com/bakenative/BakeSvgParser.kt` | 446 → 446 | Reads SVG dimensions, colors, polylines and viewBox transforms | other — the Android vector path uses parsed points to choose between local drawing and rasterization | Share SVG sizing, color parsing and viewBox fitting |
| `bakenative/src/main/kotlin/com/bakenative/BakeScrollView.kt` | 442 → 442 | Handles dragging, flings, scrollbars, accessible scrolling and sticky updates | platform widget — OverScroller and Choreographer advance scrolling on Android frames | Share scroll limits while preserving device-pixel rounding |
| `bakenative/src/main/kotlin/com/bakenative/BakeBoxVisual.kt` | 441 → 441 | Paints fills, borders, gradients, shadows and rounded clips | platform widget — Android Canvas and Drawable apply clips and paint each view | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeTextView.kt` | 479 → 441 | Applies text runs, font settings and effects and exposes accessible text | a11y bridge — the drawing view populates Android accessibility nodes from its displayed text | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeScreenStack.kt` | 440 → 440 | Manages page fragments, per-tab navigation and header ownership | platform widget — FragmentManager owns fragment lifetimes and back stack transactions | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeViewHostEvents.kt` | 637 → 435 | Routes pointer, hover, wheel and press events through the view hierarchy | input/IME — MotionEvent coordinates and transformed native children determine touch ownership | Share target selection for core-owned nodes |
| `bakenative/src/main/kotlin/com/bakenative/BakeTextDrawing.kt` | 488 → 421 | Lays out and draws single lines, mixed runs, shadows and decorations | text shaping — Android text layouts and Canvas use measured glyph advances | Share line origins and decoration geometry |
| `bakenative/src/main/kotlin/com/bakenative/BakeTextInputIme.kt` | 414 → 414 | Delivers composition, deletion, selection, key and submit events | input/IME — InputConnection receives composing spans and batched edits from the keyboard | Share edit and composition event ordering |
| `bakenative/src/main/kotlin/com/bakenative/BakeViewHostViews.kt` | 737 → 395 | Creates and releases views and applies child, frame and visual changes | platform widget — Android parents own child attachment, layout and transform matrices | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeNativeIntl.kt` | 390 → 390 | Formats dates and numbers and handles collation and case mapping | OS API binding — Android ICU supplies locale data and formatters for the device API level | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootBundleAndPrefetch.kt` | 387 → 387 | Loads binary `.baked` files, styles and fonts, starts prefetches and boots Hermes | OS API binding — Android assets and preferences supply bundle bytes and the saved screen group | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeControlLogic.kt` | 385 → 385 | Parses control, header, tab and video options and plans control activation | other — widget listeners use local slider progress and activation decisions during callbacks | Share slider quantization, checkable activation and payload parsing |
| `bakenative/src/main/kotlin/com/bakenative/BakeScreenAnimationModel.kt` | 382 → 382 | Parses transition options and defines timing, easing and property tracks | other — the Android transition player consumes these local timing and track types | Share option parsing and timeline evaluation |
| `bakenative/src/main/kotlin/com/bakenative/BakeScreenAnimationPresets.kt` | 368 → 368 | Builds push and pop timelines for each navigation preset | other — the Android navigator resolves presets into tracks before starting a transition | Resolve presets once per transition in Rust |
| `bakenative/src/main/kotlin/com/bakenative/BakeChromeViews.kt` | 365 → 365 | Renders headers and tab bars and handles modal dismissal | platform widget — Android child views receive back, selection and outside-touch events | Share header and tab configuration parsing |
| `bakenative/src/main/kotlin/com/bakenative/BakeTextInputView.kt` | 348 → 362 | Applies field values, styles, editing modes and focus handlers | input/IME — EditText owns the editable buffer, text watchers and input connection | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeTextInputLogic.kt` | 357 → 357 | Resolves input traits, autofill hints, key names and edit types | input/IME — Android input flags and autofill constants configure the keyboard and field | Share payload parsing and edit classification |
| `bakenative/src/main/kotlin/com/bakenative/BakeBoxGeometry.kt` | 347 → 347 | Computes corner radii, gradient endpoints, image placement and header icon paths | other — Android drawing code consumes local box dimensions and path commands | Share padding radii, gradient endpoints and background image placement |
| `bakenative/src/main/kotlin/com/bakenative/BakeRootViewportMath.kt` | 347 → 347 | Computes safe areas, child frames, tab placement and keyboard overlap | other — root layout uses window and display measurements in Android pixels | Share viewport and keyboard calculations with explicit inset inputs |
| `bakenative/src/main/kotlin/com/bakenative/batch/BakeCommitBatchDecoder.kt` | 0 → 345 | Validates the entire commit before dispatching borrowed payloads | OS API binding — Kotlin reads the JNI ByteBuffer and string array before mutating views | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeHostHeaderBar.kt` | 341 → 341 | Applies and restores header actions, colors and visibility | platform widget — the activity owns the platform action bar, Toolbar or AppCompat bar | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakePageContainer.kt` | 330 → 330 | Attaches pages and measures and layers header and content views | platform widget — ViewGroup owns parent changes, drawing order and layout callbacks | Share header offsets and content bounds |
| `bakenative/src/main/kotlin/com/bakenative/BakeVideoView.kt` | 318 → 318 | Plays, seeks and reports media events and intrinsic video size | platform widget — VideoView and MediaPlayer own playback callbacks and resource release | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/batch/AndroidBatchRegistry.kt` | 0 → 314 | Maps view IDs to live widgets, applies commits and drains deferred actions | platform widget — the registry owns Android view references and their attachment and release order | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeVectorViews.kt` | 309 → 307 | Draws charts and SVG polylines and requests raster fallback | platform widget — Canvas draws paths and bitmaps at the measured view size | Share chart geometry and SVG fit calculations |
| `bakenative/src/main/kotlin/com/bakenative/BakeViewHostContent.kt` | 0 → 304 | Applies text, images, controls and effect bitmaps and routes view commands | platform widget — commands update live widgets and upload pixels into Android bitmaps | None — irreducible Android/View/JNI binding |
| `bakenative/src/main/kotlin/com/bakenative/BakeStickyTransform.kt` | 304 → 302 | Combines base transforms with fixed and sticky translations | platform widget — live scroll ancestors determine which View matrices and translations to update | Derive sticky constraints at commit and apply offsets locally |

### `bake-host-android`

Main (`f01f2bc65`) → branch (`fd4d0a0f4`) · 17 → 26 files (+9) · 6,624 → 6,278 LOC (−346) · 7 non-test production files with ≥ 300 LOC on the branch under the ledger’s file filter.

| File | LOC (main → branch) | Responsibility | Why it stays on platform | Follow-up to Rust core |
| --- | --- | --- | --- | --- |
| `src/css_extras.rs` | 764 → 513 | Synchronizes cached effects, text attributes, placeholder colors and list commands | OS API binding — JNI applies and clears cached values on Android views after creation | Consolidate inherited font family, synthesis and shadow resolution in `bake-core` |
| `src/host_jni/jni_views.rs` | 955 → 502 | Exposes root colors, overlay state, modal bounds, view lookup and environment updates | OS API binding — JNI converts Android window inputs and returns view references to Kotlin | None — irreducible Android/View/JNI binding |
| `src/host_jni/jni_lifecycle.rs` | 492 → 495 | Creates, loads, commits, hydrates and destroys documents and handles development reloads | OS API binding — JNI owns the native entry points and converts Java buffers, strings and result arrays | None — irreducible Android/View/JNI binding |
| `src/host_jni/encode.rs` | 744 → 472 | Packs commit statistics, unpacks text sizes and adapts screen and SVG data | other — Kotlin expects a fixed statistics array and two float measurements packed into one Java long | Share SVG raster sizing and error normalization |
| `src/host_jni/jsi_bridge.rs` | 679 → 436 | Connects Hermes timers, frame requests, chunks, modules and fetches to Kotlin | OS API binding — JNI invokes Kotlin services and wakes the Android main thread | Share timer deadlines and cancellation in `bake-services` |
| `src/host_jni/jni_events.rs` | 361 → 409 | Forwards input and service events and restores the text target for delayed presses | OS API binding — JNI translates Java payloads and Android can post performClick after touch release | Share the ancestor check that validates a saved text target before dispatch |
| `src/batch/jni_sink.rs` | 0 → 353 | Flushes commit batches and sends direct transform and opacity updates | OS API binding — UI-thread JNI calls reuse a direct buffer and stop after the first failure | None — irreducible Android/View/JNI binding |

#### Follow-up: move to Rust core / shared crates (Android)

- Batch measured row updates and share prefix sums, inversion and prepend anchoring. Keep holder recycling in RecyclerView.
- Share viewport, header, scrim and keyboard geometry using Android window measurements.
- Resolve navigation presets and timing once per transition. Keep seeking and property updates in AndroidX.
- Share control activation, edit ordering and pointer targeting for core-owned nodes. Keep keyboard callbacks and native hit testing on Android.
- Consolidate font matching, text inheritance, box effects and image fit calculations. Keep glyph measurement and bitmap display on Android.
- Share prefetch claims, expiry, replay ordering and timer cancellation in `bake-services`.

### `bake-host-gpui`

Main (`f01f2bc65`) → branch (`fd4d0a0f4`) · 102 → 127 files (+25) · 44,658 → 40,746 LOC (−3,912) · 59 non-test production files with ≥ 300 LOC on the branch under the ledger’s file filter.

| File | LOC (main → branch) | Responsibility | Why it stays on platform | Follow-up to Rust core |
| --- | --- | --- | --- | --- |
| `src/element/media_chrome_paint.rs` | 789 → 789 | Draws images, SVGs, charts, headers and tab bars | platform widget — GPUI clips textures and paints paths in the window | Share chart geometry and badge placement |
| `src/net.rs` | 795 → 789 | Sends HTTP requests and streams response bodies | other — desktop workers own TCP and TLS connections and cancellable reads | Share redirect resolution and request header filtering |
| `src/backdrop/text_composite.rs` | 937 → 726 | Composites shaped text and glyph masks into the backdrop before blur | text shaping — desktop font backends and the GPUI window supply glyph positions and masks | Share mask blending and clipping while keeping glyph rasterization local |
| `src/backdrop/canvas.rs` | 718 → 718 | Computes blur capture and crop bounds and blends pixels into a premultiplied RGBA canvas | other — the adapter reads desktop paint records and converts pixels to the BGRA format used by GPUI | Move capture geometry, clipping and pixel blending into shared paint helpers |
| `src/element/box_paint.rs` | 740 → 714 | Paints box fills, borders, shadows and overlays | platform widget — GPUI draws quads and paths under window opacity and clip state | None — irreducible OS/GPUI binding |
| `src/fonts.rs` | 730 → 712 | Registers bundled faces and selects measurement and raster backends | text shaping — desktop font caches resolve runs against installed and bundled faces | Consolidate run segmentation and fallback in `bake-text` |
| `src/images.rs` | 702 → 672 | Caches decoded media, SVGs, font lines and canvas frames | platform widget — GPUI owns rendered images and releases replaced canvas textures | Separate decoded media state from window textures |
| `src/element.rs` | 693 → 668 | Implements page and modal elements and dispatches paint records | platform widget — GPUI schedules layout, prepaint, input registration and painting | None — irreducible OS/GPUI binding |
| `src/a11y_windows/mapping.rs` | 667 → 667 | Maps roles, states and bounds to Windows UI Automation (UIA) | a11y bridge — UIA defines control IDs, supported patterns and client pixel coordinates | Share range increments and accessible name fallback |
| `src/window.rs` | 1062 → 658 | Renders the desktop view and synchronizes input and accessibility | platform widget — GPUI owns the view lifetime, focus handle and input callbacks | None — irreducible OS/GPUI binding |
| `src/plugin.rs` | 818 → 631 | Discovers, loads and invokes desktop plugins | OS API binding — native library handles must outlive plugin calls and callbacks | Share manifest validation and discovery precedence |
| `src/bin/bake_gpui_check.rs` | 630 → 630 | Runs headless scripts and reports scene diagnostics as JSON | other — the verifier drives the desktop host loop and inspects GPUI paint records | Move script parsing and assertions to shared diagnostic tooling |
| `src/element/controls_paint.rs` | 623 → 608 | Draws controls, placeholders, selections, carets and spinners | platform widget — control painting uses GPUI clipping and window draw calls | Share secure text offset mapping and spinner geometry |
| `src/a11y_windows/providers.rs` | 599 → 598 | Exposes UIA root and node providers and dispatches actions | a11y bridge — COM interfaces require Windows fragment navigation and screen coordinates | None — irreducible OS/GPUI binding |
| `src/a11y_windows/bridge.rs` | 595 → 587 | Attaches UIA to a window and synchronizes its accessible tree | a11y bridge — Win32 message hooks and UIA notifications follow the HWND lifetime | None — irreducible OS/GPUI binding |
| `src/dialogs/win32.rs` | 0 → 571 | Presents alerts, confirmations and text prompts | OS API binding — Win32 supplies the owner window, dialog procedures and system font | None — irreducible OS/GPUI binding |
| `src/a11y/chrome.rs` | 557 → 557 | Adds accessible header buttons, titles and tabs with action keys | a11y bridge — synthetic targets must match desktop bar positions and commands | Share part key encoding and action resolution |
| `src/element/text_paint.rs` | 860 → 547 | Draws shaped lines, underlines and shadows | text shaping — GPUI positions glyphs and paints masks in the active window | Share letter spacing and line fit calculations |
| `src/a11y.rs` | 798 → 539 | Builds the desktop accessibility tree from core snapshots | a11y bridge — providers need window bounds, sheet placement and desktop selection state | Share text aggregation, secure value masking and offscreen checks |
| `src/fonts/backend.rs` | 864 → 533 | Measures, truncates and rasterizes text through the font backend | text shaping — the desktop painter consumes glyph masks and backend metrics | Move fallback ordering and ellipsis slicing to `bake-text` |
| `src/a11y_macos/element.rs` | 981 → 531 | Registers accessible objects and implements attribute and hit queries | a11y bridge — AppKit calls Objective-C selectors on native element instances | None — irreducible OS/GPUI binding |
| `src/host/keyboard.rs` | 528 → 527 | Normalizes keys and dispatches keyboard and editing actions | input/IME — desktop key names, modifiers and focus determine event delivery | Extract key normalization and editing command selection |
| `src/host/ime.rs` | 573 → 526 | Handles focus, composition, caret placement and range queries | input/IME — GPUI requests UTF-16 ranges and caret bounds in window coordinates | Share blur commits and selection updates |
| `src/backdrop/box_composite.rs` | 487 → 521 | Shifts paint records, builds backdrop cache keys and composites boxes, borders and rings | other — cache invalidation tracks desktop scene transforms, decorations and image readiness | Share box composition over normalized geometry and effect inputs |
| `src/element/geometry.rs` | 585 → 520 | Converts paint geometry, colors and font weights to GPUI types | platform widget — GPUI paths, pixel bounds and corners feed window drawing | Share object fit and pixel snapping calculations |
| `src/host/handle.rs` | 526 → 519 | Queues desktop commands and wakes the host from workers | other — asynchronous results must return to the desktop event loop | Share completion routing behind an injected wake callback |
| `src/native_host.rs` | 0 → 515 | Implements `NativeHostConfig` for retained views, direct updates and lists | platform widget — GPUI paint reads live view slots and direct GPU overrides | None — irreducible OS/GPUI binding |
| `src/host/scene_sync.rs` | 749 → 506 | Coordinates commits, list binding, scene output and frame work | other — the desktop frame loop synchronizes retained slots with page and modal scenes | Extract commit scheduling and list bind event ordering |
| `src/virtual_list.rs` | 891 → 506 | Tracks measured rows, scroll anchors and visible slot assignments | platform widget — the GPUI list binds recycled slots to visible rows | Share prepend anchoring, visible ranges and slot transitions |
| `src/fonts/mac_ct.rs` | 821 → 504 | Caches CoreText descriptors and resolves faces, coverage and metrics | text shaping — CoreText owns font references and Apple feature selectors | None — irreducible OS/GPUI binding |
| `src/host/commands.rs` | 473 → 498 | Configures the host and drains queued commands | other — dispatch touches the native window, GPUI text system and registered views | Separate command routing from window and font operations |
| `src/a11y_macos/mapping.rs` | 838 → 490 | Maps semantic nodes to macOS roles, values, actions and text ranges | a11y bridge — AppKit defines role names, subroles and available actions | Share range stepping and text selection calculations |
| `src/host/runtime.rs` | 771 → 490 | Creates and resets documents, loads bundles and handles live reload | other — desktop reload coordinates Hermes, the retained host and local bundle files | Share screen selection and binary `.baked` file resolution |
| `src/text_edit.rs` | 485 → 485 | Tracks cursor movement, selection, marked text and undo | input/IME — the desktop editor reconciles UTF-8 storage with GPUI UTF-16 requests | Move edit operations and offset conversions to a shared editor |
| `src/host/pointer.rs` | 797 → 495 | Hit-tests overlays and lists and routes pointer events | input/IME — desktop hits depend on sheet placement, list slots and GPUI cursor styles | Share capture routing, focus targeting and touch action decisions |
| `src/dev_client.rs` | 446 → 446 | Exchanges reload, build and log frames with the dev server | other — a desktop TCP worker reconnects and forwards frames to the host | Move frame encoding and parsing to shared dev tooling |
| `src/bin/desktop/app.rs` | 418 → 418 | Finds the app bundle and plugins and starts the desktop window | other — the launcher resolves packaged Windows and macOS install layouts | Share bundle precedence and shell configuration parsing |
| `src/decorations.rs` | 416 → 417 | Rasterizes and caches backgrounds and borders at device scale | platform widget — GPUI reuses rendered images across frames in a window | Separate decoration raster math from image caching |
| `src/host/text.rs` | 696 → 417 | Estimates widths, wraps lines and looks up font glyphs | text shaping — desktop layout calls these helpers with measurements from the active face | Move wrapping, truncation and character map lookup to `bake-text` |
| `src/visibility.rs` | 417 → 417 | Tracks window visibility and application activation | OS API binding — Win32 messages and AppKit notifications require native window observers | None — irreducible OS/GPUI binding |
| `src/host/a11y_click.rs` | 416 → 414 | Turns accessible presses into pointer, focus and click events | a11y bridge — desktop hit testing determines whether an overlay covers the target | Share click point selection and event ordering |
| `src/platform.rs` | 414 → 414 | Implements clipboard, link, share and platform module calls | OS API binding — clipboard access and URL launching depend on desktop APIs and utilities | Share argument validation and delay handling |
| `src/host/services.rs` | 0 → 401 | Dispatches module calls, fetches and HTTP streams | other — desktop workers, dialog owners and plugin handlers settle requests on the host loop | Share request validation, cancellation ownership and module precedence |
| `src/scene/content.rs` | 416 → 397 | Builds paint data for text, images, controls and effects | other — the desktop scene builder still consumes typed GPUI content records | Share content scaling and text shadow inheritance |
| `src/bin/bakenative_parity5.rs` | 392 → 392 | Captures the first frame and hydrated frames for parity checks | other — the runner needs a sized GPUI window, registered fonts and native capture | Move capture sequencing and output naming to parity tooling |
| `src/host/measurement.rs` | 0 → 392 | Installs font metrics and text measurement hooks on the document | text shaping — hooks borrow the current GPUI window text system and app fonts | None — irreducible OS/GPUI binding |
| `src/scene/geometry.rs` | 440 → 385 | Computes transforms, clips, compositing and opacity groups | other — the current scene builder expresses opacity layers as GPUI paint records | Extract transform, intersection and color math into shared geometry and paint helpers |
| `src/a11y_macos/objc_ffi.rs` | 427 → 383 | Bridges Objective-C types, notifications and view coordinates | a11y bridge — AppKit requires native ABI layouts and main-thread view access | None — irreducible OS/GPUI binding |
| `src/scene/chrome.rs` | 441 → 376 | Builds header and tab bar paint data from document properties | platform widget — desktop bars use window-relative bounds and scroll offsets | Share property parsing, title collapse and tab slot layout |
| `src/host/callbacks.rs` | 646 → 370 | Connects JSI callbacks to timers, chunks, persistence and services | other — C callbacks recover desktop host state and wake its main loop | Share timer delay normalization and screen group persistence policy |
| `src/prefetch.rs` | 1099 → 360 | Connects prefetch claims, cancellation and queued events to desktop streams | other — worker cancellation and ordered event delivery use desktop host handles | Consolidate grace period cleanup and event ordering in `bake-services` |
| `src/mac_glyphs.rs` | 355 → 355 | Caches and paints CoreText glyph masks for CSS font smoothing | text shaping — CoreGraphics rasterizes masks for GPUI glyphs and window textures | None — irreducible OS/GPUI binding |
| `src/host/focus_report.rs` | 332 → 337 | Reports focus changes once and orders blur and focus callbacks | input/IME — desktop dispatch checks live targets across script-driven focus changes | Extract focus transition tracking and callback ordering |
| `src/host/test_bridge.rs` | 331 → 337 | Locates live nodes, exports layout and executes diagnostic actions | other — the desktop runner inspects live host state and dispatches simulated input | Share node lookup and move action parsing to diagnostic tooling |
| `src/scene.rs` | 353 → 326 | Defines paint records, chrome payloads and scene frames | other — the GPUI painter and desktop diagnostics consume the same frame format | Share border, padding box and transformed bounds helpers |
| `src/element/pointer.rs` | 313 → 313 | Registers mouse, drag and wheel handlers on the page | input/IME — GPUI supplies hitboxes, mouse events and scroll delta units | Share click tolerance and drag routing rules |
| `src/backdrop.rs` | 308 → 309 | Captures the scene behind overlays, applies the shared blur and caches the resulting image | platform widget — GPUI manages RenderImage lifetimes and paints the result in the window | Share capture planning while keeping texture management in GPUI |
| `src/host/slider_seek.rs` | 304 → 305 | Selects keys to reach a requested ARIA slider value | a11y bridge — desktop accessibility drives app-owned sliders through keyboard feedback | Extract bounded key selection and nearest-step detection |
| `src/fonts/mac_ct_raster.rs` | 0 → 304 | Shapes, measures and draws runs from cached CoreText faces | text shaping — CoreText lines and CoreGraphics contexts own glyph positioning and raster output | None — irreducible OS/GPUI binding |

#### Follow-up: move to Rust core / shared crates (GPUI)

- Share commit scheduling, list anchoring, visible ranges and slot transitions. Keep GPUI view binding local.
- Extract pointer routing, focus transitions, accessible action ordering and slider key selection from desktop event dispatch.
- Share editing and UTF-16 conversion. Consolidate font fallback, wrapping and ellipsis handling in `bake-text`.
- Share transform, clip, decoration and chrome layout math. Keep window painting and texture lifetimes in GPUI.
- Consolidate request validation, cancellation and prefetch event ordering in shared services.
- Move dev protocol framing, scripted assertions and parity capture sequencing to shared tooling.
