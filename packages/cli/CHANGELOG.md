# bake-native

## 0.17.0

### Patch Changes

- bf8796a: On native, `clientWidth` and `clientHeight` no longer include the border, `clientLeft` and `clientTop` are the widths of the left and top border, and `offsetLeft`, `offsetTop` and `offsetParent` count from the nearest positioned parent, as on the web. Reading one of these members now takes one call into the core instead of three.
- 8a45931: Use the configured `app.name` for macOS app bundles, Windows executables and desktop installers. Without a configured name, packaging keeps the existing Cargo or package name fallback.
  
  When `app.name` differs from the Cargo or package name, the file names change with this release:
  
  - Windows: the executable gets the new name. The generated installer stops and deletes the old one when it installs over an earlier version. A taskbar shortcut that a user pinned is not updated, so they pin the app again.
  - Windows with your own `nsis.script`: `MAINBINARYNAME` has the new name. Stop and delete the old executable in your script.
  - macOS: the `.app` gets the new name. The old `.app` stays beside the new one until the user deletes it.
- 16b2003: `bake dev` builds once for one save, also when the system reports the save again later. An error that the page in the browser repeats is printed in full once, and then only with its count. With `--json` it is one `error` record, which now has an `id`, and each count is a new event: `{"event":"errorCount","target":"web","id":1,"count":200}`.
- 0904d9c: `bake dev` for the web prints an error that the page throws in the terminal, with its file and line, and sends it as an `error` event with `--json`, as for native apps.
- 305f58d: `bake build` leaves `@font-face` rules inside `@supports not (-bake-native: true)` out of native apps: their fonts are no longer in the bundle or its manifest. Web builds keep them.
- Updated dependencies [8571692]
- Updated dependencies [8c93f4e]
- Updated dependencies [bf8796a]
- Updated dependencies [577a8e5]
- Updated dependencies [339c5bf]
- Updated dependencies [e490619]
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
  - @bake-native/compiler@0.17.0
  - @bake-native/codegen@0.17.0
  - @bake-native/bundler-vite@0.17.0

## 0.16.0

### Patch Changes

- 23e038e: Android apps can set `BakeNativeRootView.onUncaughtError` to receive each full uncaught JavaScript error on the main thread, even when the error panel is off.
- 7fc7c28: Keep the configured license name and source URL when an app supplies the missing license text for a bundled package. A license declared by the package still takes precedence.
- ebbd224: Repeated imports of a native lazy chunk that failed during initialization now reject with the original error instead of returning partial exports.
- c884bea: When an iOS or Android app replaces a built-in module, its package now lists the methods declared in the host schema. For example, if the host provides only `Linking.openURL`, `bake release check` rejects an update that requires `Linking.openSettings`.
- 4d2b301: Keep calls to built-in methods such as `Linking.openURL` in update requirements even when the build host declares them. `bake release check` now rejects those updates if the installed app lacks the method.
- 88fe7a2: Install native globals before loading app dependencies so libraries that capture Headers during import can make their first request.
- 8c31f2a: Native builds now warn when Octane Picker or Slider uses `appearance="native"`. This option selects a browser control on the web and has no effect on iOS, Android, macOS or Windows.
- 2ca4f06: Allow parallel builds to finish when another build has already published the same generated entry on Windows.
- d25a635: Reload web modules when a Vite plugin watches a file with a native source extension, such as Swift, Kotlin or Rust.
- 4a48f34: iOS: a SwiftUI `Toggle`, `Picker` or `TabView` goes back when your app does not take the new value, as a controlled checkbox does on the web. Before, the control kept the value of the tap until something else on its `Host` changed. The same is true for `Switch`, `Checkbox` and `Picker` of `@bake-native/react/ui` inside a `Host`. A `Toggle` without `isOn`, or a `Picker` or `TabView` without `selection`, keeps its own value, now also when something else on its `Host` changes. A `Switch` or `Checkbox` without `value` is off and goes back to off, as on the web and on Android. A second quick tap is never undone by the answer to the first one. Text fields, sliders and sheets work as before. `selection={null}` of a `Picker` means no choice, and the React type allows it.
  
  This needs an app that you build with this version. An app of version 0.13.0 that gets the new bundle by an update keeps its old behavior.
- Updated dependencies [f781624]
- Updated dependencies [606cc0a]
- Updated dependencies [3663801]
- Updated dependencies [cd70695]
- Updated dependencies [ce4cbd4]
- Updated dependencies [65a196c]
- Updated dependencies [b417d4b]
- Updated dependencies [43cb452]
- Updated dependencies [2295787]
- Updated dependencies [3aa81a2]
- Updated dependencies [aa61ba7]
- Updated dependencies [f63b7e0]
- Updated dependencies [18b9f8b]
- Updated dependencies [8c31f2a]
- Updated dependencies [e2e8d9a]
- Updated dependencies [aa61ba7]
- Updated dependencies [2eb08e8]
- Updated dependencies [ce02212]
- Updated dependencies [994f96a]
- Updated dependencies [b35829b]
- Updated dependencies [4a48f34]
  - @bake-native/compiler@0.16.0
  - @bake-native/core@0.16.0
  - @bake-native/bundler-vite@0.16.0
  - @bake-native/codegen@0.16.0

## 0.15.0

### Minor Changes

- da2d58e: On macOS and Windows, set `app.desktop.window.titleBar` to `'overlay'` in `bake.config.ts` and place `<Window.TitleBar>` at the top of your React or Octane app. Use its `Leading`, `Center` and `Trailing` sections for navigation, a title and actions. The window keeps its native controls and you can drag it by the empty space. Rebuild your desktop app to use the new host.

### Patch Changes

- Updated dependencies [3e34e22]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [182b1ea]
- Updated dependencies [da2d58e]
- Updated dependencies [da2d58e]
  - @bake-native/core@0.15.0
  - @bake-native/codegen@0.15.0
  - @bake-native/compiler@0.15.0
  - @bake-native/bundler-vite@0.15.0

## 0.14.0

### Minor Changes

- 334bb9c: `bake package android` now adds the feature's own Intl library when `intl` in `bake.config.ts` names `PluralRules`, `ListFormat`, `Segmenter` or another `Intl` API. The AAR carries `lib<prefix>_intl.so` for `arm64-v8a` and `armeabi-v7a`, and the host app builds nothing. Before, such a build stopped.
  
  - The build needs the Android NDK 28.2.13676358, and only with `intl`. Without it, the build stops and names the APIs.
  - An update for such a feature has to come from `bake package android` too. `bake release check` refuses an update that does not fit the library in the shipped package.
  - `bake build --target android` with `intl` stops when `package.json` declares the package (`bakenative.package`), and warns in any other project: its bundle does not name the library, so the APIs would be missing in the feature.
  - `bake package check` refuses an Intl library that needs `libc++_shared.so`.
  
  As long as the FormatJS packages are not on npm, a build with `intl` stops earlier. A feature that names none of these APIs gets no Intl library and needs no NDK.
- 1bfc244: **Breaking change.** On macOS and Windows, the modules `file-system` 2.0.0 and `sqlite` 2.0.0 keep the files of each app in folders of its own. Before, on macOS `documentDirectory` was the user's own Documents folder and `cacheDirectory` the user's own Caches folder, and all apps shared one folder for their databases. On Windows all apps shared one folder for everything. An app could read, replace and delete files of the user and of other apps.
  
  `<id>` is `app.appId` in `bake.config.ts`, or the `appId` of that platform if you set one.
  
  | macOS | Before | Now |
  | --- | --- | --- |
  | `documentDirectory` | `~/Documents/` | `~/Library/Application Support/<id>/Documents/` |
  | `cacheDirectory` | `~/Library/Caches/` | `~/Library/Caches/<id>/` |
  | `tempDirectory` | `$TMPDIR/` | `$TMPDIR/<id>/` |
  | `Sqlite.open(name)` | `~/Library/Application Support/bakenative-sqlite/` | `~/Library/Application Support/<id>/sqlite/` |
  
  | Windows | Before | Now |
  | --- | --- | --- |
  | `documentDirectory` | `%LOCALAPPDATA%\BakeNative\Documents\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\Documents\` |
  | `cacheDirectory` | `%LOCALAPPDATA%\BakeNative\Cache\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\Cache\` |
  | `tempDirectory` | `%TEMP%\bakenative-tmp\` | `%TEMP%\BakeNative\<id>\` |
  | `Sqlite.open(name)` | `%LOCALAPPDATA%\BakeNative\sqlite\` | `%LOCALAPPDATA%\BakeNative\apps\<id>\sqlite\` |
  
  iOS, Android, the web and sandboxed macOS apps keep their folders.
  
  **What you do:** run `bake module upgrade file-system` and `bake module upgrade sqlite`. Your app keeps the old folders until you do. BakeNative moves nothing, because the old folders also hold files of others. If your app already has files there, copy the ones that your app wrote. Copy a database together with its `-wal` and `-shm` files while no app has it open. In development, `Sqlite.open` writes one warning when the database is in the old folder and not in the new one.
  
  **Without an `appId`:** `bake dev` uses `com.bakenative.app.` and the name in your `package.json`, without its scope and punctuation. `@acme/my-app` becomes `com.bakenative.app.myapp`. Projects that get the same id share their folders, so set `app.appId`. A release build without an id is still refused. A program that was built without BakeNative's build uses a temporary folder and writes a warning that nothing is kept.
  
  A folder is now made by the first call that names something in it, not when the app starts.
  
  `module.json` can have `upgradeNotes`: `bake module upgrade` prints the text of each version that the app passes.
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
- ef01a2a: **Breaking change.** `<Host matchContents>` of Universal UI is as wide as its content on every target, and never wider than its parent. On iOS, Android, macOS and Windows it filled its parent before; on the web, where it was an `inline-block`, it now starts a line of its own. To keep the full width, leave `matchContents` out.
  
  On iOS, a SwiftUI `<Host matchContents>` in a box narrower than its content is now as tall as the wrapped content. Before, it had the height of the unwrapped content.
- 12c95b7: **Breaking change.** Every native module and view that an app adds with `bake add` is now in the app, used or not. An over-the-air update brings JavaScript only, so it can call them later. Before, a build left out the ones that the code did not use yet.
  
  An iOS build now needs the usage text of every installed module. Without it the build stops and names the line to add to `bake.config.ts`, for example `permissions: { microphone: 'Record a voice note.' }`. Write `microphone: false` when the app will not ask for it. On Android the same case is a warning.
  
  An error in the native code of an installed module now stops the build before the app calls the module. `bake package ios` and `bake package spm` stop when the app has its own views in `native/views`, also when no screen shows them, and name the views to remove. On macOS and Windows the app's own copy of a built-in module, such as `Linking`, is compiled in when it has methods that the host lacks. Its methods then replace the built-in ones. A view in Rust or a module that the prebuilt desktop host cannot take stops `bake package`.
  
  Android apps get the `VIBRATE` permission with the built-in haptics, and `ACCESS_NETWORK_STATE` with the `Network` module. Neither shows a prompt.
  
  `@bake-native/codegen` no longer exports `FIRST_PARTY`, `moduleUnits`, `FirstPartyModule` and `ModuleUnit`: `Clipboard`, `Linking` and `Share` are in every host and have no build unit. The new `installedViews` gives the views that are in a binary. In `@bake-native/compiler`, the text of the rule `permission-missing` names the installed modules and the way out with `false`.
- 4afb3c6: **Breaking change.** `bake package android` and `bake run android` stop with an error when `intl` names an `Intl` API (`PluralRules`, `ListFormat`, `Segmenter` or another) and the package does not contain the app's Intl library.
  
  As long as the FormatJS packages are not on npm, a build with `intl` stops earlier, with the message that the package is not on npm.
  
  To keep a fallback of your own, leave the API out of `intl` and ask first: `if (typeof Intl.PluralRules !== 'undefined')`. The build then goes on without the API. It does not go on for `try { new Intl.PluralRules() } catch { … }`.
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
- 297decc: `matchMedia` works on iOS, Android, macOS and Windows, in plain JavaScript and in every renderer. It asks the engine that decides `@media`, so a query has one answer in CSS and in JavaScript. `change` events come after the styles have the new value.
  
  React's `useColorScheme()` and `Appearance` follow the device on native targets. They always said `'light'` before.
  
  - A first render that reads the color scheme makes a first screen for light mode only. In dark mode the app starts from JavaScript instead of showing light first, and the build says so. CSS `@media (prefers-color-scheme: dark)` keeps the instant first screen in both modes.
  - macOS and Windows run the first render in the color scheme of the system. It was light, and the styles changed when the window opened.
  - Android: a root with its own light or dark setting keeps it when the activity changes. A root that the app makes before it adds it takes a change that came in between.
  - A bundle that uses `matchMedia` needs a host of this version. An older one refuses it.
- 3bc5a22: **Breaking change.** iOS, Android, macOS and Windows apps open in the user's language, and the writing direction follows that language, never the device.
  
  - An app without a right-to-left language in `locales` stays left to right on an Arabic or Hebrew device. **What to do:** an app that translates by itself lists its languages in `locales`, for example `locales: ['en', 'ar']`, and picks its texts with `locale()`.
  - `bake build` stops for a native target when an app with more than one language has no `name` in its `package.json`: the saved choice is stored under it. **What to do:** add a `name`. Apps made with `create-bake-app` have one.
  
  `locale()` is the first of the user's languages that `locales` in `bake.config.ts` has, and `setLocale()` saves the user's own choice for the next launch, as on the web. An app that embeds a BakeNative screen can give the language itself: `BakeNativeRootView.language` on iOS and Android, `DesktopAppConfig.language` on macOS and Windows.
  
  `Intl` without a language follows the system on every target. Pass `locale()` to format in the app's language.
  
  First screens are still baked in the first tag only. In another language the app shows its first screen when JavaScript has rendered it.
- f69358a: **Breaking change.** Native targets no longer take the file that an npm package has for browsers. iOS, Android, macOS and Windows have no page, so a file that calls `document` failed there.
  
  - **Which file a native target takes:** the package's file for `bake-native`, then its file for `react-native` if that runs without React Native, then the default file. It is one choice for the whole package. The web takes the same files as before.
  - **What you see:** when a package has a file for browsers and your app gets the default one, the build prints one line with both names.
  - **What to do:** a default file that needs Node.js now fails the build, for example `node-fetch` 2 or `ws` 8. Call the global `fetch()` or `WebSocket` in your own code. If a library imports the package, point its name at a file of your app that passes on the global one, with an alias in `bake.config.ts`:
  
  ```ts
  vite: { resolve: { alias: { 'node-fetch': fileURLToPath(new URL('./src/node-fetch.cjs', import.meta.url)) } } },
  ```
  
  The guide "Vite" shows that file.
  
  A package that passes on a name from a Node.js module (`export { randomFillSync as default } from 'node:crypto'`) now gets the same message as one that imports it. Before, the build stopped with a missing export.
- 613fc3c: **Breaking change.** `bake package ios`, `android` and `spm` stop when nobody brings the native code of a module or view in `native/<name>`. Before, the package left it out without a word, and `bake release check` counted it as present.
  
  - **The host app brings it:** name it in `package.json`, for example `"bakenative": { "package": { "id": "com.example.checkout", "requires": ["Greeter"] } }`. The error prints this line with your names, and with your current id if the block is new. `bake release check` prints which of these modules an update uses.
  - **The iOS package brings it:** `"modules": ["native/greeter"]`. `modules` takes a list of folders now, and leaves out tests, macOS files and generated contracts. A folder that does not exist is an error.
  - **The iOS package registers the modules it compiles in,** before `configure` runs. Until now the host had to register them as well. A host that still does keeps its own. A class whose `init` needs arguments stops the build, unless `requires` names its module.
  
  `bake release check` refuses an update that shows a view of `native/<name>` which the installed app does not have. Before, it passed. Against a package from an older version it can only warn.
  
  `bake package android` now stops for the app's own views in `native/views`, as `ios` and `spm` do.
- de93cbe: **Breaking change.** The build now stops at this CSS on the page itself. Native targets left it out without a word before:
  
  - On `html`, `body`, `:root` and `#root`: `opacity` below 1, `transform`, `translate`, `rotate`, `scale`, `backdrop-filter`, `clip-path`, transitions and animations. Put the declaration on a `View` in `#root` that holds the page.
  - On `#root`: `overflow` other than `visible`. Put a `View` with this `overflow` in `#root`. `overflow` on `html` and `body` stays as it is.
  
  Container queries are no longer supported. `@container`, `container`, `container-type` and `container-name` are build errors now. Size queries in a stylesheet worked on native before, so a layout that uses them has to be rewritten: use `@media` for the size of the window, or `onLayout` for the size of a box.
  
  To keep such CSS for the web only, wrap it in `@supports not (-bake-native: true)`.
- f67fe14: iOS and Android apps now tell JavaScript which methods their native modules have, as macOS and Windows apps do. Before, `hasNative('Linking.anything')` was `true` on a phone for every method of a module that the app has.
  
  - `hasNative('Storage.keys')` is now `false` on iOS, and reading such a method from `NativeModuleRegistry` gives `undefined` or throws `E_UNKNOWN_FUNCTION`.
  - It covers the built-in modules and the app's own modules that are registered as an object: with a contract from `.native.ts`, or written with `ModuleDefinition`. A copy such as `native/linking` replaces the whole list of the built-in module. A module that the app registers with only a handler, such as `registerModule("Greeter") { … }`, has no list: every name stays `true`. A module that is only constants names those. The values of constants are read when they are registered. A later change of the map is not seen.
  - Each root has its own list. A module that you register again while its page runs changes its methods and constants for that page at once. On Android, a handler can also be registered from another thread. A name that is new after the page has started is known only in a new root view, as before.
  - `bake release check` counts `hasNative` on iOS and Android as on macOS and Windows: a call of a built-in method behind it does not need the method in the installed app.
  - An app from 0.13.0 has no list. An update built with this release carries the names of the built-in methods that came after 0.13.0, so `hasNative` is `false` for those. Every other name stays `true`, also a misspelled one and a method that the platform never had, such as `Storage.keys` on iOS. Limit: when such an app registers its own handler as `Linking`, the methods that came after 0.13.0 answer `false` even when the handler has them. Ship a new app version before an update calls them.
  - `Linking.openURL`, `Linking.openSettings` and `Share.share` print one console warning when the app has no native part for them. Before, they did nothing without a word. What they return is unchanged, and a call behind `hasNative` stays silent.
- aed2281: **Breaking change.** Native now refuses some styles that built before, in React and in `StyleSheet.create`: `borderStyle: 'dashed'`, `borderStyle: 'dotted'` and `textAlign: 'justify'`. Native drew a solid border and lines that were not justified. Use `borderStyle: 'solid'` and another `textAlign`. The types no longer offer the old values.
  
  A style object of a React component now takes the same values as a stylesheet: `{ height: '100vh', gap: '1rem', padding: '8px 16px', aspectRatio: '16 / 9', color: 'oklch(0.55 0.2 250)' }`. The build refused everything but numbers, percentages and a few keywords. `StyleSheet.create` in Octane had the same limit and takes them too. The types accept these values as well.
  
  A length without a unit (`'120'`), an unknown unit (`'12foo'`) and a negative size still stop the build. A native development bundle now refuses them at run time in React and Octane, with one message. It also refuses a value with an open quote, comment or bracket, a shadow number as text, and a `shadowOffset` with one number.
  
  A browser no longer checks most CSS text that is known only at run time. Written in the source, `transform: 'skewX(10deg)'` is refused for every target, a web build too. Known only at run time, the browser applies it. In development, React and `StyleSheet.create` still throw for a value of the wrong type, such as `NaN`.
  
  A font size or line height with a unit no longer becomes `NaNrem`, a text `flex` such as `'1 1 0%'` is no longer dropped, and a `padding` or `margin` of several sides no longer lands whole on each side.
  
  **Breaking change.** A style value can no longer contain `!important`. The build and a development bundle refuse it in React and Octane, in custom properties too. A server wrote it into the HTML, where it applied, and React's client ignored it. Put the declaration into a class.
  
  A text for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `borderRadius` or the border width, style and color now stays one value. On the web, one that is not valid CSS sets nothing: `{ paddingTop: 4, padding: 'wide' }` keeps the top padding of 4. Before, each side got a part of the text. A text that becomes invalid leaves the old value there, as on a plain `<div>`. In React too, a `var()` can stand next to a side of its own, such as `{ padding: 'var(--gap)', paddingTop: 4 }`: the later one wins. On the web, a change of one of the two no longer resets the other.
  
  In Octane on native, a `flex` text without a basis, such as `'1'` or `'2 1'`, now has the basis `0%`, as in a stylesheet and in React. It was `0px`, and an item with `overflow: 'hidden'` disappeared in a column without a height. A `flex` text that is not valid CSS, such as `'-1 1'`, now sets nothing there. The number `flex: 1` keeps the basis `0px`.
  
  On the web, a changed number for `flex` costs about 0.2 microseconds more per element in the browser. It is written as the whole `flex` text now, not as `flexGrow` alone, so a refused text after it keeps the number.
- 7e69b58: `app.splash` takes a `dark` variant with its own `image` and `backgroundColor`, for the launch screen while the system is in dark mode. An app without it builds the same files as before.
- 86a2617: **Breaking change.** The build now reports CSS that native targets silently ignored on inline SVG.
  
  - Move `stroke-dasharray` and `stroke-dashoffset` from CSS to the shape's SVG attributes, such as `<path strokeDasharray="4 2" strokeDashoffset="1" />`.
  - Remove transitions such as `transition: fill 1s` or `transition-property: fill, stroke`. On native targets these paints change at once. To fade the whole icon, transition `opacity` on a wrapping `View`.
  - Lists that include an animated property or `all` can still name `fill`, `stroke`, `stroke-dasharray` and `stroke-dashoffset`. Those entries have no effect on native targets. Tailwind's `transition-colors` still works.
  
  Native targets now apply CSS `opacity` and `display: none` to individual shapes and groups inside inline SVG. Check any rules that previously left those shapes visible.
- 806b176: iOS: a SwiftUI `Menu` can open from a view of your app. Put the view in `<Menu.Label>` (or `MenuLabel`), as in `ContextMenu.Trigger`: `<Menu label="More"><Menu.Label><BakeView>…</BakeView></Menu.Label>…</Menu>`. The `label` of the `Menu` is then what VoiceOver reads, so a missing or empty one is a build error. Nothing inside the label takes a touch of its own. A `systemImage` on such a `Menu` would not be seen, so it is a build error too.
- 297decc: **Breaking change.** `class` and `className` on the `Slider` of `@bake-native/react/ui` and `@bake-native/octane/ui` are a build error on iOS. Inside a `Host`, SwiftUI draws that slider, and the class did nothing without a word. Use `style`, or `Slider` from `@bake-native/react` or `@bake-native/octane` outside a `Host`. The other targets take the class as before.
- 4afb3c6: **Breaking change.** The role of a `Switch` never changes how it looks. With `accessibilityRole="radio"` or `"checkbox"` it is drawn as a switch and takes the room of a switch on every target. Before, the web showed the browser's own checkbox, and Octane a radio button; iOS, Android, macOS and Windows drew a switch in the box of a checkbox. The role still reaches screen readers.
  
  **What to do:** draw a radio button with a `Pressable`, and put the ring and the dot in it:
  
  ```tsx
  <Pressable accessibilityRole="radio" accessibilityLabel="Compact" accessibilityState={{ checked: compact }} onPress={() => setCompact(true)}>
  ```
  
  The browser no longer clears the other buttons of the same `name`, so the app's own state decides which one is checked. In a form that the browser submits, put the chosen value in the request yourself. To keep the browser's own checkbox on the web, give the `Switch` the class `native`.
  
  A plain `<input type="checkbox" role="switch">` on a web page is no longer drawn as a switch. Use `Switch`.
  
  `bake migrate` reports `<input type="radio">` as manual work. Before, it wrote a `Switch`.
  
  A checkbox that `bake migrate` turned into a `Switch` now looks like a switch on the web too, as it already did on native. The migration of a checkbox stays as it is.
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
- 12df91c: An app can draw behind the status bar. Set `viewportFit: 'cover'` in `bake.config.ts` and pad the content with `env(safe-area-inset-*)`. The app's own page then fills the screen on iOS and on Android 11 and newer, and the web page gets `viewport-fit=cover`. Without the key nothing changes. A screen inside another app does not change either: its host decides with `ignoresSafeArea`.
- 9ce8682: **Breaking change.** On the web, an open `<Modal>` or `<Overlay>` is now above the whole page, as on iOS, Android, macOS and Windows. The `opacity`, `transform`, `filter`, `overflow` and `zIndex` of its parents no longer fade it, move it, clip it or let clicks through to other content.
  
  What can change in your app:
  
  - A toast or another element that the page draws outside the app is now below an open layer, whatever its `z-index` is. Show it from the app instead, in an `<Overlay>` with a higher `level`.
  - When a modal and another modal inside it open in one change, the inner one is on top, has the focus and gets Escape. Before, Escape closed the outer one.
  - A layer with a lower `level` than the modal it is inside is now under that modal.
  - Content that mounts while a modal is open is hidden from the keyboard and screen readers until the modal closes.
  
  This needs Chrome 114, Firefox 125 or Safari 17.4. Older versions of Chrome and Firefox keep the place that the layer had before. The error screen of `bake dev` stays above open layers.

### Patch Changes

- fc6b4a7: Generate iOS project settings from the current build so added or removed frameworks take effect immediately.
- 642b827: `bake dev -t web` asks the disk far less often on a large app. An import can mean many names (`Screen.web.tsx`, `Screen.tsx`, `Screen/index.tsx`, …), and it asked for every one of them; now it lists each folder once per build. In an app with 1,272 source files, the first page took about 6,600 disk requests instead of about 258,000. A platform file that you add or delete still counts from the next build on.
- 49f1101: `bake dev` keeps the page of the web target when you add a file, also when the same save imports it. Before, every new or deleted file compiled the whole app again and reloaded the page, which lost the state of the screen. Now only the modules that the file changes are compiled: those with an import that leads to another file, those with an `import.meta.glob` pattern that matches other files, and the stylesheets.
  
  A change to `paths` in `tsconfig.json` now reaches the running web target. Before, it needed a restart.
- abf7102: `bake dev` on web no longer reports a save as shown while the page still has the text of the save before it. This could happen when a save that changed nothing on the page was followed at once by another one.
- 289b768: A function may now hand on a global that native targets do not have, when every caller checks the result: `const fonts = () => globalThis.fonts; fonts()?.size` builds. The same holds for a value that is passed to a function which checks its parameter. Before, the build refused the read itself, also in libraries whose callers were all safe.
  
  A caller that uses the value without a check is still refused, and the message now stands at that caller with the repair, `fonts()?.add`. The build also still refuses a function whose callers it cannot all see: one that is exported from the bundle, passed on, stored on an object, written twice, or that calls itself.
- bfa06cc: Name every part of the FormatJS library in the `THIRD_PARTY_NOTICES` of an app with `intl`: each Rust crate in the version that was built, the Rust standard library, libc++ on Android, and the Unicode language data. Before, one MIT entry stood for all of it.
- f71bab7: A native build no longer leaves out `fetch()`, `crypto`, `WebSocket`, `matchMedia()` or the dialogs when code hands the global object on, for example `function load(g) { return g.fetch(url); } load(globalThis)`. Before, the full `fetch()` or `WebSocket` was missing in such an app, and no message said so.
  
  Where the build cannot follow the global object, for example in a property, a list or a call of an unknown function, or cannot tell which name is read from it, it now includes all of them. Such an app grows by about 100 KB. An over-the-air update of it also asks for all of them in the host app, so a host app that is too old does not take the update.
- 97a3f80: `WebSocket` and `matchMedia()` now work on native targets when code reads them from a variable that holds the global object, for example `const root = typeof window !== 'undefined' ? window : globalThis; new root.WebSocket(url)`. Before, the build left them out without a word, and the call failed when the app ran. An update that uses `fetch()` or `crypto` this way now also names them in its manifest, so an app that is too old for them does not take the update.
  
  The build follows variables, `? :`, `||`, `??`, a function that returns the global object, `Function('return this')()`, and the arguments and results of the functions it is handed to.
- 154e449: An app that uses `useColorScheme()`, `Appearance` or `StatusBar` now builds for a target that one of its native modules does not support, when the app calls that module optionally or the module declares `unsupported: 'noop'`. The build counted a call behind `if (!hasNative(module + '.' + method)) return` as a use of every module in the app. A call without such a check still stops the build.
- 913a1a8: Preserve inline text box padding, borders, rounded backgrounds, and run geometry across native hosts by inheriting ancestor font families/synthesis for anonymous inline runs and emitting shared `INLINE_BOX` and `INLINE_TEXT` paint commands from `bake-core` to GPUI, UIKit, and Android.
- f71bab7: Two repairs for a route with `lazy` on native targets:
  
  - The build no longer stops with "could not evaluate the initial native bundle for the layout check: Unexpected token ')'" when `lazy` is the last option of the route.
  - `lazy: () => import('./About').then((m) => ({ default: m.About }))` no longer calls `.then` on the loaded module, which failed when the route opened.
- c7bcace: The prebuilt macOS host can now load native modules that use local XCFrameworks with a static C archive and a Clang module map. The plugin rebuilds when the selected archive or its headers change.
- 0f2ecb1: macOS packages now include a shared microphone usage description in Info.plist and enable audio input with default hardened signing. Set microphoneUsageDescription on the mac target to override the message or use false to opt out. Custom entitlements remain under the app's control.
- 7e69b58: A native build accepts a minified library that asks whether a global exists before it uses it. A minifier writes `typeof window !== 'undefined'` as `typeof window < "u"`, and the build refused the use behind that test. A test with a text in backticks counts as well.
- 5fc38fe: A native bundle carries `fetch()` only when the app uses it. Before, BakeNative's own code brought it into every bundle. `URL`, `URLSearchParams`, `AbortController`, `AbortSignal` and `DOMException` are in every bundle and no longer bring `fetch()` with them.
  
  `structuredClone()` of a `Blob` or `File` throws a `DataCloneError` when the app has no `Blob` or `File` constructor. Before, it returned an empty object.
- fc6b4a7: Make TextEncoder and TextDecoder available to app modules during layout preview and prefetch, before the renderer loads.
- daba179: `Slider` takes `aria-hidden`, from the root of the package and from `/ui`, on all five platforms. Screen readers then skip the slider. Before, the prop was a build error, and a spread that held it was ignored without a word. A `Slider` inside a `Host` on iOS needs an app built with this version: an update for an older app leaves it visible to VoiceOver.
- 5f250a4: Name every crate inside the Rust standard library in `THIRD_PARTY_NOTICES`. `addr2line`, `object`, `miniz_oxide` and `adler2` were missing, because Rust's own notice leaves them out. Building a runtime from a source checkout now needs `rustup component add rust-src`.
- de7b91b: `bake dev` builds the shadcn starter for iOS, Android, macOS and Windows again. Tailwind puts brackets around the condition in development, `@supports (not (-bake-native: true))`, and the native build read the web-only rules behind it as native ones.
- de93cbe: A build no longer asks for the permissions of native methods that the app may never call. An app that only picks photos with `ActivityResult` stopped with "permission camera is required", because `StatusBar` and `Linking` called their native modules by a computed name, and the build counted that as a call to every method of every module. `permissions: { camera: false }` did not help.
  
  Now only a call that names its method stops the build, or a call that names a module which needs the permission for every method, such as `native.Location[name]()`. For a call with a computed module or method name, `permissions: { camera: false }` settles it. Without an answer, Android builds warn and say where the call is, and iOS builds ask for the text as for every installed module. The manifest lists such permissions in `unclearPermissions`, and `bake release check` warns when the installed app does not have them.
  
  Such a call also no longer stops the build with "the bundle calls X" for an installed module that has no code for the target.
  
  **The build now checks permissions for each target on its own.** A permission that one target declares also counted for the other, even when the other one sets it to `false`. So `{ target: 'android', permissions: { camera: false } }` beside a shared `camera` built an Android app that calls the camera without its permission. Such a call now stops the build. A package states only the permissions of its own target in `provides.permissions`, so `bake release check` refuses an update that needs another one. Version 0.13.0 has this fault for direct calls. iOS wants no text for `notifications`, so an iOS build no longer asks for that entry; `false` still refuses them.
  
  A call to a method whose permission is set to `false` still stops the build, and the message now names the call. `bake package` no longer refuses a module that the code checks for first, for example with `hasNative('StatusBar')`.
  
  The build now names `StatusBar` in `optionalNativeModules` of the manifest when the app uses it, so the update fingerprint of such an app changes once.
  
  A view in `native/<name>`, such as `CameraView` from `bake add camera-view`, now needs its permission when the app shows it. Without one, or with `false`, both the iOS and the Android build stop and name the place. The manifest lists it in `requires.permissions`, so `bake release check` refuses an update that shows the scanner in an installed app without the camera.
- d297aa7: The layout dump of `bake inspect` lists the elements inside a custom native view, each with its own box. `bake verify` still treats such a view as one: it does not judge what is inside.
- f5fc4db: Web: a production build registers the web side of an app's native modules before any code of the app runs. In an app that loads parts of itself with `import()`, the bundler could move a screen into a file that ran earlier, and the page stayed empty with "native.<Name> is not available on web". An app with web modules now has one more JavaScript file, `web-modules-<hash>.js`.
- fc6b4a7: Match workspace packages without a version to their configured license notices so builds only warn about missing notices.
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
- Updated dependencies [a8858ee]
- Updated dependencies [69c364a]
- Updated dependencies [334bb9c]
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
- Updated dependencies [0f2ecb1]
- Updated dependencies [86a2617]
- Updated dependencies [782ef24]
- Updated dependencies [55c8dfc]
- Updated dependencies [aed2281]
- Updated dependencies [baa5692]
- Updated dependencies [ad4dba3]
- Updated dependencies [ad4dba3]
- Updated dependencies [fd3aa95]
- Updated dependencies [49f1101]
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
- Updated dependencies [289b768]
- Updated dependencies [5438b33]
- Updated dependencies [daba179]
- Updated dependencies [f71bab7]
- Updated dependencies [97a3f80]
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
- Updated dependencies [a631b52]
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
- Updated dependencies [7e69b58]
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
- Updated dependencies [f69358a]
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
- Updated dependencies [2367544]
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
- Updated dependencies [297decc]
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
- Updated dependencies [806b176]
- Updated dependencies [12df91c]
- Updated dependencies [fc6b4a7]
- Updated dependencies [9c5cf95]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [8762e65]
- Updated dependencies [f5fc4db]
- Updated dependencies [2213540]
- Updated dependencies [d150e20]
- Updated dependencies [9ce8682]
- Updated dependencies [fc6b4a7]
- Updated dependencies [daba179]
- Updated dependencies [fc6b4a7]
  - @bake-native/core@0.14.0
  - @bake-native/codegen@0.14.0
  - @bake-native/compiler@0.14.0
  - @bake-native/bundler-vite@0.14.0

## 0.13.0

### Minor Changes

- 1ed63b8: Build Android apps for 32-bit ARM phones: the CLI, the generated Gradle module and the runtime AAR accept `armeabi-v7a` next to `arm64-v8a` and `x86_64`. `bake package android --standalone` still builds `arm64-v8a` and `x86_64` by default; choose the ABIs with `BAKE_ANDROID_ABIS`. A host that compiles the generated Android module for an app that needs the FormatJS `Intl` library stops with a clear message for an ABI its FormatJS SDK has no library for. An app bundle still delivers one architecture to each phone.

  **32-bit ARM is experimental:** the AAR now also has an `armeabi-v7a` library. Its core tests pass as a 32-bit program, but no complete app has run on a 32-bit system yet (#489). A host app without `abiFilters` packs this library: its universal APK grows by about 8 MB, and phones that were refused before may be able to install it. Until it is proven, leave it out with `ndk { abiFilters += listOf("arm64-v8a") }`. The lowest Android version is still 10 (API 29).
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
- d36ca89: Publish shared React JSX under the `bake-react` export condition with a `bakeNative.intrinsics` range. BakeNative checks the range and supplies the app's primitives on web and native. Libraries with a renderer peer can also use lowercase tags.
- 7be2f23: Preserve source tag default styles in `bake migrate-primitives` when converting HTML tags and React Native `View` to BakeNative primitives, resolving inline styles, Tailwind utilities, `<style>` blocks, and CSS resets (including Tailwind Preflight) first and leaving uncertain dynamic expressions untouched with a report.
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
- 33c8c67: **Breaking change.** A build now refuses a CSS `filter` that draws something, such as `blur(4px)` or `brightness(0.95)`, with `css-filter-function`. It does so for every target, the web included. This removes `filter` on a box without children, which worked before, including `blur()` and `drop-shadow()` on Android. `filter: none`, a filter without effect such as `blur(0)`, and `backdrop-filter: blur()` still pass.
  
  To keep a filter on web, add the `css.webOnly` line that the error prints for a named Tailwind class, such as `'--tw-brightness'`. Wrap a rule you wrote yourself in `@supports not (-bake-native: true)`.
- 87994da: **Breaking change.** `<text>` and `<tspan>` inside an `<svg>`, which 0.12.0 drew, are refused.
  
  Text inside an SVG in your app code now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. SVG text elements that plain JavaScript creates at run time are an error on native in development. A release build leaves them out, draws the rest and writes one console error per tag. In development, an SVG loaded at run time that contains text gives one warning.
- e1f87b9: **Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch and offer something else there, such as `Linking.openURL` or a text input, or implement the view for that desktop target in your app.
  
  The build also refuses two native views with the same name or type number on every target, and names both files: rename one of them. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. In a starter app, rebuild the app. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen: set `resumable: true` in `bake.config.ts` if the wheel must work first. A node with more than 65,535 styles on a baked screen stops the build: give it fewer.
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

### Patch Changes

- 87994da: Report every unsupported ref member of an Octane file in one build. Before, a build named only the first.
- 52e0fd3: An Android card loads its first screen at its own size. `loadBundle` and `loadBundleFromAssets` with 0 x 0 wait for the first layout, and the `createView` of a packaged feature does the same instead of using the display size.
  
  A prefetch made with `initialProps` that change before the app starts is no longer handed to the app.
- f82a20f: The build checks every stylesheet that ends up in the app, not only the files the app imports from JavaScript. CSS that native targets cannot draw is now an error when it comes in through an `@import` (a file, a package, nested, with a layer or a media query), `composes … from`, a `.scss` or `.pcss` file, or a PostCSS plugin. The error names the file and line the rule is written on. `bake check`, the web build and the CSS reload of `bake dev` report the same.
  
  An app that calls `registerUniversalStyles` (`@bake-native/octane/renderer`), `sendStyles` (`@bake-native/core/host-runtime`) or `addStylesheet` now gets the error `css-runtime-stylesheet` on native targets. These functions are internal, and the build cannot check CSS that is added while the app runs. Import the stylesheet (`import './styles.css'`) or write a component `<style>`.
- 18bc62e: Report unresolved dynamic imports in native app and worker bundles before Hermes compilation. The diagnostic points to the original source when a source map is available.
- 14c382a: Web builds now report unsupported elements and styles using the same checks as native builds.
- 291fc15: `bake dev` builds saves made together once, also on a busy machine. Before, changes that were read late started a second build.
- d378bb7: `@bake-native/debugger-frontend` no longer contains Lighthouse and React DevTools, which no BakeNative page uses, and its notices list the third-party code that is in it. The notices of `@bake-native/react`, `create-bake-app`, the Android runtime and the desktop hosts name the copied sources and icons that were missing. For code under MPL-2.0, the notices say where its source is.
- eb2862a: Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth backed by `bake-css`:
  
  - **Now works inline on native**: All `bake-css`-supported CSS properties and multi-token fallbacks that do not fit a single direct numeric/enum `STYLE_KEY` entry now route cleanly through the inline CSS text path (`border`, `borderTop`/`Right`/`Bottom`/`Left`, `boxShadow`, `isolation`, `transformOrigin`, `backdropFilter`, `textShadow`, `outline`/`outlineStyle`, `justifyItems`, `rotate`, CSS Grid inline properties such as `gridTemplateColumns`/`placeItems`, multi-value `gap`/`borderRadius`/`borderWidth`/`overflow`, `aspectRatio: '16 / 9'`, `maxWidth`/`maxHeight: 'none'`, `fit-content`/`vmin`/`vmax`, CSS Color 4 functions like `oklch(...)`, CSS-wide keywords, `Transform` builder instances in release/signal builds, the 5 missing CSS named colors, and ordered/repeated transforms).
  - **Visible behavior change for mixed inline styles on native**: Mixed inline styles in the same shorthand/longhand family — such as `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` (or `calc()` / `var()`), `{ borderWidth: 3, border: '1px solid red' }`, `{ rowGap: 4, gap: '8px 16px' }`, and `{ backgroundColor: 'red', background: 'linear-gradient(...)' }` — now follow CSS author declaration order on native instead of letting the numeric/direct property override the later CSS declaration. Unrelated numeric families remain on the O(1) numeric fast path.
  - **Now fails closed at build time and in development**: Unknown or misspelled inline style properties (`backgroudColor`), unsupported CSS properties (`userSelect`, `float`), CSS container queries (`containerType`, `containerName`, `container` — use `@media` for viewport breakpoints or `onLayout` for the size of one element), non-finite numbers (`NaN`, `Infinity`), and values rejected by `bake-css` (`border: 'banana'`, `boxShadow: 'banana'`, `gridTemplateColumns: '1fr 1ff'`, `textDecorationLine: 'wavy'`) fail native builds and throw in dev runtime (via `bake-css-lint` statically / during first-screen bake and `__bn.lintInlineStyle` dynamically in dev, with no duplicate JS CSS-value allowlist). In production builds, dev diagnostics and the property table are stripped (`0` extra dev bytes in Hermes `.hbc`) and an invalid dynamic declaration is ignored individually without crashing.
  - **Bug fixes**: Fixed `grad` angle parsing (`100grad` = `90deg`), non-finite dimension guards, lenient `textDecoration` parsing, and native `KeyboardToolbar` / `Modal` inline styles.
- 8e4cca8: A build that cannot download a FormatJS package now says why. A package that is not on npm is named with its version, the `Intl` APIs that need it and what to do; a network failure and a server error have their own messages.
- a855d91: Use lowercase primitive tags in React and Octane starters. `bake migrate-primitives` now converts HTML and imported primitive components to these tags, removes unused imports, and preserves generic lists and browser-only files.
- fe00f70: Stop the build when a package uses a BakeNative tag such as `<text>` without the renderer in its `peerDependencies`. The error names the file, the package and the missing peer on every target. On the web such a tag showed nothing.
- 89d5d2d: Match browser layout for grid alignment, mixed inline and block content, line breaks, and vertically aligned icons. Native inline styles now respect currentColor, unitless line heights, and logical spacing. Native views also honor text masks, gradient background sizing, and the paint and tap order of positioned elements over text.
- 8866952: Correct the documentation of `locales`, `locale()` and `setLocale()`: on iOS, Android, macOS and Windows, `locale()` is always the first tag of `locales`, first screens are baked in that tag only, and `setLocale()` saves nothing. Only the web follows the user's languages and a saved choice.
- 18bc62e: Apply CSS `:active` to pressed elements and their ancestors in native views, dialogs, and sheets. Clear the state when a press ends or is cancelled.
- 390b080: Use lowercase primitives in Octane, including `pressable` and `svg`. Shared code rejects unsupported tags and primitive CSS type selectors. Both renderers export Slider, Svg and WebView from the root.
- fe00f70: Run Octane hooks in plain `.ts` and `.js` modules on native targets. The build no longer stops with `"hookSlots" is not exported`, and `bake dev` reloads such a module without losing state.
- 2156fd4: Preserve scoped layout defaults, explicit image dimensions and inline line breaks when migrating HTML to primitives. Octane pickers and sliders support native browser controls with `appearance="native"`.
- 6c3b624: Expose Text with an aria-level from 1 through 6 as a heading on web and native. Native views with a press action default to buttons, and Octane switches expose the switch role on web. Explicit roles take precedence.
- 3e0b11c: Use lowercase primitives in React JSX on native and web. The React native TypeScript preset scopes their types to BakeNative apps.
- 5db3ba9: `bake check` and `bake build` refuse the regular expression flag `v` on native targets, in the app and in its packages. Hermes does not have the flag: such an app built without an error and then stopped with a SyntaxError. A test for the flag in a `try` block with a `catch` still builds.
- f82a20f: `bake build --json` now reports the rule id, file, line and column when it refuses an element or an input type, as it does for other errors.
- 4a598f7: The message about a running app that blocks `bake package windows` names the exe without its folder on every operating system.
- 8a3f6c3: `bake check --typecheck` no longer reports a pass for `.tsrx` files, which TypeScript cannot read. It lists the files that were not type checked, and the JSON report has them in `typecheck.unchecked`. A `.ts` file that imports an existing `.tsrx` file no longer fails the check.
- 52e0fd3: Native builds accept packages such as `dayjs` whose wrapper reads `self` only where `globalThis` or CommonJS is missing. A `self` that a native target would really read is still an error. `global`, Node's name for the global object, is `globalThis` for packages in a native build: `lodash` works. In app code `global` is an error that names `globalThis`, because a browser does not have it; `typeof global` stays allowed.
- fe00f70: Give the web `Header` of React and Octane the height the desktop hosts use: 44 px, and 56 px with `largeTitle`. Before, its padding, buttons, border and the page's line height made it 45 to 63 px high, or more when a long title wrapped. A long title is now cut with an ellipsis.
  
  Octane: the web `Header` now has its background and bottom border when the app uses no other component of `@bake-native/octane/ui`.
  
  `bake build` refuses an unknown `systemImage` of a header item in every chunk of a native bundle. Before, it did not look at a chunk without the text "icon".
- 8f4a0c5: Warn at build time and in web development mode when `<Pressable>` uses a non-flex/non-grid `display` value (such as `block` or `inline-block`), which HTML `<button>` vertically centers on web, and recommend `display: flex` (or `inline-flex`) with explicit `alignItems` and `justifyContent` for label alignment.
- f48c58d: `bake build -t web` now copies the app's `public/` folder, which `bake dev` already served. The app's own `vite.publicDir` is used in its place, and a public file with the name of an output file, such as `index.html`, stops the build. `bake dev` also serves public files added while it runs.
- f01f2bc: Ask Yarn Plug'n'Play to extract the CLI so Gradle can read its bundled Android runtime.
- Updated dependencies [18bc62e]
- Updated dependencies [a8f25be]
- Updated dependencies [55a7192]
- Updated dependencies [55a7192]
- Updated dependencies [1ed63b8]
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
- Updated dependencies [f82a20f]
- Updated dependencies [a008b83]
- Updated dependencies [18bc62e]
- Updated dependencies [c71cbc3]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [d378bb7]
- Updated dependencies [18bc62e]
- Updated dependencies [4571b1c]
- Updated dependencies [834c3b1]
- Updated dependencies [32a3872]
- Updated dependencies [cd2391e]
- Updated dependencies [eb2862a]
- Updated dependencies [31b3670]
- Updated dependencies [2a4fc42]
- Updated dependencies [92030e1]
- Updated dependencies [8e4cca8]
- Updated dependencies [d92a6cd]
- Updated dependencies [e360be3]
- Updated dependencies [d36ca89]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [fe00f70]
- Updated dependencies [d4786fa]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [18bc62e]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [1cf6b50]
- Updated dependencies [291fc15]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [2156fd4]
- Updated dependencies [f14528d]
- Updated dependencies [2f1c968]
- Updated dependencies [d4786fa]
- Updated dependencies [3e0b11c]
- Updated dependencies [d4786fa]
- Updated dependencies [d4786fa]
- Updated dependencies [33c8c67]
- Updated dependencies [8a3f6c3]
- Updated dependencies [87994da]
- Updated dependencies [e1f87b9]
- Updated dependencies [5db3ba9]
- Updated dependencies [c9bea34]
- Updated dependencies [d345b29]
- Updated dependencies [44d0fab]
- Updated dependencies [f82a20f]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [87994da]
- Updated dependencies [8f07c74]
- Updated dependencies [2f1c968]
- Updated dependencies [52e0fd3]
- Updated dependencies [67ff857]
- Updated dependencies [577e803]
- Updated dependencies [1d9de8a]
- Updated dependencies [e56b79f]
- Updated dependencies [b08e964]
- Updated dependencies [fe00f70]
- Updated dependencies [ef24eb6]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [f48c58d]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
  - @bake-native/core@0.13.0
  - @bake-native/compiler@0.13.0
  - @bake-native/codegen@0.13.0
  - @bake-native/bundler-vite@0.13.0
  - @bake-native/debugger-frontend@0.2.1

## 0.12.0

### Minor Changes

- f64e6ff: Support the `"bake-native"` `package.json` `exports` condition on native targets (iOS, Android, macOS, Windows, native Web Workers, and incremental native HMR) and add `"customConditions": ["bake-native"]` to `@bake-native/core/tsconfig.native.json`, while keeping standard web resolution on web builds and web prefetch probes.
- 6976504: Support arbitrarily nested CSS `calc()`, `min()`, `max()`, and `clamp()` math expressions mixed with percentages, lengths, viewport units, and `env(safe-area-inset-*)` across native layout, dynamic `gap` relayout, `@keyframes` `translate` interpolation, and 4-value image positions. Removes the obsolete `css-math-mixed` fail-closed rule while keeping non-linear percentage math fail-closed on linear-only image properties.
- 25fc27c: Enable right-to-left (`direction: rtl`, `dir="rtl"`, and RTL `locales`) on Windows via DirectWrite `shape_directed` / UAX #9 L1–L2 reordering and enable `filter: blur()` and `filter: drop-shadow()` on Android API 29–30 via shared `bake-core::paint_effects` software rasterization, eliminating the last two CSS target asymmetries across all five platforms.

### Patch Changes

- f547be5: Detect render errors caught by ErrorBoundaries (React `getDerivedStateFromError` / `componentDidCatch` and Octane `@try`/`@catch`) during first-frame `.baked` pre-rendering instead of silently baking the error fallback UI. Checked first-frame bakes now fail closed with the source location, boundary name, and caught error message, and unbaked previews skip emitting `frame.baked` with an explicit build warning.
- e64e89a: Add dynamic item height measurement (`estimatedItemHeight`), chat timeline controls (`stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, and `ListHandle` ref), and accurate per-slot bound/unbound coordinate reporting to `bake-core` for `<List>` across Web, iOS, Android, macOS, and Windows.
- f69c501: Preserve Frame-0 baked `fetch()` prefetches when modules call `NativeModuleRegistry.getEnforcing()` at top level, and surface clear build warnings when prefetch probing fails before discovering any request.
- 4284737: Remove the retired global `native` proxy and per-platform host bootstrap JS shims across C++, Android, iOS, and Desktop GPUI. `NativeModuleRegistry`, `hasNative`, `invoke`, and `viewCommand` now dispatch directly through the internal `__bn` JSI bridge and host metadata globals with zero host-prelude JS evaluation at Hermes boot.
- 02b4655: Remove all third-party UI library compat and stand-in modules (`packages/react/src/compat/*` and `packages/react/src/radix/*`, build-time third-party import substitution in `@bake-native/react/compiler`, `cmdk-*` core attributes, and `react-native-module` rule) and enforce the no-third-party-compat repository rule.
- Updated dependencies [731504a]
- Updated dependencies [6976504]
- Updated dependencies [6976504]
- Updated dependencies [f64e6ff]
- Updated dependencies [e65af80]
- Updated dependencies [b92151f]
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
  - @bake-native/bundler-vite@0.12.0
  - @bake-native/codegen@0.12.0
  - @bake-native/compiler@0.12.0

## 0.11.0

### Minor Changes

- 8f3c4f3: Add deterministic `POST` request body support (`${json:...}`, `${enc:...}`, raw UTF-8 bodies up to 64 KiB), production auth hardening (`onPrepareRequest` unified native interceptor, `sensitiveHeaders` cross-origin redirect stripping, dynamic-origin auth-header exfiltration guard, and declarative cold-start `prefetch.tokenRefresh` with `on401`/`always` modes and storage persistence), and `NativeModuleRegistry` (`KvStorage`/`SecureStorage`) alignment to zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS.

### Patch Changes

- d424141: Pre-fill parameter inputs in the localhost `.baked` inspector UI with each detected token's built-in fallback value instead of placeholder text only.
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - @bake-native/compiler@0.11.0
  - @bake-native/codegen@0.11.0
  - @bake-native/bundler-vite@0.11.0

## 0.10.0

### Minor Changes

- 1e541d9: Add localhost Baked Inspector web UI (`bake inspect baked [PATH] --ui` / `--open`, `--port`, `--param`) with Rust `bake-core.wasm` live preview, multi-screen bundle discovery, automatic local asset serving, and a dedicated Query & Params bar (`?key=value`, `:route`, custom query params, and URL query sync) shared with the docs Bake Inspector.
- 5b5632c: Strengthen native fail-closed checks with closed-by-default allow-lists and a react-doctor-style rule registry and diagnostic pipeline:
  
  - Expand `native-support.json` with closed member allow-lists for partial-spec globals (`performance`, `URL`, `console`, `crypto`, `AbortSignal`, `Response`, `WebSocket`, `FileReader`, `DOMException`, `visualViewport`, `document`), page elements (`document.documentElement` / `document.body`), native element ref handles, API event listeners, and Node.js/`react-dom` imports.
  - Enforce polarity-aware feature guards (`typeof X === 'undefined'` no longer bypasses checks), early-return guard propagation, and `globalThis` / API `const` alias tracking.
  - Add static checks for timer string callbacks, `new FormData(form)`, unsupported `fetch`/`Request`/`Blob`/`File`/`Response` options and methods, `getComputedStyle(el, pseudo)`, tracked element handle members/events/canvas contexts, direct `<table><tr>`, Node.js built-in imports, unsupported `react-dom` imports, and Dedicated Worker member/Intl/`importScripts` calls.
  - Add declarative rule metadata, categorized diagnostic pipeline, vendor `importedVia` import-chain attribution for post-bundle `node_modules` findings, post-treeshake `react-dom` / Node.js built-in checks, and `bake check --list-rules`, `bake check --explain <rule>`, `bake check --verbose`, and `bake check --typecheck`.
- 86d7aa0: Add zero-API Baked Frame-0 `fetch()` prefetching across Web, Desktop GPUI, Android, and iOS: `bake build` / `bake check` automatically capture deterministic first-frame `fetch()` calls via differential probing into OTA-compatible `manifest.json` prefetch entries (failing closed on unbakeable calls with 8 `first-screen-fetch-*` rules and `prefetch: false` opt-out), native hosts and Web `<head>` fire safe GET/HEAD prefetches on Frame 0 before hydration, and `fetch()` transparently claims each response once.
- b835cb0: Add `decodeBaked` (fail-closed binary `.baked` decoder matching Rust `BakedError`) to `@bake-native/core/host` and `bake inspect baked <path>` to inspect offline `.baked` snapshots and built bundle directories (header, section breakdown, view tree, styles, embedded CSS, `bn:param` placeholders, `app.hbc` / `manifest.json` pairing, diagnostics, and `--json`).

### Patch Changes

- be47d31: Android behaves more like the web and iOS:
  - Keyboard events fire on API 30–34. The app window draws under the system bars, and the root view reads the keyboard height from the window's insets.
  - Light dismiss closes a popover only if it was open when the press started, so a popover the press itself opened stays open.
  - A finger held still sends no `pointermove`, so long presses are not cancelled.
  - A focusable button responds to the first tap instead of spending it on taking focus.
  - A transparent select stays in accessibility.
  - Scroll containers can be scrolled through accessibility.
  - A page opened after key input no longer focuses its first text field.
  - A heading that holds a button no longer takes the button's name.
  - Plain views with no text, role, name, test id, focus or handlers stay out of the accessibility tree, as in Chromium, even for tools that ask for every view. Reading the tree of a screen of 2,400 animated tiles takes under half a second instead of 20–30 seconds.
  - A drag on a modal's backdrop no longer closes it; only a tap does.
  - A bottom sheet's background reaches the bottom edge of the screen.
  - While the keyboard covers a scroll-locked page, a vertical drag moves the page above the keyboard.
- 98361f6: Render empty image and text nodes as skeleton placeholders in the localhost Baked Inspector UI so skeleton-first `.baked` snapshots fill cleanly as query parameters are entered.
- be47d31: On iOS:
  - A press outside an auto popover closes it, as on the web, and the pressed control still receives the press.
  - A checkbox is announced as a checkbox with its checked state.
  - A transparent control can still be tapped and reached by accessibility.
  - A button inside a heading can be reached by accessibility.
  - An invalid field's `aria-errormessage` reaches VoiceOver.
- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- 1e541d9: Stop naming the first-screen snapshot format by its magic letters: decodeBaked() reports `header.magic` as the number `BAKED_MAGIC`, and `bake inspect baked` prints `binary .baked format 2`. The retired name is now rejected in tracked text by `tools/check-legacy-names.ts`.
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
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - @bake-native/core@0.10.0
  - @bake-native/compiler@0.10.0
  - @bake-native/codegen@0.10.0
  - @bake-native/bundler-vite@0.10.0

## 0.9.0

### Minor Changes

- afad935: A native build now fails with `first-screen-read` when the first screen reads the window size or pixel ratio (`Dimensions.get`, `useWindowDimensions`, `PixelRatio`). The bake draws in a made-up 800 × 600 · 2x window, so the baked first screen used to show that size until the real one arrived. Lay the first screen out with flex, or read the size in an effect after the first commit. `StyleSheet.hairlineWidth` is not a read.

### Patch Changes

- 1ad7553: On Android, a tap whose `pointerdown` default the page prevents no longer blurs the focused text field and closes the keyboard, as on iOS and the web. A Next button that calls `KeyboardController.setFocusTo('next')` with no field after the focused one now leaves the field and its keyboard open.
- 1ad7553: On Android, the return key of a single-line `TextInput` ends editing after `onSubmitEditing`, as on iOS: the field blurs and the keyboard closes, also for `returnKeyType` `send`, `go` and `search`. A submit handler that moves focus to another field keeps it there.
- ee06fc7: Fix the Android `zoom` screen transition leaving the destination screen blank under its header once the morph ended (also with a `sourceId`-only zoom).
- 9c286d4: Android `zoom` now morphs when both screens use the same `id` (`sourceId` without `destinationId`), and the source element shows again once the zoom ends, so it no longer disappears from a screen you return to without a reverse morph.
- 12c8531: Android `zoom`: the element a zoom started from is drawn at its own size again after going back, instead of staying enlarged over its neighbours until something else redraws it.
- 082ba61: `bake run` now accepts the same DevTools flags as `bake dev` (`--no-open-devtools`, `--open-devtools`, `--devtools`, `--no-devtools` and `--devtools-port`), so you can keep Chrome DevTools from opening on every run.
- 17d4ff5: `bake dev` and `bake run` on Windows and macOS now title the desktop window with the app's name (`app.name`, else the package name), the same name the packaged app shows, instead of "BakeNative Desktop".
- bd25a85: Packaged macOS and Windows apps no longer ship `app.js` and `chunks/*.js` next to the Hermes bytecode they were compiled from. The host loads the `.hbc` files, lazy chunks and worker scripts included, and `bake symbolicate` reads `dist/symbols`. This matches what iOS and Android packages already did. A `.js` file with no `.hbc` beside it still ships.
- 3c4573d: The `bake dev` error screens (the native modal, the web overlay and the page a failed first web build shows) are easier to read. The error message is now the largest text, one color marks the kind of error and the failing line, and the brand bar, badges, boxed sections and orange "Copy for AI" button are gone. The three actions are now equal: Copy error (still copies a Markdown prompt for a coding agent), Reload and Dismiss. The web overlay follows the system light or dark setting and no longer has its own theme button.
- 0c621fe: `bake dev` now reports the error a root component throws in its first render, with its file and line, instead of "The app produced no first commit."
- 2fe7de9: On iOS a press held longer than a tap now runs `onPress` and `onClick` when the finger lifts, as on Android and the web. Moving the finger more than 10 points or adding a second finger still cancels it.
- 1ad7553: A native React or Strong Octane build with `locales` builds again. It bakes one `frame.baked` in the first configured locale, the language `locale()` returns on native hosts, instead of failing with "The manifest does not pair frame.baked with this bundle for en".
- bf7b1df: `console.log` in a native app (iOS, Android, macOS, Windows) and in its Web Workers now prints objects, arrays, `Map`/`Set`, errors and other values readably in the `bake dev` / `bake run` terminal, like Node's `util.inspect`, instead of `[object Object]`. `console.log('worker reply', { digest: 'ab12', rounds: 3 })` prints `worker reply { digest: 'ab12', rounds: 3 }`. The output stays on one line and is bounded: depth 2, 100 items per container, `[Circular]` for cycles, and getters are shown as `[Getter]` without running them. Errors print their stack. Numbers print in full (`1234567`, not `1.23457e+06`) and BigInts keep their `n`. Strings are printed unchanged.
- 0a0bc6c: SwiftUI on Android and Windows: `bake dev` now reports the same `ui-swift-ui-target` findings as `bake build`. A SwiftUI component rendered only behind an `import.meta.env.BAKE_TARGET` branch builds in both, including when the branch is in the file that renders a component from another file. React `bake dev` no longer rejects it, and Octane `bake build` no longer rejects a guarded helper component. SwiftUI that renders unguarded still fails both, which Octane `bake dev` used to miss.
- 2fe7de9: `Switch` no longer draws a grey frame around the native switch. It took the user-agent styles of a text field (padding, a 2px inset border, a field background); it now takes a checkbox's, as `<input type="checkbox" role="switch">` does on the web.
- 429586a: Web: `bake dev -t web` and `bake build --target web` use `app.icon` from bake.config.ts as the page's favicon (a hashed asset in the build), and link an empty favicon when no icon is set, so a new app no longer logs a `/favicon.ico` 404.
- 792b626: The `bake dev --target web` error overlay no longer says "App state kept" after a render error left the page blank: it now says "App unmounted", as on iOS, Android, macOS and Windows, until the app renders again.
- 2721bd4: `bake dev --target web` keeps a runtime error overlay open after a save that only changes CSS. Before, any passing build closed it and left a blank page after a render crash. A runtime or HMR error overlay now closes once new JavaScript runs or the page reloads, and a build error overlay closes on the next passing build, as on iOS, Android and macOS.
- db6024b: `bake dev --target web` renders an Octane app again after a save that fixes a render crash, instead of leaving the page blank until a reload.
- 0894292: `bake package desktop --target windows` and `bake run windows` no longer fail with a raw `EPERM` when the previous build's exe is still running. Before building, they stop and name the running exe and its process ID, and tell you to close it. If the app is started again while a build runs, the new build is still published and the leftover folder is reported as a warning instead of an error.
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
- Updated dependencies [0a0bc6c]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
  - @bake-native/core@0.9.0
  - @bake-native/compiler@0.9.0
  - @bake-native/codegen@0.9.0
  - @bake-native/bundler-vite@0.9.0

## 0.8.1

### Patch Changes

- 5ceb4b7: Fix an Android crash (`DecorView contains null child at index 1 when traversal in dispatchGetDisplayList`) and dropped overlay taps when rendering `backdrop-filter` behind focused Dialog, Sheet, or Drawer overlays by suppressing foreground views at draw time without mutating `View.visibility` and deferring structural `DecorView` outer-scrim updates outside layout and draw passes.
- e580eab: Fix `bake dev` CSS-only saves (hot update level 0) on iOS, Android and macOS: they reported success but never restyled the app. Baked frames embedded `app.css` twice, and the native core stripped only one copy against the keyed `app.css` sheet, so a stale unkeyed copy shadowed every update. Frames now embed `app.css` once, and the core drops every repeat, so frames already built with 0.8.0 update too.
- a351b69: Package router apps for macOS and Windows with the prebuilt desktop host. An optional native module, such as the router's `BakeNativeScreen`, now needs a custom GPUI host build only when its `native/` folder has code for that desktop target (Swift on macOS, Rust on Windows). Before, any optional module the prebuilt host lacked made `bake run mac`/`windows` ask for `--bakenative <checkout>`.
- e580eab: `bake package desktop` can now package again into the same output directory. Re-packaging a mac target with `dmg` set no longer fails with `ENOTDIR`, and re-packaging a Windows target with `msix` or `nsis` no longer fails with `EPERM`. The installers, the app (`.app` or `windows/`) and the update feed are now published together: if any step fails, the previous release stays as it was, so the feed's `sha256` always matches the published installer. Styled DMGs now mount under the system temp directory, so they also build when the project is on an external volume. The Finder layout step retries while Finder is still opening the window, instead of failing with `-1728` or `-10006`.
- e580eab: Load custom and registry desktop native modules dynamically in prebuilt `bakenative-app` without requiring `--bakenative`, Hermes source builds, or GPUI host recompilation:
  
  - Add the `bake_desktop_plugin_v1` C ABI dynamic plugin loader to `bake-host-gpui` / `bakenative-app` (`--plugin`, `BAKE_DESKTOP_PLUGINS`, `.app/Contents/Frameworks/libBakeAppModules.dylib`, and sibling `bake_app_modules.dll`), plus dynamic FormatJS desktop Intl library loading in `bake_jsi`.
  - Add `@bake-native/codegen` plugin generators (`desktopPluginFiles`) for self-contained macOS Swift `.dylib` plugins (compiled with `xcrun swiftc`, zero Rust/Cargo) and lightweight standalone Windows Rust `cdylib` plugins (zero `bake-host-gpui`/Hermes).
  - Automatically compile, cache, load, stage, and code-sign desktop native module plugins in `bake dev`, `bake run`, `bake package desktop`, and `bake native link --target windows`.
- ea7c59a: `bake build --target web` writes the documented hidden `.js.map` files to `dist/web/assets/` again (they were dropped from every build), so `bake symbolicate --target web` maps production stacks back to `src/` files. `sourcemap: false` / `--no-sourcemap` web builds no longer fail with "React native capability validation requires Vite source maps".
- a32d9f0: Align the `scheme-auth` hero `<Image>` accessibility label and Holo Cards tap target with HTML-AAM and UIKit leaf hit-testing so iOS and Android Brownfield E2E verification stays green.
- d4174e0: Keep the `bake dev` error modal open on native targets (iOS, Android, macOS, Windows) when a render error is followed by a save that runs no JavaScript, such as a stylesheet change or a save that changes nothing. Such a save used to close the modal and clear `/__bake/last-error.json` and `.bake/last-error.md`. The render error had already unmounted the app, so the window was left blank. A build error still closes on any round that builds, and a runtime error closes on a JavaScript patch or a reload.
- 3f519e5: Native dev builds now accept the Tailwind CSS that `bake build` accepts, on iOS, Android, macOS and Windows:
  
  - `bake dev` no longer rejects Tailwind's `rounded-full` (`border-radius: calc(infinity * 1px)`). Tailwind folds that value to `2147483647px` only in a production build. The native CSS lowering now folds `calc(±infinity * <length>)` the same way.
  - `bake run <native target>` and `bake dev --once` no longer hand the native check Tailwind's source (`@source`, `@custom-variant`, `@theme`) or an empty stylesheet. They build for production and for development in one process, and Tailwind's per-file cache returned the other mode's result. Each mode now reads its stylesheets as a separate cache entry.
- 9570a89: Fix `@bake-native/testing` cloud RPC bridge (`buildCliArgs`) to pass `longpress` `durationMs` positionally instead of emitting an invalid `--duration-ms` CLI flag, and fix the Android `About` tab locator in `tests/e2e/catalog/context-menu.e2e.ts`.
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [3f519e5]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [e580eab]
- Updated dependencies [738aed6]
  - @bake-native/core@0.8.1
  - @bake-native/codegen@0.8.1
  - @bake-native/compiler@0.8.1
  - @bake-native/bundler-vite@0.8.1

## 0.8.0

### Minor Changes

- 36203be: Add a production crash symbolication pipeline (`bake build` now composes TS/TSX/TSRX → JS → Hermes `.hbc` source maps with deterministic ECMA-426 Debug IDs into isolated `dist/symbols/<target>/`, and `bake symbolicate` resolves Hermes/web stacks, verifies symbol integrity, and integrates with Sentry/crash reporters) and introduce dedicated virtual component testing packages (`@bake-native/testing-react` and `@bake-native/testing-octane`) with `render`, Testing Library-style queries, `fireEvent`, `mockNativeModule`, `emitHostEvent`, `waitFor`, `cleanup`, and `octaneTestPlugin`.
- 54c9878: Enable first-class prebuilt desktop execution and packaging on macOS and Windows without requiring `--bakenative`, local Rust, or Hermes source builds for standard apps, and complete the desktop distribution pipeline with macOS Developer ID code signing, Hardened Runtime entitlements, and notarization (`xcrun notarytool` + `stapler`), Windows Authenticode signing (`signtool` / custom `signCommand`) and MSIX packaging (`makeappx`), desktop `BakeNativePackage.json` OTA compatibility checks (`bake release check --against`), and versioned desktop update feed manifests (`latest-mac.json` / `latest-windows.json`).
- b84fb87: Redesign `bake dev` syntax, fail-closed, and runtime error overlays across web and native hosts with a Swiss Diagnostic Ledger layout, upgraded Shiki-style syntax highlighting (including template interpolations, regex literals, and light/dark palettes), multi-diagnostic index rail / top tabs, optional compiler/fail-closed hints, collapsible internal stack frames, and click-to-open-in-editor support.
- 15ce4e6: Serve the real Chromium DevTools frontend (`js_app.html`) over HTTP via the zero-dependency `@bake-native/debugger-frontend` package with full 5-panel CDP support (Console, Sources, Network, Memory, Performance), introduce the vendor-neutral `BakePlugin` interface in `bake.config.ts`, extract Rozenite support into the optional zero-dependency `@bake-native/plugin-rozenite` package (`pluginRozenite()`), harden native CDP/bridge/tar security boundaries, and add the `bake cdp` CLI for full JSON inspection of live app state by coding agents.
- d9959f2: Accelerate native (`ios`, `android`, `mac`, `windows`) `bake dev` HMR latency with an incremental single-module Rolldown patch compiler, parallel CSS-only incremental rebuilds for stylesheet and new Tailwind utility edits, Rust-side Rolldown hook filters, large re-export barrel pruning, preflight and CSS lowering/lint caching, and elimination of redundant Pass-2 dev rebuilds.
- 9cb670a: Migrate all react-native-screens v5 stack animations (`default`, `none`, `fade`, `fadeFromBottom`, `fadeFromTop`, `slideFromRight`, `slideFromLeft`, `slideFromBottom`, `slideFromTop`, `iosFromRight`, `iosFromLeft`) onto BakeNative's unified `{ template, context }` transition interface alongside `zoom`, with strict discriminated-union TypeScript types (`duration`, `easing`, `distance`, `replaceAnimation`), atomic single-transition `replace()`, Android predictive-back seeking (`isSeekingSupported()`), and iOS interactive edge-swipe back for custom transitions.
- f07c673: Add Web Standard Dedicated `Worker` (`new Worker(new URL('./...', import.meta.url), { type: 'module' })`) support on iOS, Android, macOS, and Windows via slim off-thread Hermes runtimes over JSI with structured cloning, `ArrayBuffer` transfers, worker-local timers/crypto/URL APIs, and `worker.terminate()` interruption.

### Patch Changes

- d2ef979: Extract the Vite bundler adapter (`@bake-native/bundler-vite`) out of `bake-native` into its own modular workspace package so web, native, worker, and dev server bundling live behind a dedicated bundler dependency ready for future bundler adapters.
- e55878b: Extract native module/view spec parsing, cross-platform codegen, linking, dependency and implementation checks, permissions, and registry operations into `@bake-native/codegen`.
- f3a2ff6: Extract static analysis, fail-closed checks, CSS lowering, resumable QRL extraction, Intl compilation, and `@tsrx/oxc` runtime dependency out of `bake-native` into `@bake-native/compiler`.
- 3e07edf: Harden production crash symbolication (3-number Hermes frames, worker chunks, `--debug-id` scoping, path traversal checks, `sourceRoot`, multi-line dynamic-import lowering, and `--no-sourcemap` cleanup) and component test harness (`fireEvent.scroll`/`layout`/`focus`/`changeText`, `cleanup()` isolation, `octaneTestPlugin()` bare `'octane'` aliasing, native module mock event refcounting, and `@bake-native/core` `workspace:^` peer range).
- Updated dependencies [d2ef979]
- Updated dependencies [e55878b]
- Updated dependencies [f3a2ff6]
- Updated dependencies [36203be]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - @bake-native/bundler-vite@0.8.0
  - @bake-native/codegen@0.8.0
  - @bake-native/compiler@0.8.0
  - @bake-native/core@0.8.0
  - @bake-native/debugger-frontend@0.2.0

## 0.7.2

### Patch Changes

- db5babe: Fix Android inline SVG `currentColor` tinting, restore Android tab transition animation after tab switches, and match `react-native-screens` Android 13+ default screen motion:
  
  - Pass inherited `currentColor` ARGB directly into Android's `nativeRasterizeSvgViewport` JNI entry (`bake_svg::rasterize`), matching iOS so inline `<svg style={{ color: 'light-dark(...)' }}>` elements keep their resolved tint instead of falling back to black.
  - Restore `isLaidOut` when re-attaching hidden (`display: none`) Android `BakeView`, `BakeTabFragment`, and `BakePageContainer` views so AndroidX `FragmentManager` continues animating push/pop transitions after switching tabs.
  - Match `react-native-screens` Android 13+ default motion (`rns_default_enter/exit_*`: 450ms `fast_out_extra_slow_in` ±10% slide and 83ms linear cross-dissolve) in `PageFade`.
  - Strengthen Android/router E2E checks (`assertBrandLogoColored`, `assertAnimatedTransition`, and tab round-trip push/pop coverage) to catch both regressions.
- Updated dependencies [db5babe]
  - @bake-native/core@0.7.2

## 0.7.1

### Patch Changes

- @bake-native/core@0.7.1

## 0.7.0

### Minor Changes

- 69776b8: Fix standalone React `bake dev` bundling, iOS text overflow redraws, CSS color transition inheritance, and prebuilt iOS Simulator live HMR:
  
  - Match standalone `~node_modules/...` and `~refresh-*.js` module IDs in `DEV_ONLY_MODULE` so `bake dev` succeeds on scaffolded React apps.
  - Invalidate `BakeOverflowTextView` on iOS `BakeText` fast paths when text changes with an unchanged style `bake_text_meta`.
  - Propagate CSS `color` transitions and `@keyframes` color animations on container elements (e.g. `<button class="transition-all">`) to child text runs and child SVGs (`currentColor`), including `.dark` theme toggles and `fill-mode: none` restoration.
  - Enable `BakeDevClient` in the prebuilt iOS Simulator `BakeNative.xcframework` slice so standalone iOS Simulator apps support live framed-TCP HMR and native error modals.

### Patch Changes

- Updated dependencies [69776b8]
  - @bake-native/core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [ca4bbf2]
  - @bake-native/core@0.6.0

## 0.5.0

### Minor Changes

- dc5082b: Add source-mapped HMR/runtime error modal overlays for web and native targets, a built-in Chrome DevTools (CDP) server that opens automatically in interactive `bake dev`, interactive terminal keyboard shortcuts (`r` reload, `j` Chrome DevTools, `d` Rozenite, `o` open web, `c` clear, `h` help, `q` quit), and Rozenite DevTools plugin integration.

### Patch Changes

- 3074a27: Keep the native bottom tab bar attached to the first stack page during `hideTabBarOn` push, pop, and interactive swipe-back transitions on iOS and Android instead of snapping it hidden. Fix Android `PageFade` transitions leaving `BakeView` / `BakeScroll` screens blank white, add the Material back button ("Navigate up") to Android native headers on pushed screens, and skip dead web-only `universalIf` branches in Octane CJS HMR dev builds (`Header` `attribute-title`).
- Updated dependencies [dc5082b]
- Updated dependencies [3074a27]
- Updated dependencies [b45a739]
  - @bake-native/core@0.5.0

## 0.4.0

### Minor Changes

- 547c7c8: Open the selected iOS simulator in Device Hub on Xcode 27. Include the Android runtime with the CLI so new apps can run on an emulator without a BakeNative checkout or a separate Maven repository.
  
  Keep React Fast Refresh from reading native module members when registering exports. Resolve the Android launcher activity before starting a standalone build.

### Patch Changes

- Updated dependencies [547c7c8]
- Updated dependencies [bf25bf3]
  - @bake-native/core@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [cb4aebd]
  - @bake-native/core@0.3.0

## 0.2.0

### Minor Changes

- ee74b3e: Baked native builds now boot from a small resumable shell by default. `resumable` in `bake.config.ts` takes three values: `true` (default) starts the app right after the baked first screen, `'interaction'` waits for the first input, and `false` starts at once with no shell. The `--resumable`, `--no-resumable` and `--resumable-idle` flags and `resumable: { idleMs }` are removed, and the manifest's `resumableIdleMs` is replaced by `resumable: true | "interaction"`.
  
  Octane can resume taps beside independent baked lists without loading the full app. Early taps retain their state when the runtime starts.

### Patch Changes

- ec2533c: `resumable: 'interaction'` now fails the build when a baked screen has no element whose input could start the app, such as a button, field or scroller. Such a screen would otherwise stay frozen. Use `resumable: true` for those screens.
- b90fb5c: Check unsupported Intl APIs after tree shaking, including lazy chunks. Native canvas builds now handle optional browser type checks in graphics dependencies without installing DOM or WebXR globals.
- Updated dependencies [68e3151]
  - @bake-native/core@0.2.0

## 0.1.0

### Minor Changes

- 96eec81: Import `defineConfig` and configuration types such as `BakeConfig` from `bake-native` in `bake.config.ts`. The core and renderer packages no longer export them. Install `bake-native` as a development dependency if your project only uses a global CLI.
- 96eec81: Define native modules and views in the host, or generate bindings from TypeScript with `bake module` and `bake view`. Wrap host calls with `invoke` without a spec. Calls without a spec now report missing modules at runtime. New greenfield hosts register linked registry implementations automatically after a rebuild. Embedded hosts choose what to register.
- 96eec81: Install the CLI as `bake-native` and keep using the `bake` command. Configure Vite plugins, aliases and definitions in the `vite` field of `bake.config.ts`. The CLI supplies Vite 8 and the required web and native transforms. New apps no longer need a separate Vite installation.
- 96eec81: Build, install and run standalone iOS and Android apps with `bake run`. Discover devices and check prerequisites with `bake devices` and `bake doctor`. Export standalone builds, SwiftPM features and Android AARs from the same project.
- 96eec81: Upload files with FormData, read Blobs and Files with FileReader, and send and receive arbitrary bytes with native fetch in React and Octane. Rebuild native hosts to enable binary uploads and responses.
- 96eec81: Add experimental native WebGPU rendering for canvas elements. The initial subset supports single-sample 2D render targets, WGSL shaders, uniform buffers and indexed draws. The Orbit example uses Three.js to draw an interactive 3D scene.
- 96eec81: Support full, tightly packed `rgba8unorm` uploads with `GPUQueue.writeTexture` on native WebGPU canvases.
- 96eec81: Use WebSocket on iOS, Android, macOS and Windows to exchange text and binary messages from React and Octane. Rebuild your native host before shipping a bundle that uses WebSocket.
- 96eec81: Remove the legacy public `native` Proxy export in favor of `NativeModuleRegistry`, and add `unsupported?: 'throw' | 'noop'` to `NativeModuleRegistry.getEnforcing<T>(name, options?)`.
  
  - `NativeModuleRegistry.getEnforcing<T>(name, { unsupported: 'noop' })` returns a safe no-op proxy on unsupported targets (validated at spec-parse time so only sync `void` methods and `onX` events can opt in) and omits the module from `manifest.requires` on targets without an implementation.
  - `registry/modules/haptics` (`2.0.4`) opts into `unsupported: 'noop'`, so importing and calling `Haptics.impact('light')` directly works safely across all targets including Windows without `BAKE_TARGET` guards.
  - `registry/modules/notifications` (`1.2.2`) migrates `push.ts` from `native.Notifications` to the direct `Notifications` spec import.
  - Removes `export const native` from `@bake-native/core`, `@bake-native/react`, and `@bake-native/octane` (keeping `globalThis.native` as the internal host JSI install point).
- 96eec81: Separate the `bake` CLI, compiler, bundler, and native toolchain dependencies into `bake-native`, slim `@bake-native/core` down to a zero-dependency shared runtime with consolidated exports (removing internal subpaths such as `./rn-apis` and `./rn-style`), move Octane-specific AOT checks and native view codegen into `@bake-native/octane/compiler`, and open `BakeConfig.renderer` to any renderer string.
- 96eec81: Use `NativeModuleRegistry.get<T>(name)` to look up an optional host module or `getEnforcing<T>(name)` to require it. The CLI tracks these lookups in the bundle manifest. Handwritten interfaces type calls without generating native code.
- 96eec81: Extend `bake run` across all five targets (`ios`, `android`, `mac`/`macos`, `windows`, and `web`). Running `bake run <target>` builds the native host when needed and starts HMR development mode by default, while `--release` builds and launches the release app (or serves the production `dist/web` bundle for web). Update `create-bake-app` templates to wire debug-only HMR dev support in the macOS and Windows GPUI hosts and generate `bake run <target>` scripts for every selected platform.
- 96eec81: Unify registry and scaffolded module specs (`<Name>.native.ts`) on `NativeModuleRegistry.getEnforcing<Name>('<Name>')` instead of ambient `export declare const` synthesis, add CJS cross-chunk linking for spec bindings, recommend `NativeModuleRegistry.get<Name>('<Name>')` for optional calls, and remove the redundant `Haptics.supported` constant.

### Patch Changes

- 96eec81: Apply the Vite options in `bake.config.ts` during `bake check` so aliases, plugins and build constants resolve as they do in `bake build`.
- 96eec81: Support foldable layouts with native child slots, SwiftUI ArrangementView and custom view dependencies. The new arrangement-view and hinge registry entries let apps adopt two panes and angle readings independently.
- 96eec81: Breaking change for list imports. React and Octane now expose one `List` component. Pass `data`, a fixed `itemHeight` and `renderItem={({ item, index }) => ...}`. Set a height on the list to scroll it independently. Render headers, footers and empty states separately. Use a horizontal `ScrollView` for a short row of cards.
- 96eec81: Runtime files now ship by directory. Update imports that used these removed entry points.
  
  - Use `@bake-native/react/signal` for `signal/reconciler` and `signal/list`.
  - Use `@bake-native/octane/signal` for `signal/adapter`.
  - Import `resolveOctaneConfig` from `@bake-native/octane/compiler`.
  - Import scenario helpers from `@bake-native/core/host` in place of each renderer's `testing/native-scenarios`.
  
  Removed the obsolete `directStyleBindings` helper from `@bake-native/core/host` after the migration to Signal Engine.
- 96eec81: Use `createRouter` and `RouterProvider` from the matching router package for both launch routes and in-app navigation. The renderer roots no longer export the previous screen registration helper.
  
  Read the nearest RouterProvider's router with `useRouter()` from a screen or any child component. Pass the app router type to check navigation paths, parameters and search keys across files.
  
  Use `useRouterState(selector)` to subscribe to a value in the navigation history, `useRouterState()` for the whole stack, and `useIsFocused()` to track the active visit.
- 96eec81: Fold `@bake-native/core/swift-ui`, `@bake-native/core/devtools`, and `@bake-native/core/testing/native-scenarios` into `@bake-native/core/host` (with lazy global hook installation in `devtools.js`), narrowing `@bake-native/core`'s package exports to 7 entries while preserving `@bake-native/react` and `@bake-native/octane` public subpaths.
- 96eec81: Show build progress and timed results in interactive terminals. Use arrow keys to choose devices, signing teams, and starter options. The renderer and starter answers now select a single named template such as `react-tabs` or `octane-shadcn`. Piped output and JSON reports keep their existing formats.
- 96eec81: Add a controlled BottomSheet to Universal UI with keyboard-aware positioning for forms.
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
  - @bake-native/core@0.1.0
