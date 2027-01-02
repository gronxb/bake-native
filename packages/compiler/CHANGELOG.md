# @bake-native/compiler

## 0.17.0

### Patch Changes

- e490619: On Windows, builds that use the FormatJS `Intl` library no longer stop with `tar: Cannot open` when GNU tar, for example from Git Bash, comes first on `PATH`.
- Updated dependencies [8571692]
- Updated dependencies [8c93f4e]
- Updated dependencies [bf8796a]
- Updated dependencies [577a8e5]
- Updated dependencies [339c5bf]
- Updated dependencies [e9f9df8]
- Updated dependencies [0c8de7a]
- Updated dependencies [9724c79]
- Updated dependencies [883f12d]
- Updated dependencies [92b7b56]
- Updated dependencies [c7101e8]
- Updated dependencies [2ce545f]
- Updated dependencies [2b96f6c]
- Updated dependencies [404e885]
  - @bake-native/core@0.17.0

## 0.16.0

### Minor Changes

- b35829b: Pass `{ svgTag: 'path' }` as the third argument to `inlineStyleIssues` to check SVG declarations. Calls with one or two arguments keep the existing HTML checks and result type.
  
  React native builds now point to unsupported inline styles on SVG elements, including filters such as `blur(3px)`. Web builds are unchanged.

### Patch Changes

- f781624: Report unsupported native styles and pseudo-elements when an app calls getComputedStyle through globalThis or a static alias.
- 18b9f8b: Report unused props on Octane web components imported through a namespace, and leave locally shadowed components alone.
- 8c31f2a: Native builds now warn when Octane Picker or Slider uses `appearance="native"`. This option selects a browser control on the web and has no effect on iOS, Android, macOS or Windows.
- 994f96a: Ignore invalid `@supports` rules with trailing tokens after a negated condition. Wrap the negation in parentheses to combine it with `and` or `or`.
- Updated dependencies [606cc0a]
- Updated dependencies [3663801]
- Updated dependencies [cd70695]
- Updated dependencies [ce4cbd4]
- Updated dependencies [b417d4b]
- Updated dependencies [43cb452]
- Updated dependencies [2295787]
- Updated dependencies [3aa81a2]
- Updated dependencies [aa61ba7]
- Updated dependencies [f63b7e0]
- Updated dependencies [e2e8d9a]
- Updated dependencies [aa61ba7]
- Updated dependencies [2eb08e8]
- Updated dependencies [ce02212]
- Updated dependencies [4a48f34]
  - @bake-native/core@0.16.0

## 0.15.0

### Patch Changes

- da2d58e: Use `isFullWidth` on a masonry List to place headers, section dividers and footers across every column.
- Updated dependencies [3e34e22]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [182b1ea]
- Updated dependencies [da2d58e]
- Updated dependencies [da2d58e]
  - @bake-native/core@0.15.0

## 0.14.0

### Minor Changes

- 334bb9c: `bake package android` now adds the feature's own Intl library when `intl` in `bake.config.ts` names `PluralRules`, `ListFormat`, `Segmenter` or another `Intl` API. The AAR carries `lib<prefix>_intl.so` for `arm64-v8a` and `armeabi-v7a`, and the host app builds nothing. Before, such a build stopped.
  
  - The build needs the Android NDK 28.2.13676358, and only with `intl`. Without it, the build stops and names the APIs.
  - An update for such a feature has to come from `bake package android` too. `bake release check` refuses an update that does not fit the library in the shipped package.
  - `bake build --target android` with `intl` stops when `package.json` declares the package (`bakenative.package`), and warns in any other project: its bundle does not name the library, so the APIs would be missing in the feature.
  - `bake package check` refuses an Intl library that needs `libc++_shared.so`.
  
  As long as the FormatJS packages are not on npm, a build with `intl` stops earlier. A feature that names none of these APIs gets no Intl library and needs no NDK.
- ebbc9d2: `BottomSheet` of `@bake-native/react/ui` and `@bake-native/octane/ui` has a new prop, `preventDismiss`. While it is true, a pull, Back, Escape and a press outside leave the sheet open, so text that is not saved stays. `onIsPresentedChange` isn't called for these attempts, and there is no other event for them. Give the sheet its own button that sets `isPresented` to `false`. A sheet without the prop works as before.
- 11450cc: **Breaking change.** `<Header>` and `<TabBar>` on macOS and Windows are now drawn with the same CSS as on the web, so their titles, icons, colors and spacing match. Three things that worked there no longer do:
  
  - **A `transparent` header does not turn white by itself.** Its title and buttons had turned white; now they keep their normal colors, as on the web. Add two lines to a header over dark content:
  
    ```tsx
    <Header
      transparent
      titleColor="#ffffff"
      tintColor="#ffffff"
    />
    ```
  
  - **A large title does not shrink when the page scrolls.** A header with `largeTitle` stays 56 px high. There is no replacement; leave out `largeTitle` for a header of 44 px.
  - **On macOS, the `systemImage` of a header item must be a name from BakeNative's icon table.** Before, any SF Symbol name was accepted there. Now `bake build` refuses a name that is not in the table, as it already does for web, Windows and Android. Use one of the names in `node_modules/@bake-native/core/src/header-icons.json`, or give the item a `title` without `systemImage`.
  
  Sizes that change on macOS and Windows:
  
  | Part | Before | Now |
  |---|---|---|
  | Header: large title | 26 px | 28 px |
  | Header: subtitle | 11.5 px | 12 px |
  | Header: text button | 13.5 px, medium weight | the page's text size and weight |
  | Header: icon | 20 px | 24 px |
  | Badge in a header | 10.5 px, bold | 11 px, normal weight |
  | Tab bar on macOS: height | 50 px | 57 px, or 45 px with `labeled={false}` |
  | Tab bar on macOS: icon | 22 px | 24 px |
  | Tab bar on macOS: badge | 10.5 px, bold | 11 px, normal weight |
  | Tab bar on macOS: label of the selected tab | semibold | normal weight |
  | Tab bar on Windows, with React: label | 14 px | 11 px |
  
  A class of your app now wins over the CSS of both bars on macOS and Windows, wherever its stylesheet stands, as on the web. If one of your classes has the name of a part, such as `.bake-ui-header-title`, check how the bar looks.
  
  In dark mode the buttons of a header are now `#0a84ff` on web, macOS and Windows. Before, they were `#007aff` on the web and another color on macOS and Windows. Set `tintColor` to choose your own.
  
  On macOS and Windows a header's title is now centered in the space between its buttons, as on the web. Before, it was centered in the window. With buttons on one side only, the title moves a little toward the other side.
  
  Web, macOS and Windows also show the header's `subtitle` when `largeTitle` is off.
  
  The `badge` of a header button or a tab is now its description for screen readers on web, macOS and Windows.
  
  The title of a header is a heading of level 1 for screen readers on the web too, as on macOS and Windows. A header without a title has no heading.
- 55a2e5e: **Breaking change.** A native build now checks an object in the `style` of a component, and a CSS `filter` draws nothing.
  
  - **The `style` of a component is read as CSS**, as on an element, with every rule: `<Card style={{ cornerRadius: 8 }} />` stops the build. Write the CSS name, here `borderRadius`. If your own component uses `style` for something that is not CSS, give the prop another name. If the component is from a package, wrap it in one of yours that takes the object under another name and passes it on: `style={props.look}`. A web build does not check it.
  - **A `filter` draws nothing on native targets, also when it comes at run time.** The build already refused one on an element, but one in the `style` of a component got through, and iOS, Android, macOS and Windows then drew it in software for each frame. In a release app such a `filter` is now ignored, and it makes no stacking context. `blur(0)` and other values that change no pixel are accepted as before, and such a box now lies above the box after it, as in browsers.
  - **The style key `filterBlur` is refused.** No type offered it. It drew the same blur.
- 806b176: `hidden` works on the primitives of `@bake-native/react` and `@bake-native/octane`, as in HTML: `<View hidden={!open}>`. The element is not drawn, takes no room, and neither screen readers nor the Tab key reach it. `true`, `""` and `"hidden"` hide.
  
  - **A `display` of the app wins over `hidden`**, from a class or from `style`, as in browsers. In an app made from a shadcn template `hidden` wins over both, because the template now has the rule of Tailwind's preflight for native targets too. A Tailwind app made with version 0.13.0 or earlier needs this rule inside the `@layer base` block of its stylesheet, or a view with `hidden` and `flex` is hidden on the web only: `[hidden]:where(:not([hidden='until-found'])) { display: none !important; }`
  - **The build refuses `hidden="until-found"`**, which needs the find in page of a browser.
  - **Breaking change.** The build refuses `hidden` on `Modal`, `Overlay`, `List`, `Slider`, `Chart`, `WebView`, `KeyboardAwareScrollView` and `KeyboardToolbar`. Before, most of them ignored it. Use `visible` on a `Modal` and an `Overlay`, and put the others in a `<View hidden>`.
  - **A view from `defineCustomView` takes `hidden` too.** If you wrote a `renderWeb` for it, put `hidden` on the element that you return.
- a631b52: An Android app's `Intl` library (`Intl.PluralRules`, `ListFormat`, `Segmenter` and the other APIs that `intl` names) now brings its own copy of JSI, so it no longer needs symbols that a released host does not export. The Android host refuses a library built from another JSI version and names both versions.
- abf7102: **Breaking change.** `bake.config.ts` now names the `Intl` APIs that the native binary gets, beside `locales`: `intl: ['PluralRules', 'ListFormat']`. Before, the build took them from the code, so a later over-the-air update could call an API that the shipped app did not have.
  
  - To migrate, add `intl` with the APIs your app and its packages use. A native build that finds one that is not named stops and shows the complete list for that target. Build every native target and name them all. The web build is unchanged.
  - The binary holds every named API with the data of all `locales`, also when no code calls it yet.
  - An API that the installed app does not have is now `undefined` instead of an error at the first read, so a `typeof` check takes its fallback. The log says it once.
  - `bake release check` compares the `Intl` APIs and languages on iOS, macOS and Windows too, not only on Android, and refuses an update with `intl` for an app built with 0.13.0. With `intl`, a new language in `locales` needs a new version of the app too, also when the code only asks with `typeof`. A package always lists what it has.
  
  `bake run ios`, `bake package ios` and `bake package spm` stop when `intl` names an API, because a standalone iOS app and an iOS package cannot hold it yet. An iOS project of your own has the APIs when it links the product `BakeNativeAppModules` that `bake native link --target ios --bakenative <checkout>` writes. An Android project of your own with the published runtime does not have them: they are `undefined`, and `bake build` warns.
  
  Until the FormatJS packages are on npm, a build with `intl` stops. Leave `intl` out until then, and use the replacement that the error names, or a fallback behind a `typeof` check.
- ef01a2a: **Breaking change.** Universal UI inside a `<Host>` has a new look on macOS: it draws the same buttons, switches, pickers and text fields as on Windows and the web, and a `<Checkbox>` is a box with a check mark, no longer a switch. Before, `style` on a component inside a `<Host>` took only the keys that SwiftUI draws; on macOS it now takes any supported CSS. `KeyboardController` also reaches the fields inside a `<Host>` on macOS.
  
  **Breaking change.** SwiftUI components (`@bake-native/react/ui/swift-ui`, `@bake-native/octane/ui/swift-ui`) are a build error on macOS (`ui-swift-ui-target`), in `bake build` and `bake dev`, as on Android and Windows. The macOS host has no SwiftUI: it drew an imitation that showed a closed sheet and every tab at once. Render them only where `import.meta.env.BAKE_TARGET === 'ios'`, or use the Universal components of `@bake-native/react/ui` or `@bake-native/octane/ui`, which run on every target.
- 341e6ab: Add shortest-column masonry layout support to `<List>` via `layout="masonry"`, `numColumns`, and standard CSS `gap`/`columnGap`/`rowGap` across Web, iOS, Android, macOS, and Windows, backed by a single `bake-core` layout engine.
- 297decc: `matchMedia` works on iOS, Android, macOS and Windows, in plain JavaScript and in every renderer. It asks the engine that decides `@media`, so a query has one answer in CSS and in JavaScript. `change` events come after the styles have the new value.
  
  React's `useColorScheme()` and `Appearance` follow the device on native targets. They always said `'light'` before.
  
  - A first render that reads the color scheme makes a first screen for light mode only. In dark mode the app starts from JavaScript instead of showing light first, and the build says so. CSS `@media (prefers-color-scheme: dark)` keeps the instant first screen in both modes.
  - macOS and Windows run the first render in the color scheme of the system. It was light, and the styles changed when the window opened.
  - Android: a root with its own light or dark setting keeps it when the activity changes. A root that the app makes before it adds it takes a change that came in between.
  - A bundle that uses `matchMedia` needs a host of this version. An older one refuses it.
- f69358a: **Breaking change.** Native targets no longer take the file that an npm package has for browsers. iOS, Android, macOS and Windows have no page, so a file that calls `document` failed there.
  
  - **Which file a native target takes:** the package's file for `bake-native`, then its file for `react-native` if that runs without React Native, then the default file. It is one choice for the whole package. The web takes the same files as before.
  - **What you see:** when a package has a file for browsers and your app gets the default one, the build prints one line with both names.
  - **What to do:** a default file that needs Node.js now fails the build, for example `node-fetch` 2 or `ws` 8. Call the global `fetch()` or `WebSocket` in your own code. If a library imports the package, point its name at a file of your app that passes on the global one, with an alias in `bake.config.ts`:
  
  ```ts
  vite: { resolve: { alias: { 'node-fetch': fileURLToPath(new URL('./src/node-fetch.cjs', import.meta.url)) } } },
  ```
  
  The guide "Vite" shows that file.
  
  A package that passes on a name from a Node.js module (`export { randomFillSync as default } from 'node:crypto'`) now gets the same message as one that imports it. Before, the build stopped with a missing export.
- f67fe14: iOS and Android apps now tell JavaScript which methods their native modules have, as macOS and Windows apps do. Before, `hasNative('Linking.anything')` was `true` on a phone for every method of a module that the app has.
  
  - `hasNative('Storage.keys')` is now `false` on iOS, and reading such a method from `NativeModuleRegistry` gives `undefined` or throws `E_UNKNOWN_FUNCTION`.
  - It covers the built-in modules and the app's own modules that are registered as an object: with a contract from `.native.ts`, or written with `ModuleDefinition`. A copy such as `native/linking` replaces the whole list of the built-in module. A module that the app registers with only a handler, such as `registerModule("Greeter") { … }`, has no list: every name stays `true`. A module that is only constants names those. The values of constants are read when they are registered. A later change of the map is not seen.
  - Each root has its own list. A module that you register again while its page runs changes its methods and constants for that page at once. On Android, a handler can also be registered from another thread. A name that is new after the page has started is known only in a new root view, as before.
  - `bake release check` counts `hasNative` on iOS and Android as on macOS and Windows: a call of a built-in method behind it does not need the method in the installed app.
  - An app from 0.13.0 has no list. An update built with this release carries the names of the built-in methods that came after 0.13.0, so `hasNative` is `false` for those. Every other name stays `true`, also a misspelled one and a method that the platform never had, such as `Storage.keys` on iOS. Limit: when such an app registers its own handler as `Linking`, the methods that came after 0.13.0 answer `false` even when the handler has them. Ship a new app version before an update calls them.
  - `Linking.openURL`, `Linking.openSettings` and `Share.share` print one console warning when the app has no native part for them. Before, they did nothing without a word. What they return is unchanged, and a call behind `hasNative` stays silent.
- 2367544: **Breaking change.** A native build now looks at how your code uses a global that native does not have, not only at where it reads it.
  
  - **These build now.** `const b = globalThis.Buffer` with a test at each use (`b !== undefined`, `b != null`, `if (b)`, `b?.from()`), `clearImmediate` behind a test of `setImmediate`, an object that a library sets itself (`globalThis.__registry ??= {}`), and a global that is tried inside `try` with a `catch` that does not use the error.
  - **These are refused now**, because they crash when they run: `const g = globalThis; g.Buffer.from('a')` at the top of a module, and `const b = globalThis.Buffer; b.from('a')` when only another place in the file asks `typeof b`. Put the test around the use.
  
  The message of a refusal now names the test that makes the build accept it.
- 806b176: iOS: a SwiftUI `Menu` can open from a view of your app. Put the view in `<Menu.Label>` (or `MenuLabel`), as in `ContextMenu.Trigger`: `<Menu label="More"><Menu.Label><BakeView>…</BakeView></Menu.Label>…</Menu>`. The `label` of the `Menu` is then what VoiceOver reads, so a missing or empty one is a build error. Nothing inside the label takes a touch of its own. A `systemImage` on such a `Menu` would not be seen, so it is a build error too.
- 297decc: **Breaking change.** `class` and `className` on the `Slider` of `@bake-native/react/ui` and `@bake-native/octane/ui` are a build error on iOS. Inside a `Host`, SwiftUI draws that slider, and the class did nothing without a word. Use `style`, or `Slider` from `@bake-native/react` or `@bake-native/octane` outside a `Host`. The other targets take the class as before.
- 806b176: `bake release check` now refuses an over-the-air update that calls a method of a built-in object from `@bake-native/core`, `/react` or `/octane` (`Linking`, `Share` and `Keyboard`) which the installed app does not have. Before, it compared the names of the modules only, so the update passed and the call failed in the app.
  
  - The refusal names the method: `` `Linking.openSettings`: the package does not have it ``. A package from 0.13.0 counts as having the methods of 0.13.0.
  - When the build cannot tell which method a call means (`Linking[name]`, or the whole object handed on), the update needs every method that the call could mean. If the app lacks one, the refusal names the file and line.
  - A `typeof` check of `Linking.openSettings` does not count: that object is JavaScript and comes with the update. `hasNative('Linking.openSettings')` counts: a call behind it does not need the method.
  - Calls of the app's built-in native modules through `NativeModuleRegistry` are compared in the same way.
  - A module copied into `native/<name>` is compared by its own method signatures, as before. `hasNative` does not count for it on any target. With such a copy of `Linking`, a call through the object from `@bake-native/react` still needs every method of the copy.
  - For the built-in objects and modules only names are compared, not the arguments of a method.
  - It also refuses an update that was built for another target than the package. Before, an Android bundle passed against an iOS package. For a bare folder or `BakeNativePackage.json` of a phone package from 0.13.0 it prints that it cannot compare the target.
  - `bake build` warns about a call of a method that the module does not have on that target, with file and line: it throws there, or does nothing.
  - `bake package ios`, `bake package android` and `bake build` of a feature package end with the command that checks an update.

### Patch Changes

- 289b768: A function may now hand on a global that native targets do not have, when every caller checks the result: `const fonts = () => globalThis.fonts; fonts()?.size` builds. The same holds for a value that is passed to a function which checks its parameter. Before, the build refused the read itself, also in libraries whose callers were all safe.
  
  A caller that uses the value without a check is still refused, and the message now stands at that caller with the repair, `fonts()?.add`. The build also still refuses a function whose callers it cannot all see: one that is exported from the bundle, passed on, stored on an object, written twice, or that calls itself.
- f71bab7: A native build no longer leaves out `fetch()`, `crypto`, `WebSocket`, `matchMedia()` or the dialogs when code hands the global object on, for example `function load(g) { return g.fetch(url); } load(globalThis)`. Before, the full `fetch()` or `WebSocket` was missing in such an app, and no message said so.
  
  Where the build cannot follow the global object, for example in a property, a list or a call of an unknown function, or cannot tell which name is read from it, it now includes all of them. Such an app grows by about 100 KB. An over-the-air update of it also asks for all of them in the host app, so a host app that is too old does not take the update.
- 97a3f80: `WebSocket` and `matchMedia()` now work on native targets when code reads them from a variable that holds the global object, for example `const root = typeof window !== 'undefined' ? window : globalThis; new root.WebSocket(url)`. Before, the build left them out without a word, and the call failed when the app ran. An update that uses `fetch()` or `crypto` this way now also names them in its manifest, so an app that is too old for them does not take the update.
  
  The build follows variables, `? :`, `||`, `??`, a function that returns the global object, `Function('return this')()`, and the arguments and results of the functions it is handed to.
- 12c95b7: **Breaking change.** Every native module and view that an app adds with `bake add` is now in the app, used or not. An over-the-air update brings JavaScript only, so it can call them later. Before, a build left out the ones that the code did not use yet.
  
  An iOS build now needs the usage text of every installed module. Without it the build stops and names the line to add to `bake.config.ts`, for example `permissions: { microphone: 'Record a voice note.' }`. Write `microphone: false` when the app will not ask for it. On Android the same case is a warning.
  
  An error in the native code of an installed module now stops the build before the app calls the module. `bake package ios` and `bake package spm` stop when the app has its own views in `native/views`, also when no screen shows them, and name the views to remove. On macOS and Windows the app's own copy of a built-in module, such as `Linking`, is compiled in when it has methods that the host lacks. Its methods then replace the built-in ones. A view in Rust or a module that the prebuilt desktop host cannot take stops `bake package`.
  
  Android apps get the `VIBRATE` permission with the built-in haptics, and `ACCESS_NETWORK_STATE` with the `Network` module. Neither shows a prompt.
  
  `@bake-native/codegen` no longer exports `FIRST_PARTY`, `moduleUnits`, `FirstPartyModule` and `ModuleUnit`: `Clipboard`, `Linking` and `Share` are in every host and have no build unit. The new `installedViews` gives the views that are in a binary. In `@bake-native/compiler`, the text of the rule `permission-missing` names the installed modules and the way out with `false`.
- 79bf953: React and Octane lists can report which rows are on screen. Pass `onVisibleItemsChange` to receive the visible data indices after the first layout and whenever that set changes. Rows mounted outside the viewport are excluded.
- 7e69b58: A native build accepts a minified library that asks whether a global exists before it uses it. A minifier writes `typeof window !== 'undefined'` as `typeof window < "u"`, and the build refused the use behind that test. A test with a text in backticks counts as well.
- 5fc38fe: A native bundle carries `fetch()` only when the app uses it. Before, BakeNative's own code brought it into every bundle. `URL`, `URLSearchParams`, `AbortController`, `AbortSignal` and `DOMException` are in every bundle and no longer bring `fetch()` with them.
  
  `structuredClone()` of a `Blob` or `File` throws a `DataCloneError` when the app has no `Blob` or `File` constructor. Before, it returned an empty object.
- daba179: `Slider` takes `aria-hidden`, from the root of the package and from `/ui`, on all five platforms. Screen readers then skip the slider. Before, the prop was a build error, and a spread that held it was ignored without a word. A `Slider` inside a `Host` on iOS needs an app built with this version: an update for an older app leaves it visible to VoiceOver.
- de7b91b: `bake dev` builds the shadcn starter for iOS, Android, macOS and Windows again. Tailwind puts brackets around the condition in development, `@supports (not (-bake-native: true))`, and the native build read the web-only rules behind it as native ones.
- de93cbe: A build no longer asks for the permissions of native methods that the app may never call. An app that only picks photos with `ActivityResult` stopped with "permission camera is required", because `StatusBar` and `Linking` called their native modules by a computed name, and the build counted that as a call to every method of every module. `permissions: { camera: false }` did not help.
  
  Now only a call that names its method stops the build, or a call that names a module which needs the permission for every method, such as `native.Location[name]()`. For a call with a computed module or method name, `permissions: { camera: false }` settles it. Without an answer, Android builds warn and say where the call is, and iOS builds ask for the text as for every installed module. The manifest lists such permissions in `unclearPermissions`, and `bake release check` warns when the installed app does not have them.
  
  Such a call also no longer stops the build with "the bundle calls X" for an installed module that has no code for the target.
  
  **The build now checks permissions for each target on its own.** A permission that one target declares also counted for the other, even when the other one sets it to `false`. So `{ target: 'android', permissions: { camera: false } }` beside a shared `camera` built an Android app that calls the camera without its permission. Such a call now stops the build. A package states only the permissions of its own target in `provides.permissions`, so `bake release check` refuses an update that needs another one. Version 0.13.0 has this fault for direct calls. iOS wants no text for `notifications`, so an iOS build no longer asks for that entry; `false` still refuses them.
  
  A call to a method whose permission is set to `false` still stops the build, and the message now names the call. `bake package` no longer refuses a module that the code checks for first, for example with `hasNative('StatusBar')`.
  
  The build now names `StatusBar` in `optionalNativeModules` of the manifest when the app uses it, so the update fingerprint of such an app changes once.
  
  A view in `native/<name>`, such as `CameraView` from `bake add camera-view`, now needs its permission when the app shows it. Without one, or with `false`, both the iOS and the Android build stop and name the place. The manifest lists it in `requires.permissions`, so `bake release check` refuses an update that shows the scanner in an installed app without the camera.
- Updated dependencies [e1c7a6d]
- Updated dependencies [d38877a]
- Updated dependencies [a9e01db]
- Updated dependencies [4617487]
- Updated dependencies [e97262f]
- Updated dependencies [afa3d8c]
- Updated dependencies [e97262f]
- Updated dependencies [51a0adf]
- Updated dependencies [07d5cf2]
- Updated dependencies [7fce243]
- Updated dependencies [ef99e45]
- Updated dependencies [9ce8682]
- Updated dependencies [69c364a]
- Updated dependencies [d297aa7]
- Updated dependencies [55c8dfc]
- Updated dependencies [ad4dba3]
- Updated dependencies [4617487]
- Updated dependencies [197284b]
- Updated dependencies [8f164db]
- Updated dependencies [251900d]
- Updated dependencies [782ef24]
- Updated dependencies [f7a1c5b]
- Updated dependencies [c77a35b]
- Updated dependencies [289b768]
- Updated dependencies [79541c5]
- Updated dependencies [cb0bc11]
- Updated dependencies [ce312bf]
- Updated dependencies [289b768]
- Updated dependencies [d6992d6]
- Updated dependencies [d6992d6]
- Updated dependencies [a680e79]
- Updated dependencies [7d1fe41]
- Updated dependencies [51a0adf]
- Updated dependencies [e69e9ea]
- Updated dependencies [d8f39f8]
- Updated dependencies [e69e9ea]
- Updated dependencies [0314dd4]
- Updated dependencies [a680e79]
- Updated dependencies [344a6ec]
- Updated dependencies [7fce243]
- Updated dependencies [d297aa7]
- Updated dependencies [c0b47f4]
- Updated dependencies [7fce243]
- Updated dependencies [fd3aa95]
- Updated dependencies [7680237]
- Updated dependencies [07d5cf2]
- Updated dependencies [12df91c]
- Updated dependencies [a89eb4a]
- Updated dependencies [3e90048]
- Updated dependencies [4afb3c6]
- Updated dependencies [857686e]
- Updated dependencies [4afb3c6]
- Updated dependencies [d38877a]
- Updated dependencies [857686e]
- Updated dependencies [f7a1c5b]
- Updated dependencies [e69e9ea]
- Updated dependencies [ebbc9d2]
- Updated dependencies [f753b67]
- Updated dependencies [5fc38fe]
- Updated dependencies [d6992d6]
- Updated dependencies [913a1a8]
- Updated dependencies [f0c1a92]
- Updated dependencies [ae57282]
- Updated dependencies [b22e949]
- Updated dependencies [7e69b58]
- Updated dependencies [580d476]
- Updated dependencies [55c8dfc]
- Updated dependencies [921776d]
- Updated dependencies [1bfc244]
- Updated dependencies [ad4dba3]
- Updated dependencies [b18ff28]
- Updated dependencies [b5e501a]
- Updated dependencies [11450cc]
- Updated dependencies [d6992d6]
- Updated dependencies [950271e]
- Updated dependencies [c791998]
- Updated dependencies [49f495c]
- Updated dependencies [0068cfa]
- Updated dependencies [a9e01db]
- Updated dependencies [86a2617]
- Updated dependencies [782ef24]
- Updated dependencies [55c8dfc]
- Updated dependencies [aed2281]
- Updated dependencies [baa5692]
- Updated dependencies [ad4dba3]
- Updated dependencies [ad4dba3]
- Updated dependencies [fd3aa95]
- Updated dependencies [f8ac9cd]
- Updated dependencies [d3f5a7b]
- Updated dependencies [49f495c]
- Updated dependencies [2367544]
- Updated dependencies [c931139]
- Updated dependencies [07ced82]
- Updated dependencies [bf3f405]
- Updated dependencies [12df91c]
- Updated dependencies [f753b67]
- Updated dependencies [7e69b58]
- Updated dependencies [55a2e5e]
- Updated dependencies [5676b35]
- Updated dependencies [8f164db]
- Updated dependencies [13ad5b7]
- Updated dependencies [05277da]
- Updated dependencies [f5fc4db]
- Updated dependencies [0314dd4]
- Updated dependencies [2528938]
- Updated dependencies [5438b33]
- Updated dependencies [daba179]
- Updated dependencies [f71bab7]
- Updated dependencies [9644335]
- Updated dependencies [f753b67]
- Updated dependencies [1c12327]
- Updated dependencies [4afb3c6]
- Updated dependencies [806b176]
- Updated dependencies [a1fb292]
- Updated dependencies [c855c86]
- Updated dependencies [ef01a2a]
- Updated dependencies [ad4dba3]
- Updated dependencies [c931139]
- Updated dependencies [2b4b781]
- Updated dependencies [11a5caf]
- Updated dependencies [99f3771]
- Updated dependencies [78d8f44]
- Updated dependencies [0773cba]
- Updated dependencies [12c95b7]
- Updated dependencies [abf7102]
- Updated dependencies [3802f79]
- Updated dependencies [7c69509]
- Updated dependencies [f45241d]
- Updated dependencies [6f83dbf]
- Updated dependencies [e97262f]
- Updated dependencies [63ca4e3]
- Updated dependencies [8f164db]
- Updated dependencies [ba70d15]
- Updated dependencies [d8f39f8]
- Updated dependencies [806b176]
- Updated dependencies [2528938]
- Updated dependencies [4617487]
- Updated dependencies [a89eb4a]
- Updated dependencies [d297aa7]
- Updated dependencies [289b768]
- Updated dependencies [7779667]
- Updated dependencies [1bfc244]
- Updated dependencies [5be0c9b]
- Updated dependencies [c855c86]
- Updated dependencies [4128a8a]
- Updated dependencies [c287536]
- Updated dependencies [7c69509]
- Updated dependencies [d6992d6]
- Updated dependencies [11424f1]
- Updated dependencies [2213540]
- Updated dependencies [abf7102]
- Updated dependencies [ae57282]
- Updated dependencies [d8f39f8]
- Updated dependencies [d8a60f3]
- Updated dependencies [41e3468]
- Updated dependencies [1263316]
- Updated dependencies [c41b571]
- Updated dependencies [91a04d4]
- Updated dependencies [97a3f80]
- Updated dependencies [7d1fe41]
- Updated dependencies [424e96d]
- Updated dependencies [41e3468]
- Updated dependencies [cb0bc11]
- Updated dependencies [79bf953]
- Updated dependencies [3bc5a22]
- Updated dependencies [ef01a2a]
- Updated dependencies [6b9d98a]
- Updated dependencies [d3f5a7b]
- Updated dependencies [341e6ab]
- Updated dependencies [297decc]
- Updated dependencies [ebbc9d2]
- Updated dependencies [5d94bfd]
- Updated dependencies [0e07d3e]
- Updated dependencies [ddd3abf]
- Updated dependencies [1263316]
- Updated dependencies [ddd3abf]
- Updated dependencies [bfa06cc]
- Updated dependencies [daba179]
- Updated dependencies [7c69509]
- Updated dependencies [3bc5a22]
- Updated dependencies [6b9d98a]
- Updated dependencies [5fc38fe]
- Updated dependencies [6ee4dfa]
- Updated dependencies [d515f63]
- Updated dependencies [2213540]
- Updated dependencies [6ee4dfa]
- Updated dependencies [a631b52]
- Updated dependencies [ad4dba3]
- Updated dependencies [08007e3]
- Updated dependencies [aed2281]
- Updated dependencies [ae57282]
- Updated dependencies [de93cbe]
- Updated dependencies [a89eb4a]
- Updated dependencies [ddd3abf]
- Updated dependencies [7fce243]
- Updated dependencies [f67fe14]
- Updated dependencies [0314dd4]
- Updated dependencies [07ced82]
- Updated dependencies [7c69509]
- Updated dependencies [7fce243]
- Updated dependencies [7fce243]
- Updated dependencies [b22e949]
- Updated dependencies [aed2281]
- Updated dependencies [4458bce]
- Updated dependencies [1a71a41]
- Updated dependencies [344a6ec]
- Updated dependencies [0773cba]
- Updated dependencies [a642ab7]
- Updated dependencies [ae57282]
- Updated dependencies [8da12a1]
- Updated dependencies [2528938]
- Updated dependencies [ae57282]
- Updated dependencies [913a1a8]
- Updated dependencies [1263316]
- Updated dependencies [5676b35]
- Updated dependencies [0773cba]
- Updated dependencies [daba179]
- Updated dependencies [9ef8293]
- Updated dependencies [820ab47]
- Updated dependencies [525249a]
- Updated dependencies [abf7102]
- Updated dependencies [4050586]
- Updated dependencies [7c69509]
- Updated dependencies [d3f5a7b]
- Updated dependencies [49f1101]
- Updated dependencies [de7b91b]
- Updated dependencies [86a2617]
- Updated dependencies [806b176]
- Updated dependencies [bfddae1]
- Updated dependencies [4afb3c6]
- Updated dependencies [1d34e46]
- Updated dependencies [3802f79]
- Updated dependencies [d6992d6]
- Updated dependencies [d297aa7]
- Updated dependencies [c287536]
- Updated dependencies [857686e]
- Updated dependencies [857686e]
- Updated dependencies [6ee4dfa]
- Updated dependencies [08007e3]
- Updated dependencies [c287536]
- Updated dependencies [642b827]
- Updated dependencies [de93cbe]
- Updated dependencies [950271e]
- Updated dependencies [857686e]
- Updated dependencies [12df91c]
- Updated dependencies [fc6b4a7]
- Updated dependencies [9c5cf95]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [2213540]
- Updated dependencies [d150e20]
- Updated dependencies [9ce8682]
- Updated dependencies [daba179]
  - @bake-native/core@0.14.0

## 0.13.0

### Minor Changes

- 4571b1c: **Breaking change.** Choose which content moves when the keyboard opens.
  
  ```diff
  - import { Keyboard, TextInput, View } from '@bake-native/react';
  - Keyboard.setAvoidanceMode('auto');
  - export const Composer = () => <View><TextInput /></View>;
  + import { KeyboardStickyView, TextInput } from '@bake-native/react';
  + export const Composer = () => (
  +   <KeyboardStickyView><TextInput /></KeyboardStickyView>
  + );
  ```
  
  Remove `KeyboardAvoidanceMode` imports and all setter calls, including manual mode. BakeNative leaves unwrapped pages, modals and sheets in place.
  Use the same components from `@bake-native/octane` in Octane. Wrap short forms in `KeyboardAvoidingView` or use `KeyboardAwareScrollView` for longer forms. Reserve 44 px with `bottomOffset` when adding `KeyboardToolbar`.
  
  Existing Android activities should set `android:windowSoftInputMode="adjustNothing"` to prevent window resizing or panning.
- cd2391e: **Breaking change.** Native builds refuse the HTML `popover` and `popovertarget` attributes, `<dialog>`, `showPopover()`, `showModal()` and `CloseWatcher`. Keep the open state in your app and use `Modal` or `Overlay` from `@bake-native/react` or `@bake-native/octane`.
  
  ```diff
  - <dialog ref={dialog}>…</dialog>
  - dialog.current.showModal();
  + <Modal visible={open} onRequestClose={() => setOpen(false)}>…</Modal>
  + setOpen(true);
  ```
  
  Use `backdropColor` for the scrim. For a panel that is not a `Modal`, handle Back with `BackHandler`. A visible `Modal` locks background scrolling.
- e360be3: **Breaking change.** Native builds refuse HTML tags such as `<div>`, `<span>`, `<button>`, `<img>`, `<table>` and `<video>`, which 0.12.0 accepted. Web builds refuse them in shared code too; `*.web.*` files keep them. Use the primitives: `<div>` becomes `<View>` or `<view>`, text goes in `<Text>` or `<text>`, and `<button onClick>` becomes `<Pressable onPress>`. The error names the replacement for each tag.
  
  Show suggested BakeNative primitives and examples for unsupported HTML tags in shared web and native code. Run `bake migrate-primitives --root <path>` to preview conversions and find cases that need manual changes. Add `--write` to apply the conversions.
- f14528d: **Breaking change.** `View` and `Text` no longer have React Native's layout defaults. They now follow CSS: `flex-shrink` is 1 instead of 0, `min-width` is `auto` instead of 0, and `position` is `static` instead of `relative`. `View` also has `min-height: auto` instead of 0 and `align-content: normal` instead of `flex-start`. To keep the old layout, set these where you need them:
  
  ```tsx
  <View style={{ flexShrink: 0, minWidth: 0, minHeight: 0, position: 'relative', alignContent: 'flex-start' }} />
  ```
  
  An absolutely positioned child needs `position: 'relative'` on the parent it is placed in.
  
  Native builds now also refuse `display: inline` and `list-item`, `mask`, `vertical-align`, `user-select`, `list-style`, `border-collapse` and `caption-side`. Use flex or grid containers, or put web-only rules in `@supports not (-bake-native: true)`.
  
  Adopt the zero-hop `NativeHostConfig` host reconciler architecture, shared `bake-services` (`TextMeasureCache`, `PrefetchStore`, `TimerScheduler`), and the RN/Lynx-sized W3C CSS subset with strict W3C/WHATWG semantics: align `<View>`/`<view>` across native and web onto the three W3C UA declarations (`display: flex`, `flex-direction: column`, `box-sizing: border-box`) plus CSS initial values; add RN Tier 1 primitives (`SectionList`, `StatusBar`, `Appearance`, `useColorScheme`, and zero-re-render GPU `Animated` via `ViewRef`); add fail-closed `classifyRnImport` compiler and Vite bundler checks; fix four `style.js` cache/validation bugs; and remove legacy document HTML layout modules (`table`, `fieldset`, `inline_ifc`, `strut`, `list_marker`, `pseudo`, `picker`, `offset_metrics`).
- 3dcfed0: **Breaking change.** Native document listeners now support only `visibilitychange`. Replace document `pointerdown` listeners for dismissal with `onPressOutside` on a blocking Modal or Overlay. Use `onRequestClose` for Back or Escape and update `visible` to close the layer.
- 291fc15: Octane apps: `bake build` and `bake check` now follow a style object to its properties. `style={styles.a}`, `style={{ ...base }}`, `StyleSheet.create` entries and a computed key with a constant name are checked like a style written on the element, so a property native targets do not support fails the build at the line that sets it. Such an app built before and lost the property on native.
  
  In React and Octane, both values of a choice such as `on ? 'solid' : 'dashed'` are checked.
  
  The build no longer checks the side of a style choice that another platform runs: `Platform.OS === 'web' ? { userSelect: 'none' } : {}`, the same with `import.meta.env.BAKE_TARGET`, and a constant made from either. React apps refused such a style before.
  
  When a style object sets the same name twice, directly or through a later spread, the build checks the last value, which is the one the app uses. React apps checked the first one before.
  
  A style property set to `undefined` or `null` sets nothing, so the build no longer refuses it.
- 2f1c968: **Breaking change.** Every style rule of an app now wins over the default styles of the primitives (`View`, `Text`, `Pressable`, `TextInput`, `Image`), also a rule in a cascade layer (`@layer`). It is so on web and native, with React and Octane. Before, a layered rule could lose, for example Tailwind's `p-4` on a `Pressable`.
  
  An app whose stylesheet has no `@layer` does not change. In an app with layers, a rule that had no effect before can now apply, for example a reset like `* { padding: 0 }` in `@layer base`. Remove such a rule if you do not want it.
- 87994da: **Breaking change.** `<text>` and `<tspan>` inside an `<svg>`, which 0.12.0 drew, are refused.
  
  Text inside an SVG in your app code now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. SVG text elements that plain JavaScript creates at run time are an error on native in development. A release build leaves them out, draws the rest and writes one console error per tag. In development, an SVG loaded at run time that contains text gives one warning.
- e1f87b9: **Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch and offer something else there, such as `Linking.openURL` or a text input, or implement the view for that desktop target in your app.
  
  The build also refuses two native views with the same name or type number on every target, and names both files: rename one of them. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. In a starter app, rebuild the app. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen: set `resumable: true` in `bake.config.ts` if the wheel must work first. A node with more than 65,535 styles on a baked screen stops the build: give it fewer.
- 5db3ba9: `bake check` and `bake build` refuse the regular expression flag `v` on native targets, in the app and in its packages. Hermes does not have the flag: such an app built without an error and then stopped with a SyntaxError. A test for the flag in a `try` block with a `catch` still builds.
- d345b29: **Breaking change.** Native builds no longer emulate `document.documentElement` or `document.body` and now fail closed on literal and dynamic reads or writes (and throw a `TypeError` on dynamic native access instead of silently dropping writes). Several native roots can share one app, so a global `html`/`body` element has no clear owner. Web builds and `*.web.*` files continue to use the real DOM.
  
  Put theme classes or CSS custom properties on your app's top `<View>` (React) or `<view>` (Octane), and use the `Appearance` API for light and dark mode.
  
  Before:
  
  ```tsx
  import { useEffect, useState } from 'react';
  import { Pressable, Text, View } from '@bake-native/react';
  
  export function App() {
    const [dark, setDark] = useState(false);
  
    useEffect(() => {
      document.documentElement.classList.toggle('dark', dark);
    }, [dark]);
  
    return (
      <View className="app">
        <Pressable onPress={() => setDark((value) => !value)}>
          <Text>Toggle theme</Text>
        </Pressable>
      </View>
    );
  }
  ```
  
  After:
  
  ```tsx
  import { useState } from 'react';
  import { Appearance, Pressable, Text, View, useColorScheme } from '@bake-native/react';
  
  export function App() {
    const systemScheme = useColorScheme();
    const [override, setOverride] = useState<'light' | 'dark' | null>(null);
    const dark = (override ?? systemScheme) === 'dark';
  
    function toggleTheme() {
      const next = dark ? 'light' : 'dark';
      setOverride(next);
      Appearance.setColorScheme(next);
    }
  
    return (
      <View className={dark ? 'app dark' : 'app'}>
        <Pressable onPress={toggleTheme}>
          <Text>Toggle theme</Text>
        </Pressable>
      </View>
    );
  }
  ```
  
  `createPortal` on native targets no longer accepts `document.body` as a container; omit the container (`createPortal(children)`) or render `<Overlay>` / `<Modal>` instead.
- 44d0fab: **Breaking change.** Native builds now reject `visualViewport`. Use `useKeyboardState()` to read the keyboard height, `KeyboardController` to manage focus, and `KeyboardAvoidingView` or `KeyboardAwareScrollView` to move content. Web builds keep the browser's `window.visualViewport`.
  
  Native TypeScript definitions no longer expose CSSOM geometry measurements on element handles. Use `onLayout` for layout measurements. For a position in the window, use `ref.measureInWindow(callback)` on a `View`, `Text` or `Pressable`.
- 577e803: Add `ref.measureInWindow(callback)` returning `(x, y, width, height)` in OS window CSS pixels (including scroll offsets and transforms, aligned with `<Modal>`) on `View`, `Text`, and `Pressable` refs across `@bake-native/react` and `@bake-native/octane`.

### Patch Changes

- 18bc62e: Remove element and document listeners registered with an `AbortSignal` when the signal is aborted. Listeners registered independently remain active.
- f82a20f: The build checks every stylesheet that ends up in the app, not only the files the app imports from JavaScript. CSS that native targets cannot draw is now an error when it comes in through an `@import` (a file, a package, nested, with a layer or a media query), `composes … from`, a `.scss` or `.pcss` file, or a PostCSS plugin. The error names the file and line the rule is written on. `bake check`, the web build and the CSS reload of `bake dev` report the same.
  
  An app that calls `registerUniversalStyles` (`@bake-native/octane/renderer`), `sendStyles` (`@bake-native/core/host-runtime`) or `addStylesheet` now gets the error `css-runtime-stylesheet` on native targets. These functions are internal, and the build cannot check CSS that is added while the app runs. Import the stylesheet (`import './styles.css'`) or write a component `<style>`.
- a008b83: Report unsupported members on primitive refs and event targets during native builds. View refs expose transform, opacity and window measurement methods. Event targets retain the native element APIs.
- 18bc62e: Report unresolved dynamic imports in native app and worker bundles before Hermes compilation. The diagnostic points to the original source when a source map is available.
- c71cbc3: Apply `css.webOnly` to plain stylesheets and retain supported alternatives in `:is()` and `:where()`. Drop affected negations so filtering cannot broaden a match.
- 7d4d90f: Preserve native `@layer`, `@property`, `oklch`/`oklab`/`lab`/`lch`, and `color-mix()` in the CSS compiler instead of rewriting layers with `:not(#_...)` specificity hacks or static color lowering; align runtime inline CSS custom property validation with native CSS Color 4/5 support; enforce CSS Transforms Level 1 whole-list invalidation for CSS transform strings in `composeBakeTransformMatrix`; and wire Grid `justify-items` in native layout.
- 18bc62e: Reserve `setTransform` and `setOpacity` for `ViewRef`. Native checks now flag both methods on ordinary element refs and event targets.
- eb2862a: Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth backed by `bake-css`:
  
  - **Now works inline on native**: All `bake-css`-supported CSS properties and multi-token fallbacks that do not fit a single direct numeric/enum `STYLE_KEY` entry now route cleanly through the inline CSS text path (`border`, `borderTop`/`Right`/`Bottom`/`Left`, `boxShadow`, `isolation`, `transformOrigin`, `backdropFilter`, `textShadow`, `outline`/`outlineStyle`, `justifyItems`, `rotate`, CSS Grid inline properties such as `gridTemplateColumns`/`placeItems`, multi-value `gap`/`borderRadius`/`borderWidth`/`overflow`, `aspectRatio: '16 / 9'`, `maxWidth`/`maxHeight: 'none'`, `fit-content`/`vmin`/`vmax`, CSS Color 4 functions like `oklch(...)`, CSS-wide keywords, `Transform` builder instances in release/signal builds, the 5 missing CSS named colors, and ordered/repeated transforms).
  - **Visible behavior change for mixed inline styles on native**: Mixed inline styles in the same shorthand/longhand family — such as `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` (or `calc()` / `var()`), `{ borderWidth: 3, border: '1px solid red' }`, `{ rowGap: 4, gap: '8px 16px' }`, and `{ backgroundColor: 'red', background: 'linear-gradient(...)' }` — now follow CSS author declaration order on native instead of letting the numeric/direct property override the later CSS declaration. Unrelated numeric families remain on the O(1) numeric fast path.
  - **Now fails closed at build time and in development**: Unknown or misspelled inline style properties (`backgroudColor`), unsupported CSS properties (`userSelect`, `float`), CSS container queries (`containerType`, `containerName`, `container` — use `@media` for viewport breakpoints or `onLayout` for the size of one element), non-finite numbers (`NaN`, `Infinity`), and values rejected by `bake-css` (`border: 'banana'`, `boxShadow: 'banana'`, `gridTemplateColumns: '1fr 1ff'`, `textDecorationLine: 'wavy'`) fail native builds and throw in dev runtime (via `bake-css-lint` statically / during first-screen bake and `__bn.lintInlineStyle` dynamically in dev, with no duplicate JS CSS-value allowlist). In production builds, dev diagnostics and the property table are stripped (`0` extra dev bytes in Hermes `.hbc`) and an invalid dynamic declaration is ignored individually without crashing.
  - **Bug fixes**: Fixed `grad` angle parsing (`100grad` = `90deg`), non-finite dimension guards, lenient `textDecoration` parsing, and native `KeyboardToolbar` / `Modal` inline styles.
- 8e4cca8: A build that cannot download a FormatJS package now says why. A package that is not on npm is named with its version, the `Intl` APIs that need it and what to do; a network failure and a server error have their own messages.
- fe00f70: Stop the build when a package uses a BakeNative tag such as `<text>` without the renderer in its `peerDependencies`. The error names the file, the package and the missing peer on every target. On the web such a tag showed nothing.
- 18bc62e: Report unsupported native element and owner document members used through JSX event targets during `bake check`.
- 89d5d2d: Match browser layout for grid alignment, mixed inline and block content, line breaks, and vertically aligned icons. Native inline styles now respect currentColor, unitless line heights, and logical spacing. Native views also honor text masks, gradient background sizing, and the paint and tap order of positioned elements over text.
- 390b080: Use lowercase primitives in Octane, including `pressable` and `svg`. Shared code rejects unsupported tags and primitive CSS type selectors. Both renderers export Slider, Svg and WebView from the root.
- 2156fd4: Preserve scoped layout defaults, explicit image dimensions and inline line breaks when migrating HTML to primitives. Octane pickers and sliders support native browser controls with `appearance="native"`.
- 8a3f6c3: Refuse writing `scrollTop` or `scrollLeft` on an event's element in a native build, in React and Octane. The error names `scrollTo`, which scrolls on every target.
- f82a20f: `bake build --json` now reports the rule id, file, line and column when it refuses an element or an input type, as it does for other errors.
- 60e8a8a: `Slider` in `@bake-native/react` / `@bake-native/react/ui` and `@bake-native/octane` / `@bake-native/octane/ui` now accepts and forwards `style`, `class`, and `className` across web and native targets without clobbering internal `.bake-ui-slider` / `.bake-ui-range` classes or track/thumb styles, and default slider rules stay at zero specificity so author widths cleanly override the 160px default.
- 87994da: Accept SVG shapes in `@for`, `@if`, `@switch`, `@try`, conditional expressions and component children inside an `<svg>` in Octane. The build refused them as shapes outside an `<svg>`. Their CSS is now checked like that of any other shape, so a property inline SVG does not draw, such as `transform`, is reported there too.
- 8f07c74: **Breaking change for Octane.** `onChange` on `TextInput` now runs on every edit, not only on commit.
  
  TextInput now calls both `onChangeText(text)` and `onChange(event)` on each edit in React and Octane, matching React Native and controlled React fields. Read `event.target.value` for the full text. Octane apps that used `onChange` for commits should use `onSubmitEditing` for Return or `onBlur` for focus loss.
  
  Octane consistently treats shared `<input>` as TextInput. Shared builds now suggest the appropriate control for unsupported HTML input types such as checkbox and range.
- 52e0fd3: Native builds accept packages such as `dayjs` whose wrapper reads `self` only where `globalThis` or CommonJS is missing. A `self` that a native target would really read is still an error. `global`, Node's name for the global object, is `globalThis` for packages in a native build: `lodash` works. In app code `global` is an error that names `globalThis`, because a browser does not have it; `typeof global` stays allowed.
- 67ff857: Accept a number such as `aspectRatio: 2` in a style object. The build read it as `2px` and refused it on native targets. In Octane the same is fixed for `scale`, `tabSize`, `gridArea`, `gridRow` and `gridColumn` with their start and end forms.
- 1d9de8a: Name the replacement when an app reads geometry or scroll offsets from a View ref: `measureInWindow`, `onLayout`, `onScroll`, or `scrollTo` on a `ScrollView` ref.
- 8f4a0c5: Warn at build time and in web development mode when `<Pressable>` uses a non-flex/non-grid `display` value (such as `block` or `inline-block`), which HTML `<button>` vertically centers on web, and recommend `display: flex` (or `inline-flex`) with explicit `alignItems` and `justifyContent` for label alignment.
- Updated dependencies [18bc62e]
- Updated dependencies [a8f25be]
- Updated dependencies [55a7192]
- Updated dependencies [55a7192]
- Updated dependencies [f82a20f]
- Updated dependencies [ddb8ead]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [8a3f6c3]
- Updated dependencies [52e0fd3]
- Updated dependencies [6788003]
- Updated dependencies [55a7192]
- Updated dependencies [87994da]
- Updated dependencies [55a7192]
- Updated dependencies [2f1c968]
- Updated dependencies [4b15d25]
- Updated dependencies [e136dc2]
- Updated dependencies [8e95b21]
- Updated dependencies [a008b83]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [18bc62e]
- Updated dependencies [4571b1c]
- Updated dependencies [834c3b1]
- Updated dependencies [32a3872]
- Updated dependencies [cd2391e]
- Updated dependencies [eb2862a]
- Updated dependencies [31b3670]
- Updated dependencies [2a4fc42]
- Updated dependencies [92030e1]
- Updated dependencies [d92a6cd]
- Updated dependencies [e360be3]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [d4786fa]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [1cf6b50]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [f14528d]
- Updated dependencies [d4786fa]
- Updated dependencies [3e0b11c]
- Updated dependencies [d4786fa]
- Updated dependencies [d4786fa]
- Updated dependencies [33c8c67]
- Updated dependencies [87994da]
- Updated dependencies [e1f87b9]
- Updated dependencies [5db3ba9]
- Updated dependencies [c9bea34]
- Updated dependencies [d345b29]
- Updated dependencies [44d0fab]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [2f1c968]
- Updated dependencies [577e803]
- Updated dependencies [e56b79f]
- Updated dependencies [fe00f70]
- Updated dependencies [ef24eb6]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
  - @bake-native/core@0.13.0

## 0.12.0

### Minor Changes

- 6976504: Support arbitrarily nested CSS `calc()`, `min()`, `max()`, and `clamp()` math expressions mixed with percentages, lengths, viewport units, and `env(safe-area-inset-*)` across native layout, dynamic `gap` relayout, `@keyframes` `translate` interpolation, and 4-value image positions. Removes the obsolete `css-math-mixed` fail-closed rule while keeping non-linear percentage math fail-closed on linear-only image properties.
- e64e89a: Add dynamic item height measurement (`estimatedItemHeight`), chat timeline controls (`stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, and `ListHandle` ref), and accurate per-slot bound/unbound coordinate reporting to `bake-core` for `<List>` across Web, iOS, Android, macOS, and Windows.
- dc62587: Implement native 5-platform support for `text-underline-offset`, `font-variant-numeric` (`normal`, `tabular-nums`, `proportional-nums`, `lining-nums`, `oldstyle-nums`, `slashed-zero`), `::placeholder` (`color`, `opacity`, and `color-mix(in <space>, currentcolor <p>%, transparent)`), and outside `list-style-type` markers (`disc`, `circle`, `square`, `decimal`, `decimal-leading-zero`, `lower-alpha`/`lower-latin`, `upper-alpha`/`upper-latin`, `lower-roman`, `upper-roman`), while keeping unsupported values fail-closed.
- 0bacc96: Harden native Web/ECMA runtime APIs against WHATWG/W3C/Bun conformance suites and add missing standard globals (`Event`, `CustomEvent`, `EventTarget`, `structuredClone`, `Performance`/`PerformanceObserver` User Timing APIs, full `console.*` methods, `requestIdleCallback`/`cancelIdleCallback`, and `Float16Array` allow-list promotion).

### Patch Changes

- 07c08d4: Validate inline style CSS custom property (`--*`) values at build time and runtime instead of silently dropping unreadable or unsupported values: emit static custom properties from `styleCss()` to `bake-css-lint` (including cross-source `var()` substitution checks), reject malformed syntax and unlowered/unsupported CSS functions in `bake-css`, and enforce the same checks in `checked-host` and `encodeExtraInlineCss`.
- 72f4e6b: Propagate `-webkit-line-clamp` and `text-overflow: ellipsis` from clamping block containers through `<span>` and nested inline elements, clamp multi-run inline formatting contexts with trailing ellipsis truncation, and forward React inline `display: '-webkit-box'`, `WebkitLineClamp`, and `WebkitBoxOrient` styles on native targets.
- 02b4655: Remove all third-party UI library compat and stand-in modules (`packages/react/src/compat/*` and `packages/react/src/radix/*`, build-time third-party import substitution in `@bake-native/react/compiler`, `cmdk-*` core attributes, and `react-native-module` rule) and enforce the no-third-party-compat repository rule.
- Updated dependencies [731504a]
- Updated dependencies [6976504]
- Updated dependencies [6976504]
- Updated dependencies [f64e6ff]
- Updated dependencies [e65af80]
- Updated dependencies [6976504]
- Updated dependencies [11dec8a]
- Updated dependencies [6976504]
- Updated dependencies [f547be5]
- Updated dependencies [25fc27c]
- Updated dependencies [5ba3b4c]
- Updated dependencies [1028a98]
- Updated dependencies [1364820]
- Updated dependencies [07c08d4]
- Updated dependencies [9ef3116]
- Updated dependencies [0807f1e]
- Updated dependencies [72f4e6b]
- Updated dependencies [6045174]
- Updated dependencies [e64e89a]
- Updated dependencies [6976504]
- Updated dependencies [dc62587]
- Updated dependencies [6516bea]
- Updated dependencies [963484e]
- Updated dependencies [f69c501]
- Updated dependencies [4284737]
- Updated dependencies [02b4655]
- Updated dependencies [fa97243]
- Updated dependencies [e5a9bc7]
- Updated dependencies [67516da]
- Updated dependencies [0bacc96]
- Updated dependencies [3e97393]
  - @bake-native/core@0.12.0

## 0.11.0

### Patch Changes

- 1ee0928: Respect feature-test positions and `const` alias resolution (e.g. `const intl = globalThis.Intl; intl?.Segmenter ? new intl.Segmenter(...) : fallback`) in `intl-unsupported` and fail-closed polarity guard analysis.
- 8f3c4f3: Add deterministic `POST` request body support (`${json:...}`, `${enc:...}`, raw UTF-8 bodies up to 64 KiB), production auth hardening (`onPrepareRequest` unified native interceptor, `sensitiveHeaders` cross-origin redirect stripping, dynamic-origin auth-header exfiltration guard, and declarative cold-start `prefetch.tokenRefresh` with `on401`/`always` modes and storage persistence), and `NativeModuleRegistry` (`KvStorage`/`SecureStorage`) alignment to zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS.
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0

## 0.10.0

### Minor Changes

- 5b5632c: Strengthen native fail-closed checks with closed-by-default allow-lists and a react-doctor-style rule registry and diagnostic pipeline:
  
  - Expand `native-support.json` with closed member allow-lists for partial-spec globals (`performance`, `URL`, `console`, `crypto`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`, `DOMException`, `visualViewport`, `document`), page elements (`document.documentElement` / `document.body`), native element ref handles, API event listeners, and Node.js/`react-dom` imports.
  - Enforce polarity-aware feature guards (`typeof X === 'undefined'` no longer bypasses checks), early-return guard propagation, and `globalThis` / API `const` alias tracking.
  - Add static checks for timer string callbacks, `new FormData(form)`, unsupported `fetch`/`Request`/`Blob`/`File`/`Response` options and methods, `getComputedStyle(el, pseudo)`, tracked element handle members/events/canvas contexts, direct `<table><tr>`, Node.js built-in imports, unsupported `react-dom` imports, and Dedicated Worker member/Intl/`importScripts` calls.
  - Add declarative rule metadata, categorized diagnostic pipeline, vendor `importedVia` import-chain attribution for post-bundle `node_modules` findings, post-treeshake `react-dom` / Node.js built-in checks, and `bake check --list-rules`, `bake check --explain <rule>`, `bake check --verbose`, and `bake check --typecheck`.
- 86d7aa0: Add zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS: `bake build` / `bake check` automatically capture deterministic first-frame `fetch()` calls via differential probing into OTA-compatible `manifest.json` prefetch entries (failing closed on unbakeable calls with 8 `first-screen-fetch-*` rules and `prefetch: false` opt-out), native hosts and Web `<head>` fire safe GET/HEAD prefetches on Frame 0 before hydration, and `fetch()` transparently claims each response once.

### Patch Changes

- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- Updated dependencies [f32eed4]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - @bake-native/core@0.10.0

## 0.9.0

### Patch Changes

- 0a0bc6c: SwiftUI on Android and Windows: `bake dev` now reports the same `ui-swift-ui-target` findings as `bake build`. A SwiftUI component rendered only behind an `import.meta.env.BAKE_TARGET` branch builds in both, including when the branch is in the file that renders a component from another file. React `bake dev` no longer rejects it, and Octane `bake build` no longer rejects a guarded helper component. SwiftUI that renders unguarded still fails both, which Octane `bake dev` used to miss.
- Updated dependencies [1ad7553]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [2fe7de9]
- Updated dependencies [9c4677c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0

## 0.8.1

### Patch Changes

- 3f519e5: Native dev builds now accept the Tailwind CSS that `bake build` accepts, on iOS, Android, macOS and Windows:
  
  - `bake dev` no longer rejects Tailwind's `rounded-full` (`border-radius: calc(infinity * 1px)`). Tailwind folds that value to `2147483647px` only in a production build. The native CSS lowering now folds `calc(±infinity * <length>)` the same way.
  - `bake run <native target>` and `bake dev --once` no longer hand the native check Tailwind's source (`@source`, `@custom-variant`, `@theme`) or an empty stylesheet. They build for production and for development in one process, and Tailwind's per-file cache returned the other mode's result. Each mode now reads its stylesheets as a separate cache entry.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
  - @bake-native/core@0.8.1

## 0.8.0

### Patch Changes

- f3a2ff6: Extract static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, Intl compilation, and `@tsrx/oxc` runtime dependency out of `bake-native` into `@bake-native/compiler`.
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/core@0.8.0
