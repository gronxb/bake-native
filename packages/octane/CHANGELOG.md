# @bake-native/octane

## 0.17.0

### Patch Changes

- fcac1e0: The Octane build now reports an attribute written twice on `View` or `Text`, such as `<View class="a" class="b">`. It also reports one written on both sides of a spread. A single attribute after a spread still overrides the spread value.
- 2ccd0bf: `@bake-native/react` and `@bake-native/octane` now export `KeyboardEventLike`, the type of the event that `onKeyDown` and `onKeyUp` handlers receive. `KeyboardEvent` is still the event of the software keyboard.
- Updated dependencies [8571692]
- Updated dependencies [8c93f4e]
- Updated dependencies [bf8796a]
- Updated dependencies [8a45931]
- Updated dependencies [577a8e5]
- Updated dependencies [16b2003]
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
- Updated dependencies [0904d9c]
- Updated dependencies [305f58d]
  - @bake-native/core@0.17.0
  - bake-native@0.17.0

## 0.16.0

### Patch Changes

- f00977c: Native Octane `TextInput` fields now start with zero padding, matching React for both single-line and multiline inputs. App styles still override the default.
- 2eb08e8: `ScrollView` supports `pagingEnabled` and `snapToInterval` in React and Octane. A positive interval takes precedence over the page size. Use `onScrollBeginDrag`, `onScrollEndDrag` and `onMomentumScrollEnd` to read `nativeEvent.contentOffset` when a drag starts, the finger lifts and scrolling settles.
- 4a48f34: iOS: a SwiftUI `Toggle`, `Picker` or `TabView` goes back when your app does not take the new value, as a controlled checkbox does on the web. Before, the control kept the value of the tap until something else on its `Host` changed. The same is true for `Switch`, `Checkbox` and `Picker` of `@bake-native/react/ui` inside a `Host`. A `Toggle` without `isOn`, or a `Picker` or `TabView` without `selection`, keeps its own value, now also when something else on its `Host` changes. A `Switch` or `Checkbox` without `value` is off and goes back to off, as on the web and on Android. A second quick tap is never undone by the answer to the first one. Text fields, sliders and sheets work as before. `selection={null}` of a `Picker` means no choice, and the React type allows it.
  
  This needs an app that you build with this version. An app of version 0.13.0 that gets the new bundle by an update keeps its old behavior.
- bd68ab7: On the web, single-line and multiline `TextInput` fields now use the system UI font and zero padding by default. App classes can override either default.
- 9d1ff57: On the web, a List with `stickyToBottom` keeps the last row in view when a message composer grows or shrinks. Readers who scrolled up keep their place.
- Updated dependencies [23e038e]
- Updated dependencies [7fc7c28]
- Updated dependencies [606cc0a]
- Updated dependencies [3663801]
- Updated dependencies [cd70695]
- Updated dependencies [ce4cbd4]
- Updated dependencies [b417d4b]
- Updated dependencies [43cb452]
- Updated dependencies [2295787]
- Updated dependencies [3aa81a2]
- Updated dependencies [ebbd224]
- Updated dependencies [aa61ba7]
- Updated dependencies [c884bea]
- Updated dependencies [4d2b301]
- Updated dependencies [f63b7e0]
- Updated dependencies [88fe7a2]
- Updated dependencies [8c31f2a]
- Updated dependencies [e2e8d9a]
- Updated dependencies [aa61ba7]
- Updated dependencies [2ca4f06]
- Updated dependencies [d25a635]
- Updated dependencies [2eb08e8]
- Updated dependencies [ce02212]
- Updated dependencies [4a48f34]
  - bake-native@0.16.0
  - @bake-native/core@0.16.0

## 0.15.0

### Minor Changes

- da2d58e: On macOS and Windows, set `app.desktop.window.titleBar` to `'overlay'` in `bake.config.ts` and place `<Window.TitleBar>` at the top of your React or Octane app. Use its `Leading`, `Center` and `Trailing` sections for navigation, a title and actions. The window keeps its native controls and you can drag it by the empty space. Rebuild your desktop app to use the new host.
- da2d58e: Use `isFullWidth` on a masonry List to place headers, section dividers and footers across every column.

### Patch Changes

- c985b90: React and Octane keyboard handlers can read the optional `repeat` flag in TypeScript to distinguish a held key from a new press.
- Updated dependencies [3e34e22]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [c985b90]
- Updated dependencies [182b1ea]
- Updated dependencies [da2d58e]
- Updated dependencies [da2d58e]
  - @bake-native/core@0.15.0
  - bake-native@0.15.0

## 0.14.0

### Minor Changes

- e69e9ea: **Breaking change.** A border now needs a style on native, as on the web.
  
  - **A width alone draws nothing.** `borderWidth: 1` in a `style` prop drew a solid line on iOS, Android, macOS and Windows and none on the web. Add `borderStyle: 'solid'`. For a line on one side write `{ borderWidth: 0, borderBottomWidth: 1, borderStyle: 'solid' }`: a style without a width gives a border of 3 px, as in CSS.
  - **`Text`, `TextInput`, `Image` and `Pressable` start with `border: none`**, like a `View`. Until now a width alone in a stylesheet showed on some of them. An Octane `TextInput` on the web no longer has the browser's own border.
  
  Base styles that give every element a style, such as Tailwind's, still win: `border`, `border-b-2` and `divide-y` look as before. `borderStyle` also takes `'none'` and `'hidden'`.
  
  An app bundle built before this change and run in a new native shell (over-the-air updates allow that) loses the borders that have only a width. Build the bundle again with a style for them.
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
- ef01a2a: **Breaking change.** `<Host matchContents>` of Universal UI is as wide as its content on every target, and never wider than its parent. On iOS, Android, macOS and Windows it filled its parent before; on the web, where it was an `inline-block`, it now starts a line of its own. To keep the full width, leave `matchContents` out.
  
  On iOS, a SwiftUI `<Host matchContents>` in a box narrower than its content is now as tall as the wrapped content. Before, it had the height of the unwrapped content.
- c931139: **Breaking change.** The size of a loaded image stands on `event.target`, as on the web.
  
  - **`onLoad` reads `event.target.naturalWidth` and `event.target.naturalHeight`**, in CSS px. On macOS and Windows the size stood on the event itself (`event.naturalWidth`), which no browser does; that is gone. After `onError` both are 0.
  - **`onLoad` and `onError` of `<Image>` have a type**, `ImageLoadEvent`, in React and Octane. The event was `unknown`.
  
  iOS and Android do not send the size yet: there both are 0.
- 97a3f80: **Breaking change.** A `List` with its own scroll area keeps the row that the reader looks at in its place when rows come, go or change above it, as a scroll box in Chromium does. Before, only rows added before the first one were seen, so a list whose first row stays the same (a header, a "Load more" row) jumped. A list at its start now stays at its start and shows the new rows. A `stickyToBottom` or `inverted` list starts at its end. A finger on the list, a fling and an animated `scrollToIndex` go on while rows come.
  
  The index of `scrollToIndex` now counts in the rows that the list shows at the call, on every target. Before, on iOS, Android, macOS and Windows it counted in rows that the app added in the same event. To go to such a row, call `scrollToIndex` in a layout effect.
  
  On iOS, each row of a `List` with `estimatedItemHeight` now has its own height at once. The first rows, and rows that look like the ones before them, kept the estimate until the page changed again.
  
  In such a list `scrollToIndex` now ends at its row on every target, also when rows become higher or lower than the estimate on the way. Before, it could stop some rows before it, or above the end of the list. That also holds when rows are added before the rows there have their heights, as in a chat that opens at its last message. `scrollToEnd` ends at the real end in the same way.
  
  A `scrollToIndex` ends a fling that still runs. When the reader scrolls, the scroll of the app is over.
- 7d1fe41: A native `List` shows every row that is in view, whatever its `initialCount` is. With fewer slots than rows in view, some rows stayed blank. Now the list asks for the slots that it lacks, and keeps them. `initialCount` still says how many rows the first screen has.
- 424e96d: **Breaking change.** On iOS, Android, macOS and Windows a `<List>` with a `style` now shrinks when its column or row is too short, as on the web.
  
  Before, a `List` with a `height` kept it, so its end could lie outside the box around it, where nobody could scroll to it. With `height: 108` in a card of 108 px with a border of 1 px, the `List` is now 106 px high and scrolls its last 2 px into view.
  
  To keep the old size, add `flexShrink: 0` to the `style` of the `List`. For a lower limit, use `minHeight`. A `List` with `flex: 1` looks as before.
- ef01a2a: **Breaking change.** Universal UI inside a `<Host>` has a new look on macOS: it draws the same buttons, switches, pickers and text fields as on Windows and the web, and a `<Checkbox>` is a box with a check mark, no longer a switch. Before, `style` on a component inside a `<Host>` took only the keys that SwiftUI draws; on macOS it now takes any supported CSS. `KeyboardController` also reaches the fields inside a `<Host>` on macOS.
  
  **Breaking change.** SwiftUI components (`@bake-native/react/ui/swift-ui`, `@bake-native/octane/ui/swift-ui`) are a build error on macOS (`ui-swift-ui-target`), in `bake build` and `bake dev`, as on Android and Windows. The macOS host has no SwiftUI: it drew an imitation that showed a closed sheet and every tab at once. Render them only where `import.meta.env.BAKE_TARGET === 'ios'`, or use the Universal components of `@bake-native/react/ui` or `@bake-native/octane/ui`, which run on every target.
- 341e6ab: Add shortest-column masonry layout support to `<List>` via `layout="masonry"`, `numColumns`, and standard CSS `gap`/`columnGap`/`rowGap` across Web, iOS, Android, macOS, and Windows, backed by a single `bake-core` layout engine.
- daba179: **Breaking change.** iOS and Android use a font of the app only when `font-family` names it or `setDefaultFontFamily` made it the default font. An unnamed font is never used, as on the web.
  
  - **Name the icon font or the font of a second script.** Write `font-family: "Brand", "Brand Hebrew", "Brand Icons"`. Until now a character that the named fonts lack, also an icon, could be drawn in any other font of the app. Now the app's default font or a system font draws it, and an icon usually becomes an empty box.
  - **The font of `setDefaultFontFamily` comes after the named ones**, before the system's fonts.
  - **`system-ui` is the system's font on iOS and Android, also after `setDefaultFontFamily`.** With `setDefaultFontFamily`, a React `<Text>` for which you set no font now uses the system's font, because its default is `system-ui`. Set `:root { --font-sans: "Brand" }`. The same way, the font of an existing host app reaches React text. Your own text in `system-ui` and a text field without `font-family` also use the system's font now. Write `font-family: "Brand"` there. Before, `system-ui` meant the default font on iOS, and so did `sans-serif`. Android ignored it, so the next font of the list or the default font drew the text.
  - **On iOS a font named after `system-ui`, another system font, or a default font that the bundle does not declare is used** for the characters that the first one lacks. It was skipped before.
  - **On Android a font with a `unicode-range` draws only the characters of that range.** Before, a family with one `@font-face` ignored its range, and a family with several could draw characters outside all of their ranges.
  - **On Android 10 and later a bold or italic text gets bold or italic system characters** behind an `@font-face` font that has its own bold or italic file, such as Korean behind a bold Latin font. They were regular before.
- de0b5e4: `TextInput`, `Switch`, `ScrollView`, `ActivityIndicator`, `Modal`, `Chart`, `CustomView` and `Image` of Octane pass on every accessibility prop, as React's do. On iOS, Android, macOS and Windows they lost `accessibilityHint`, `accessibilityState`, `accessibilityValue`, `accessibilityLiveRegion`, `accessibilityElementsHidden` and `importantForAccessibility`. On the web they also lost `aria-*` and `data-*` attributes such as `aria-describedby` and `aria-required`. `ScrollView`, `Modal` and `CustomView` now have the role of `accessibilityRole` too. An `aria-*` attribute still wins over the prop with the same meaning.
- 7fce243: A button inside a button can keep its press. The event of `onPress` has `stopPropagation()`:
  
  ```tsx
  <Pressable onPress={openMessage}>
    <Pressable onPress={(event) => { event.stopPropagation(); openMenu(); }} />
  </Pressable>
  ```
  
  It works in `onLongPress` too: it keeps the long press from a button around this one. After a handled `onLongPress`, no `onPress` follows, neither on the button nor on one around it. Before, the outer button was pressed when the finger lifted.
- 7fce243: A `Pressable` can stand inside another one on the web. It used to render a `<button>` in a `<button>`, which HTML does not allow: React and Octane warned, and a browser that parsed the page took the inner button out of the outer one. The inner one now renders as `<bakenative-button role="button">`. Focus, Enter, Space, `:disabled` and its look are those of a `<button>`. A single `Pressable` stays a `<button>`.
  
  If your CSS or your tests find an inner `Pressable` by the tag `button`, use its class or its `testID` instead.
  
  A disabled `Pressable` inside another one now ends the press on iOS, Android, macOS and Windows too, as on the web. Before, the outer one ran.
  
  An enabled `Pressable` inside a disabled one no longer runs `onPress` or `onLongPress` on iOS, Android, macOS and Windows, by touch, mouse or key. The web does the same. Put the two side by side if the inner one has to stay usable.
- aed2281: **Breaking change.** Native now refuses some styles that built before, in React and in `StyleSheet.create`: `borderStyle: 'dashed'`, `borderStyle: 'dotted'` and `textAlign: 'justify'`. Native drew a solid border and lines that were not justified. Use `borderStyle: 'solid'` and another `textAlign`. The types no longer offer the old values.
  
  A style object of a React component now takes the same values as a stylesheet: `{ height: '100vh', gap: '1rem', padding: '8px 16px', aspectRatio: '16 / 9', color: 'oklch(0.55 0.2 250)' }`. The build refused everything but numbers, percentages and a few keywords. `StyleSheet.create` in Octane had the same limit and takes them too. The types accept these values as well.
  
  A length without a unit (`'120'`), an unknown unit (`'12foo'`) and a negative size still stop the build. A native development bundle now refuses them at run time in React and Octane, with one message. It also refuses a value with an open quote, comment or bracket, a shadow number as text, and a `shadowOffset` with one number.
  
  A browser no longer checks most CSS text that is known only at run time. Written in the source, `transform: 'skewX(10deg)'` is refused for every target, a web build too. Known only at run time, the browser applies it. In development, React and `StyleSheet.create` still throw for a value of the wrong type, such as `NaN`.
  
  A font size or line height with a unit no longer becomes `NaNrem`, a text `flex` such as `'1 1 0%'` is no longer dropped, and a `padding` or `margin` of several sides no longer lands whole on each side.
  
  **Breaking change.** A style value can no longer contain `!important`. The build and a development bundle refuse it in React and Octane, in custom properties too. A server wrote it into the HTML, where it applied, and React's client ignored it. Put the declaration into a class.
  
  A text for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `borderRadius` or the border width, style and color now stays one value. On the web, one that is not valid CSS sets nothing: `{ paddingTop: 4, padding: 'wide' }` keeps the top padding of 4. Before, each side got a part of the text. A text that becomes invalid leaves the old value there, as on a plain `<div>`. In React too, a `var()` can stand next to a side of its own, such as `{ padding: 'var(--gap)', paddingTop: 4 }`: the later one wins. On the web, a change of one of the two no longer resets the other.
  
  In Octane on native, a `flex` text without a basis, such as `'1'` or `'2 1'`, now has the basis `0%`, as in a stylesheet and in React. It was `0px`, and an item with `overflow: 'hidden'` disappeared in a column without a height. A `flex` text that is not valid CSS, such as `'-1 1'`, now sets nothing there. The number `flex: 1` keeps the basis `0px`.
  
  On the web, a changed number for `flex` costs about 0.2 microseconds more per element in the browser. It is written as the whole `flex` text now, not as `flexGrow` alone, so a refused text after it keeps the number.
- 913a1a8: On iOS and Android, a touch that stops a coasting scroll no longer presses what is under it: no `onPress`, long press, `:active`, focus change or keyboard dismissal. Before, such a touch ran `onPress` on Android and showed the pressed look on iOS.
  
  On iOS this includes the bounce at the end of a list, where a plain `UIButton` does press. Your app's own buttons keep that behavior.
  
  In content that can scroll, `:active`, the pressed style and `onPressIn` wait 100 ms and do not come if the touch becomes a scroll. After a quick tap, `onPress` runs at the lift and the pressed style shows for at least 150 ms. `onPressIn` and `onPressOut` now come with the pressed look; `pointerdown` and `pointerup` still come with the finger.
  
  **Check your code:**
  
  - **`onPress` can now run before `onPressOut`.** On iOS and Android this happens in content that can scroll, when the finger lifts in less than about 250 ms. Before, `onPressOut` always came first, as it still does on the web and on desktop. Do not read in `onPress` what `onPressOut` stores: use `onPress` alone for the action, and `onPointerUp` for the moment the finger lifts.
  - **`event.preventDefault()` in `onPressIn` no longer keeps a text field focused,** and nothing reports it. Call it in `onPointerDown`. On macOS and Windows the button takes focus either way.
- 9ef8293: **Breaking change.** A prop that `Slider` does not have is now a build error when you import `Slider` from `@bake-native/react` or `@bake-native/octane`. Before, it was dropped without a message; only an import from `/ui` was checked. The message names what to use: `min` and `max` for `minimumValue` and `maximumValue`, `onValueChange` for `onSlidingComplete`. There is no color prop: each platform draws the slider in its own colors.
- 49f1101: **Breaking change.** A `style` prop and `StyleSheet.create` take every CSS property that native draws, such as `boxShadow`, `touchAction`, `paddingInline` or `borderTop`. Until now React knew a shorter list: `bake build` and a development app refused the other names, and a release app dropped them without a word.
  
  - **Look at your release app once.** A property that it dropped starts to apply. For example, a `boxShadow` in a style that a component gets at run time now draws its shadow. Remove the ones you do not want.
  - Text properties on a `View`, such as `color` or `fontWeight`, apply to the text inside it, as in CSS. React's `Text` keeps its own `fontSize`, `fontFamily` and `whiteSpace`. The types allow them too: `TextStyle` and `ViewStyle` are the same now.
  - A native release app logs one warning for each property name that has no effect. The warning holds the name and never the value. The warning about a CSS variable that cannot be read no longer holds its value either.
  - `mask`, `maskImage` and `verticalAlign` in a style are errors in development, as they are in a class. Native never drew them.
  - `WebkitFlex`, `WebkitFlexGrow` and `WebkitFlexShrink` as a number have no unit. They got `px`.
- 806b176: iOS: a SwiftUI `Menu` can open from a view of your app. Put the view in `<Menu.Label>` (or `MenuLabel`), as in `ContextMenu.Trigger`: `<Menu label="More"><Menu.Label><BakeView>…</BakeView></Menu.Label>…</Menu>`. The `label` of the `Menu` is then what VoiceOver reads, so a missing or empty one is a build error. Nothing inside the label takes a touch of its own. A `systemImage` on such a `Menu` would not be seen, so it is a build error too.
- bfddae1: **Breaking change.** A `Picker` of `@bake-native/react/ui` or `@bake-native/octane/ui` with a `class` inside a `Host` throws on iOS when it is drawn. SwiftUI draws that picker, and the class did nothing without a word. Remove the class, or take the `Picker` outside the `Host`, where the class works. If the picker is in the first frame of a baked screen, the error stops the build; otherwise it happens in the running app. The type of React's `Picker` has `class` now, as Octane's does.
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
- 1d34e46: **Breaking change.** Octane's `Switch` from `@bake-native/octane` refuses a prop that it does not have, such as `label` or `onChange`, as React's `Switch` does. The lowercase tags `<switch>` and `<slider>` are checked in the same way. React's `Slider` refuses `appearance`, and React's `Picker` refuses `appearance="native"`: both did nothing there. Before, these props were dropped without a message.
- 857686e: **Breaking change.** `trackColor`, `thumbColor` and `ios_backgroundColor` on `Switch` are now an error that says what to do. Before, they were dropped without a message. Each platform draws the switch in its own colors, so remove the prop.
  
  `hidesWhenStopped` on `ActivityIndicator` is an error for the same reason: a stopped indicator always renders nothing.
- 9dbfcf8: **Breaking change.** On the web, each screen of a `ScreenStack` is now a flex column, as on iOS, Android, macOS and Windows: the root of a page can shrink to the screen, so put content that is taller than the screen in a `ScrollView`. The same is true for the screens of both router packages.
  
  Before, a page with `flex: 1` at its root was only as high as its content. Now it fills the screen.
  
  Some other pages look different on the web. They now look as on the other targets:
  
  | Root of the page | Before | Now |
  | --- | --- | --- |
  | `overflow: auto` with long content | as high as the content | as high as the screen, and scrolls itself |
  | `height: 2000px` with little content | 2000 px | as high as the screen |
  | `display: inline-block` | as wide as its content | as wide as the screen |
  
  To keep the old height, add `flexShrink: 0` to the root of the page. For the old width, add `alignSelf: 'flex-start'`.
  
  A page with long content and no `height` or `overflow` at its root keeps its height, and the screen on the web scrolls as before.
- d150e20: On the web, a `TextInput` with `multiline` no longer shows the browser's handle to change its size. No native target has one. To get it back, add `@supports not (-bake-native: true) { .notes { resize: vertical; } }` to your CSS and give the field the class `notes`.
- 9ce8682: **Breaking change.** On the web, an open `<Modal>` or `<Overlay>` is now above the whole page, as on iOS, Android, macOS and Windows. The `opacity`, `transform`, `filter`, `overflow` and `zIndex` of its parents no longer fade it, move it, clip it or let clicks through to other content.
  
  What can change in your app:
  
  - A toast or another element that the page draws outside the app is now below an open layer, whatever its `z-index` is. Show it from the app instead, in an `<Overlay>` with a higher `level`.
  - When a modal and another modal inside it open in one change, the inner one is on top, has the focus and gets Escape. Before, Escape closed the outer one.
  - A layer with a lower `level` than the modal it is inside is now under that modal.
  - Content that mounts while a modal is open is hidden from the keyboard and screen readers until the modal closes.
  
  This needs Chrome 114, Firefox 125 or Safari 17.4. Older versions of Chrome and Firefox keep the place that the layer had before. The error screen of `bake dev` stays above open layers.
- 297decc: A view made with `defineCustomView` passes on every accessibility prop, `aria-*` and `data-*` attribute. React lost `accessibilityValue`, `accessibilityLiveRegion`, `accessibilityElementsHidden`, `importantForAccessibility`, `aria-*` and `data-*`; Octane lost all of them. Octane's `TouchableOpacity`, `TouchableHighlight` and `ImageBackground` pass on the props of `Pressable` and `View`, as React's do.

### Patch Changes

- e1c7a6d: `accessible={false}` now works. A `Pressable`, `View`, `Text` or `Image` with it has the ARIA role `none`, unless you write another role. Screen readers reach what is inside a `Pressable`, such as a text field, and a touch still presses it. It is no keyboard stop, except on Android. Before, the prop did nothing and the `Pressable` stayed a button that hid its children on iOS. A written `role="none"` works the same way. On the web, such a `Pressable` is a `<bakenative-button>` instead of a `<button>`.
- 7d1fe41: On Android, a row of a `List` that is on the screen no longer goes blank when more rows are in view than the list has slots. A new row took the slot of a row that was still shown.
- d3f5a7b: Show the focus ring as Chromium does when a dialog opens or closes, or when a script moves focus. A dialog that is open on load or opened from the keyboard now rings its first control; one opened by a mouse or touch does not. A `<Pressable>` counts as a `<button>` whatever its role, so a dialog opened by pressing a tab or a checkbox does not ring either, while a `<View onPress>` behaves as a `<div>`. The rule is in the native core, so every renderer and platform shares it. The `.baked` first screen now keeps every event handler flag, where it used to drop those above the first sixteen, so a control in a dialog that is open on load has its focus before JavaScript runs. Focus that a script moves with `focus()` or `blur()`, or a tap moves in a native text field, now shows at once instead of with the next change on the page.
- 9644335: Two repairs for a button that is held. A button that becomes disabled while it is held no longer runs `onLongPress`. On native targets, a long press whose finger lifts outside the button no longer swallows the next press by a key or a screen reader.
- ad4dba3: `<ImageBackground>` keeps its picture inside its own box and behind its children, on every target. The box had no `position`, so the picture filled a box further out and covered text and other children without a `position` of their own. On the web the picture also kept its natural size. The box now has `position: relative` and `isolation: isolate` as defaults. A `position` of yours wins, from `style` and from a class.
- d8f39f8: A row of a `List` with `estimatedItemHeight` that renders nothing takes no space, on every target. Before, it kept the estimated height, so a closed section left a gap. Rows that open again get their height back, also when they were not rendered: give the list a new item for them.
- d8a60f3: An animated `scrollToEnd`, `scrollToOffset` or `scrollToIndex` of a `List` no longer blocks Android when the goal is
  far away. The list bound and rendered every row on the way, which took about 10 seconds for 1,040 messages. Now it
  goes to two viewports before the goal at once and animates the rest. It also ends exactly at its goal when rows get
  their own heights, come or go on the way.
  
  `FlatList` and `SectionList` no longer call `onEndReached` twice when the rows near the end turn out higher than their
  estimate.
- 41e3468: A scroll of a `List` ends at the same place on every target:
  
  - `scrollToEnd` goes to the end of the rows with their real heights, also in the first `onLayout` of a page. `scrollToOffset` stays at its offset, also when that is the end at the moment of the call. Before, iOS and Android took the one for the other.
  - A `stickyToBottom` list that is sent back to its end follows new rows from the call on, also while the scroll is animated.
  - `scrollToIndex` in the commit that creates an `inverted` list goes to its row.
  - On Android, a mouse wheel and a screen reader end a scroll of the app, as a finger does. On iOS and Android a finger that only stops an animated scroll leaves the list where it is.
  - A `stickyToBottom` list at its end on macOS and Windows stays there when the list gets lower or higher, as when a text field under it grows.
  - `scrollToIndex` and `scrollToEnd` of a list that is not shown do nothing, as in a browser. The list is where it was when it is back.
- 1263316: On the web, a `List` with `estimatedItemHeight` no longer stops with a "maximum update depth" error when many rows are much smaller than the estimate. It measures them over several frames.
- 79bf953: React and Octane lists can report which rows are on screen. Pass `onVisibleItemsChange` to receive the visible data indices after the first layout and whenever that set changes. Rows mounted outside the viewport are excluded.
- 6ee4dfa: `numberOfLines` ends a word that is too wide for the box in "…", also where no further line is hidden, on the web and on every native target. Set `textOverflow: 'clip'` on the `Text` to cut the word without it. React's `Text` takes `textOverflow` in `style` now, as Octane's does; a checked build refused it.
  
  `numberOfLines` no longer shows a `Text` whose `style` has `display: 'none'`.
  
  A CSS line clamp without `text-overflow`, such as Tailwind's `line-clamp-1`, now cuts such a word without "…" on native targets, as Chromium does. Add `text-overflow: ellipsis` (Tailwind's `text-ellipsis`) to get it back.
  
  `text-overflow: ellipsis` now ends every line with a too wide word in "…" on native targets, as in Chromium. Before, only the last line got it.
- d515f63: Fix an Octane app on iOS and Android that threw or hung when an effect called `focus()` or `blur()` on a button or another element that is not a text field, and its `onFocus` or `onBlur` set state. The effect now runs once and the new state is shown, as on the web.
- 2213540: Lists made with `createOctaneSignalAdapter` show the right rows from the first screen on: a row that the native list picked while the page was first put on the screen was lost before. A handler that runs while the page is being updated no longer starts a second update inside the first.
- ddd3abf: The `ref` of an Octane `TextInput` is the field on every platform, with `focus()` and `blur()`, as the docs say and as in React. It stayed `null` before, and its type refused the prop.
- 07ced82: **Breaking change.** The placeholder of a `<TextInput>` has the same color on every platform. `placeholderTextColor` now works on iOS, Android, macOS, Windows and the web, where it was ignored before, and it wins over a `::placeholder` rule. Without a color of the app, the placeholder is `#757575`, as in browsers. Before, each platform used a color of its own, which was hard to read in dark mode on Android. To keep another color, set `placeholderTextColor` or `::placeholder { color }`.
- 0773cba: **A `scrollTo` in the event that creates a `ScrollView`, or adds rows to a `ScrollView` or `List`, now reaches its place.** Before, on the native platforms, it was limited by the content from before the change: a new box stayed at 0, and "add rows, then scroll to the end" stopped at the old end. The scroll now waits for the update of that event, and `onScroll` tells the final offset once. With several scroll calls in one event the last one wins, also between `scrollToOffset`, `scrollToEnd` and `scrollToIndex` of a `List`. `scrollToIndex` also reaches a `List` on Android and iOS when nothing else changes and the app has no stylesheet, and it runs no layout. A native host that calls `bake_node_scroll_to` itself has to commit after it when other changes wait.
- daba179: `Slider` takes `aria-hidden`, from the root of the package and from `/ui`, on all five platforms. Screen readers then skip the slider. Before, the prop was a build error, and a spread that held it was ignored without a word. A `Slider` inside a `Host` on iOS needs an app built with this version: an update for an older app leaves it visible to VoiceOver.
- c991577: `rows` of a multiline `TextInput` from `@bake-native/react/ui` and `@bake-native/octane/ui` now works on every target. On Android, macOS and Windows, and on iOS outside a `Host`, such a field was always two lines tall. A field with `rows={3}` or more gets taller there, and one with `rows={1}` gets shorter.
- 8762e65: On the web, a `List` that got rows above while it was scrolled does not move its rows in the document at the top while one of them has the focus, a text selection or a press. A syllable that is being typed goes on, the selection stays, and the click arrives. The next scroll or render after that puts the rows in order.
- 2213540: On the web, every `onPressIn` of a `Pressable` now gets one `onPressOut`, unless the button is removed first. Before, `onPressOut` was missing when the browser started to scroll, when the mouse left the button and let go outside, when the window lost the focus, and when the button was disabled while it was pressed. The handler gets `{ type: 'pressout', nativeEvent, currentTarget, clientX, clientY, … }` there, no longer the `pointerup` event itself; its `preventDefault` and `stopPropagation` do nothing. Only the first finger or the main mouse button starts a press: a right or middle click runs no `onPressIn`.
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
- Updated dependencies [fc6b4a7]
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
- Updated dependencies [642b827]
- Updated dependencies [49f1101]
- Updated dependencies [abf7102]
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
- Updated dependencies [bfa06cc]
- Updated dependencies [daba179]
- Updated dependencies [f71bab7]
- Updated dependencies [97a3f80]
- Updated dependencies [154e449]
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
- Updated dependencies [913a1a8]
- Updated dependencies [0773cba]
- Updated dependencies [12c95b7]
- Updated dependencies [4afb3c6]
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
- Updated dependencies [f71bab7]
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
- Updated dependencies [c7bcace]
- Updated dependencies [0f2ecb1]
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
- Updated dependencies [613fc3c]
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
- Updated dependencies [fc6b4a7]
- Updated dependencies [b22e949]
- Updated dependencies [aed2281]
- Updated dependencies [4458bce]
- Updated dependencies [1a71a41]
- Updated dependencies [820ab47]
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
- Updated dependencies [7e69b58]
- Updated dependencies [abf7102]
- Updated dependencies [5f250a4]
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
- Updated dependencies [d297aa7]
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
- Updated dependencies [daba179]
- Updated dependencies [fc6b4a7]
  - @bake-native/core@0.14.0
  - @bake-native/screens@0.4.0
  - bake-native@0.14.0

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
- 32a3872: Add controlled Overlay and Modal layers with level ordering, outside taps, focus trapping and backdrop colors. Back and Escape give active layers priority over BackHandler subscriptions.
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
- 390b080: Use lowercase primitives in Octane, including `pressable` and `svg`. Shared code rejects unsupported tags and primitive CSS type selectors. Both renderers export Slider, Svg and WebView from the root.
- 87994da: **Breaking change.** `<text>` and `<tspan>` inside an `<svg>`, which 0.12.0 drew, are refused.
  
  Text inside an SVG in your app code now stops the build with a clear error on every platform, instead of being drawn differently or not at all. Place `Text` over the SVG for labels. SVG text elements that plain JavaScript creates at run time are an error on native in development. A release build leaves them out, draws the rest and writes one console error per tag. In development, an SVG loaded at run time that contains text gives one warning.
- 08ae073: **Breaking change for existing standalone mobile hosts.** Import `useAlert` from `@bake-native/react` or `@bake-native/octane` to show dialogs on the owning screen. Embedded and multi-root apps now receive `E_ROOT_CONTEXT` from global `Alert.alert`. Standalone hosts should set `rootView.isAppRoot = true` before loading their bundle.
  
  Disposing the root closes its dialog. Without a presenter, `alert` throws `E_UNAVAILABLE` before enqueue. Excess buttons throw `E_UNSUPPORTED` synchronously on Android and desktop (three buttons) and in browser dialogs (two).
- 7e85eb7: **Breaking change for existing standalone mobile hosts.** Global `AppState` reads and subscriptions now throw `E_ROOT_CONTEXT` when the host has no app-level root or multiple roots. Declare the single app root to keep global access, including before mount.
  
  - On iOS, set `rootView.isAppRoot = true` before loading the bundle.
  - On Android, set `rootView.isAppRoot = true` before loading the bundle.
  
  New standalone starters already set this flag. For embedded screens, leave it off and call `useAppState()` from `@bake-native/react` or `@bake-native/octane` to follow the owning screen.
- d4786fa: **Breaking change.** When two names in a `style` set the same side, the later one now wins on every target, as in CSS. `{ paddingHorizontal: 8, padding: 4 }` gives a padding of 4 on every side; before, it gave 8 on the left and right.
  
  - It holds for `padding`, `margin`, `inset`, `gap`, `flex`, `overflow`, `background` (Octane) and the border properties, and for a style array, whose entries count one after another. To keep the old look, write the shorthand first and the sides that differ from it after it.
  - On the web, changing or removing one of the two in an update now gives the same result as a new element.
  - `Modal` and `Overlay`: a `padding` or `margin` in the app's `style` now applies on every target. Before, they were reset to 0 in most cases (React: always; Octane: except some styles that set `padding` or `margin` itself). A `Modal` or `Overlay` that sets them can look different; remove them to keep the old look.
  - React (release builds) and Octane: a negative `flex` now shrinks by its own number: `flex: -2` gives `flex-shrink: 2`; before, every negative number gave 1. `flex: -1` is unchanged, and a React development build still refuses the others. To keep the old look, write `flex: -1`.
  - `SectionList`: the paddings and gaps in `contentContainerStyle` follow the same order.
  - `List` and `KeyboardAwareScrollView`: `overflow` in the app's `style` now wins over their own `overflowY` on native too, as it did on the web. To keep the old look on native, remove `overflow` from the style.
- 8f07c74: **Breaking change for Octane.** `onChange` on `TextInput` now runs on every edit, not only on commit.
  
  TextInput now calls both `onChangeText(text)` and `onChange(event)` on each edit in React and Octane, matching React Native and controlled React fields. Read `event.target.value` for the full text. Octane apps that used `onChange` for commits should use `onSubmitEditing` for Return or `onBlur` for focus loss.
  
  Octane consistently treats shared `<input>` as TextInput. Shared builds now suggest the appropriate control for unsupported HTML input types such as checkbox and range.
- 2f1c968: **Breaking change.** `hidden` on the ready-made parts of `@bake-native/react/ui` and `@bake-native/octane/ui` works as in a browser, on every target.
  
  - On Android and Windows, a `Host`, `Column` or `Row` with `hidden` was still shown. It is hidden now.
  - A `display` that your app sets on a part wins over `hidden`. On the web, `hidden` won before. If a hidden part shows now, remove your `display` while the part is hidden.
  - With Tailwind's preflight, `hidden` still wins on the web, because the preflight has its own `[hidden] { display: none !important }`. On native targets, which do not load the preflight, your `display` wins.
- 577e803: Add `ref.measureInWindow(callback)` returning `(x, y, width, height)` in OS window CSS pixels (including scroll offsets and transforms, aligned with `<Modal>`) on `View`, `Text`, and `Pressable` refs across `@bake-native/react` and `@bake-native/octane`.
- d036724: **Breaking change for a root that does not start at the top left of its window,** such as an embedded card or a desktop page below the title bar. `clientX`, `clientY` and `getBoundingClientRect()` now count from the OS window, not from the root. If your app added the root's offset itself, remove that. For a position inside an element, subtract its `getBoundingClientRect()` from `clientX` and `clientY`.
  
  Align pointer `clientX`/`clientY` (touch, hover, and wheel) and `getBoundingClientRect()` with `ref.measureInWindow()` and `<Modal>` in OS window coordinates across page and modal surfaces (even when the root is embedded in an offset Brownfield container or below an opaque header), and migrate built-in CSS sliders and examples from mixing `onLayout` with pointer coordinates to `getBoundingClientRect()` at press. A page-scrolled `<List>` in React and Octane keeps showing the right rows in an offset root and inside a `<Modal>`.

### Patch Changes

- 87994da: Report every unsupported ref member of an Octane file in one build. Before, a build named only the first.
- 8e95b21: Give Universal UI `BottomSheet` an opaque light/dark bottom-anchored surface with squared bottom corners, `max-height`, vertical scrolling, and bottom safe-area padding on desktop and Android hosts.
- a008b83: Report unsupported members on primitive refs and event targets during native builds. View refs expose transform, opacity and window measurement methods. Event targets retain the native element APIs.
- 7a28dde: Give `<Switch>`, `<Slider>` and `<TextInput>` the same default size on native as on web:
  
  - A native `<Switch>` matches `[role='switch']` in CSS and takes the same 51 × 31 px box with no margin. The checkbox margin it had before made the label next to it 7 px narrower.
  - A native `<Slider>` is 160 × 28 px with no margin, as on web. A plain `<input type="range">` keeps its 129 × 16 px.
  - A single-line text input is as wide as Chromium makes it: it honors `size` (20 by default) and uses the average and maximum character width of its font instead of a fixed 180 px. Its `width` stays `auto`, so it still stretches in a column.
  - `<TextInput>` takes `size` in React and Octane, and passes it on for a single-line field on web and native.
- 7a6d587: Share List slot assignment, recycling and cleanup across React and Octane through the core host API.
- 834c3b1: Move explicit keyboard views with the native keyboard while preserving their transforms. On the web, read the current keyboard height even when the keyboard opened before subscription.
- eb2862a: Unify build-time inline style validation and native Signal runtime style encoding behind a single source of truth backed by `bake-css`:
  
  - **Now works inline on native**: All `bake-css`-supported CSS properties and multi-token fallbacks that do not fit a single direct numeric/enum `STYLE_KEY` entry now route cleanly through the inline CSS text path (`border`, `borderTop`/`Right`/`Bottom`/`Left`, `boxShadow`, `isolation`, `transformOrigin`, `backdropFilter`, `textShadow`, `outline`/`outlineStyle`, `justifyItems`, `rotate`, CSS Grid inline properties such as `gridTemplateColumns`/`placeItems`, multi-value `gap`/`borderRadius`/`borderWidth`/`overflow`, `aspectRatio: '16 / 9'`, `maxWidth`/`maxHeight: 'none'`, `fit-content`/`vmin`/`vmax`, CSS Color 4 functions like `oklch(...)`, CSS-wide keywords, `Transform` builder instances in release/signal builds, the 5 missing CSS named colors, and ordered/repeated transforms).
  - **Visible behavior change for mixed inline styles on native**: Mixed inline styles in the same shorthand/longhand family — such as `{ padding: 16, paddingTop: 'env(safe-area-inset-top)' }` (or `calc()` / `var()`), `{ borderWidth: 3, border: '1px solid red' }`, `{ rowGap: 4, gap: '8px 16px' }`, and `{ backgroundColor: 'red', background: 'linear-gradient(...)' }` — now follow CSS author declaration order on native instead of letting the numeric/direct property override the later CSS declaration. Unrelated numeric families remain on the O(1) numeric fast path.
  - **Now fails closed at build time and in development**: Unknown or misspelled inline style properties (`backgroudColor`), unsupported CSS properties (`userSelect`, `float`), CSS container queries (`containerType`, `containerName`, `container` — use `@media` for viewport breakpoints or `onLayout` for the size of one element), non-finite numbers (`NaN`, `Infinity`), and values rejected by `bake-css` (`border: 'banana'`, `boxShadow: 'banana'`, `gridTemplateColumns: '1fr 1ff'`, `textDecorationLine: 'wavy'`) fail native builds and throw in dev runtime (via `bake-css-lint` statically / during first-screen bake and `__bn.lintInlineStyle` dynamically in dev, with no duplicate JS CSS-value allowlist). In production builds, dev diagnostics and the property table are stripped (`0` extra dev bytes in Hermes `.hbc`) and an invalid dynamic declaration is ignored individually without crashing.
  - **Bug fixes**: Fixed `grad` angle parsing (`100grad` = `90deg`), non-finite dimension guards, lenient `textDecoration` parsing, and native `KeyboardToolbar` / `Modal` inline styles.
- 2a4fc42: Preserve `Transform` builder instances (`transform().translate(...)`) in React release builds and direct Signal style encoding, only use separate numeric `STYLE_KEY` transform slots when operations are strictly in core's canonical `T -> R -> Skew (single) -> S` order with no repeated axes (delegating repeated or reordered lists across `Transform` builders, RN arrays, and CSS strings to ordered CSS text), and add the 5 missing named colors (`maroon`, `fuchsia`, `lime`, `olive`, `aqua`) to the native Signal color encoder.
  
  Visible effect on native: an app that repeats or reorders transform operations (for example `transform().translate(10, 0).rotate(45).translate(10, 0)` or `[{ scale: 2 }, { translateX: 10 }]`) will look different after this update and will now match the web.
- d36ca89: Publish shared React JSX under the `bake-react` export condition with a `bakeNative.intrinsics` range. BakeNative checks the range and supplies the app's primitives on web and native. Libraries with a renderer peer can also use lowercase tags.
- 8c69520: On iOS and Android, `KeyboardAwareScrollView` moves the focused field with the keyboard and scrolls back up when you select a previous field above the visible area. `KeyboardToolbar` now slides into view with the keyboard so it no longer covers fields as the keyboard starts to open.
- 92030e1: Keep the views of keyed children that change their order. On iOS, Android, macOS and Windows a keyed row that moved could disappear from the screen. A moved node now keeps its view, focus, keyboard, selection, scroll offset and running animations, as the DOM's `moveBefore` does. Two limits stay. A `List` can create a keyed row again when its data changes, and a text field in it then loses focus and unsaved text. On iOS and Android, a text field in a custom native view can lose focus when the view's keyed children change their order.
- d4786fa: Keep a row of a `List` mounted, with its focus and text, when rows are added, removed or moved around it and its key stays on the screen. This applies to lists that scroll with the page and to every list on the web. A list with its own height on iOS, Android, macOS and Windows still mounts its rows again when their positions change.
- 01401ac: Use the shared pointer- and keyboard-driven `CssSlider` for `Slider` on macOS (both inside and outside `Host` and in the `ui/swift-ui` macOS fallback), removing GPUI's non-interactive custom-painted slider path so mouse clicks and drags update slider values reliably on macOS and Windows.
- 54c5336: Fix native CSS attribute selector matching for SVG case-sensitive attributes (such as `[viewBox]` on `<svg>`, #434), forward arbitrary `data-*` and `aria-*` attributes from Octane native primitives so `content: attr(data-*)` pseudo-elements and attribute selectors resolve on native (#382), and preserve `false` values as `"false"` on `data-*` and `aria-*` attributes across React, Octane, and core to match React DOM.
- ade1ffa: Octane `<TextInput>` now uses `box-sizing: border-box` on Web and native, matching React `<TextInput>` for both single-line and multiline fields. On Web, fields with an explicit `width` or `height` now render smaller because padding and borders fit inside that dimension. For example, the `scroll` field with a 36px height and a 1px border on each side shrinks from 38px to 36px tall. Set `box-sizing: content-box` to keep the previous Web size.
  
  On native, raw HTML `<input>` elements of types such as `text`, `date`, `time`, and `datetime-local` now default to `box-sizing: content-box`, matching Chromium. Padding and borders now add to an explicit `width` or `height`, making the field larger. Set `box-sizing: border-box` to keep the previous native size. Search inputs still default to `border-box`.
- 472f71e: Web modals now move focus and start handling backdrop presses as soon as they appear, so the first tap reaches the modal.
- 617868f: Scoped `<style>` rules in Octane `.tsrx` components now also apply to secondary `*Class` / `*ClassName` props (such as `contentContainerClass` and `contentContainerClassName`) and namespace-imported BakeNative primitives (`import * as Bake from '@bake-native/octane'; <Bake.View />`) on both web and native targets.
- 1cf6b50: In Octane apps, scoped `<style>` rules now apply to imported PascalCase primitives (`View`, `Text`, `Pressable`, etc.) just like lowercase tags — rules that were previously ignored may now take effect. Web `<Header>` also adapts its default surface and border to dark mode and now sets its own default title color (dark text in light mode, light text in dark mode) instead of inheriting it, so an app that sets `backgroundColor` should set `titleColor` as well (matching native behavior).
- d5b860e: **Breaking:** remove the `@bake-native/react/signal` entry and its alternate reconciler. Import `List` from `@bake-native/react`. Custom Node hosts and the React testing utilities can use `reactRenderer.createRoot(driver, options)` from `@bake-native/react/renderer`. Native bundles still use `mount(App)` from that entry.
  
  React and Octane now route native Modal close requests through `onRequestClose` even when it is the only handler. The Modal stays open until the app changes `visible`.
  
  A native Switch now keeps an explicit `value={false}` when `aria-checked` is true. Removing the value lets the accessibility attribute take effect again.
  
  **Breaking:** an app-registered custom view (type ID 100 or above) no longer receives the top-level `points` prop. Put the data in `customPayload` and read it there in the native view: `<CustomView customTypeId={100} points={data} />` becomes `<CustomView customTypeId={100} customPayload={{ points: data }} />`. The old form is an error that names `customPayload`: in the build where the type ID is visible, otherwise in development. The built-in Chart still accepts `points`.
- 2156fd4: Preserve scoped layout defaults, explicit image dimensions and inline line breaks when migrating HTML to primitives. Octane pickers and sliders support native browser controls with `appearance="native"`.
- f14528d: Web Pressables now inherit font size and line height from their parent. ScrollViews respect `flex-shrink` from stylesheets. On desktop, scrolling inside a Modal no longer moves the page behind it, even when a nested ScrollView reaches its end.
- 6c3b624: Expose Text with an aria-level from 1 through 6 as a heading on web and native. Native views with a press action default to buttons, and Octane switches expose the switch role on web. Explicit roles take precedence.
- e1f87b9: **Breaking change.** An app that uses `WebView` or `CameraView` for macOS or Windows no longer builds, because the desktop hosts have neither. Put the use behind an `import.meta.env.BAKE_TARGET` branch and offer something else there, such as `Linking.openURL` or a text input, or implement the view for that desktop target in your app.
  
  The build also refuses two native views with the same name or type number on every target, and names both files: rename one of them. A view the host did not register is now an error in a checked build and a log entry in release, instead of an empty box. Register each view before the app loads the bundle. Registering the factory is enough. In a starter app, rebuild the app. The build warns when `resumable: 'interaction'` meets `onWheel` on a baked screen: set `resumable: true` in `bake.config.ts` if the wheel must work first. A node with more than 65,535 styles on a baked screen stops the build: give it fewer.
- f82a20f: `bake build --json` now reports the rule id, file, line and column when it refuses an element or an input type, as it does for other errors.
- 60e8a8a: `Slider` in `@bake-native/react` / `@bake-native/react/ui` and `@bake-native/octane` / `@bake-native/octane/ui` now accepts and forwards `style`, `class`, and `className` across web and native targets without clobbering internal `.bake-ui-slider` / `.bake-ui-range` classes or track/thumb styles, and default slider rules stay at zero specificity so author widths cleanly override the 160px default.
- 4b7de80: Reject unsupported SVG attributes and handlers in the direct React renderer. Preserve scoped classes on lowercase Octane primitives that render as components and report those components inside static `@for` rows.
- e56b79f: On the web, `<List>` without a `style` prop now discovers and listens to its active vertically scrolling ancestor (re-resolving as list height or container size changes and falling back to `window` for full-page apps), and `<ScreenStack>` fills definite-height host containers with `height: 100%` instead of overflowing to `100vh`. For existing full-page web apps whose `<ScreenStack>` falls back to viewport height, it now subtracts a sibling `.bake-ui-tabbar-space` (`calc(100vh - <tabbar>)`) when a tab bar is present.
- fe00f70: Give the web `Header` of React and Octane the height the desktop hosts use: 44 px, and 56 px with `largeTitle`. Before, its padding, buttons, border and the page's line height made it 45 to 63 px high, or more when a long title wrapped. A long title is now cut with an ellipsis.
  
  Octane: the web `Header` now has its background and bottom border when the app uses no other component of `@bake-native/octane/ui`.
  
  `bake build` refuses an unknown `systemImage` of a header item in every chunk of a native bundle. Before, it did not look at a chunk without the text "icon".
- e2da628: Apply the zero-specificity view layout marker (`bake-view` in React, `data-bn-view` in Octane) to `KeyboardAwareScrollView` outer and inner wrappers on Web so `box-sizing: border-box` matches native hosts while still letting author CSS override `box-sizing`.
- 4f7e246: Suppress the default browser focus outline on the web `Modal` container via a zero-specificity `:where(.bake-modal) { outline: none; }` rule so author `border` and `outline` styles are preserved.
- 8f4a0c5: Warn at build time and in web development mode when `<Pressable>` uses a non-flex/non-grid `display` value (such as `block` or `inline-block`), which HTML `<button>` vertically centers on web, and recommend `display: flex` (or `inline-flex`) with explicit `alignItems` and `justifyContent` for label alignment.
- Updated dependencies [18bc62e]
- Updated dependencies [87994da]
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
- Updated dependencies [14c382a]
- Updated dependencies [363bba7]
- Updated dependencies [7a28dde]
- Updated dependencies [7a6d587]
- Updated dependencies [7d4d90f]
- Updated dependencies [dbb46be]
- Updated dependencies [07d7195]
- Updated dependencies [291fc15]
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
- Updated dependencies [a855d91]
- Updated dependencies [d36ca89]
- Updated dependencies [5db3ba9]
- Updated dependencies [b00aa60]
- Updated dependencies [761d4b5]
- Updated dependencies [8c69520]
- Updated dependencies [92030e1]
- Updated dependencies [fe00f70]
- Updated dependencies [d4786fa]
- Updated dependencies [7be2f23]
- Updated dependencies [fb66628]
- Updated dependencies [54c5336]
- Updated dependencies [f14528d]
- Updated dependencies [89d5d2d]
- Updated dependencies [ade1ffa]
- Updated dependencies [8866952]
- Updated dependencies [3dcfed0]
- Updated dependencies [18bc62e]
- Updated dependencies [390b080]
- Updated dependencies [fe00f70]
- Updated dependencies [1cf6b50]
- Updated dependencies [291fc15]
- Updated dependencies [d5b860e]
- Updated dependencies [c06850d]
- Updated dependencies [2156fd4]
- Updated dependencies [f14528d]
- Updated dependencies [6c3b624]
- Updated dependencies [2f1c968]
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
- Updated dependencies [f82a20f]
- Updated dependencies [08ae073]
- Updated dependencies [7e85eb7]
- Updated dependencies [4a598f7]
- Updated dependencies [bff0c31]
- Updated dependencies [60e8a8a]
- Updated dependencies [d4786fa]
- Updated dependencies [8a3f6c3]
- Updated dependencies [2f1c968]
- Updated dependencies [52e0fd3]
- Updated dependencies [577e803]
- Updated dependencies [e56b79f]
- Updated dependencies [fe00f70]
- Updated dependencies [ef24eb6]
- Updated dependencies [5f819c1]
- Updated dependencies [8f4a0c5]
- Updated dependencies [f48c58d]
- Updated dependencies [b31bc32]
- Updated dependencies [b69fed4]
- Updated dependencies [d036724]
- Updated dependencies [f01f2bc]
  - @bake-native/core@0.13.0
  - bake-native@0.13.0

## 0.12.0

### Minor Changes

- e64e89a: Add dynamic item height measurement (`estimatedItemHeight`), chat timeline controls (`stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, and `ListHandle` ref), and accurate per-slot bound/unbound coordinate reporting to `bake-core` for `<List>` across Web, iOS, Android, macOS, and Windows.

### Patch Changes

- 1364820: Emit a clear, deduplicated hydration mismatch warning (via `console.warn` and `__bakeReportWarning`) when the first-frame `.baked` snapshot differs from the initial client render in text content, element kind/custom type, missing baked nodes, or unclaimed baked siblings, while still self-healing to the live client render and staying silent when the baked frame matches.
- ea1862c: Guard the web-only `node.scrollTop` assignment in `@bake-native/octane`'s `<List>` (`syncDomScroll`) with `import.meta.env.BAKE_TARGET === 'web'` so native builds (`ios`, `android`, `mac`, `windows`) pass the `element-scroll-write` fail-closed check while preserving web timeline scrolling behavior.
- e5a9bc7: Support system text-size scaling (`fontScale`) across `.baked` first-screen snapshots and live JS metrics (`Dimensions.get('window').fontScale`, `PixelRatio.getFontScale()`, and `useWindowDimensions().fontScale`) on iOS Dynamic Type, Android `fontScale`, Windows Accessibility Text size, and Web.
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
  - bake-native@0.12.0

## 0.11.0

### Patch Changes

- Updated dependencies [1ee0928]
- Updated dependencies [d424141]
- Updated dependencies [1ee0928]
- Updated dependencies [8f3c4f3]
- Updated dependencies [1ee0928]
  - @bake-native/core@0.11.0
  - bake-native@0.11.0

## 0.10.0

### Patch Changes

- be47d31: - The error message that an invalid field's `aria-errormessage` points to becomes part of the field's accessible description, as in Chromium. iOS and the desktop hosts expose it (VoiceOver, AXHelp, UI Automation HelpText); the Android host does not yet expose a description.
  - `offsetWidth`/`offsetHeight`, `clientWidth`/`clientHeight` and `scrollWidth`/`scrollHeight` are whole pixels, as in browsers.
  - Typing into an uncontrolled field, or a field whose text no `value` prop tracks, no longer blanks it on the next render.
  - On macOS, `BottomSheet` renders as a `<dialog>`, as on Windows.
- 468b733: Harden cross-platform runtime, host, and build parity:
  - Add `BackHandler` (`hardwareBackPress` over `CloseWatcher`), `Text.onPress`, `Pressable.onLongPress`/`delayLongPress`, and `Modal.onDismiss` across `@bake-native/react` and `@bake-native/octane`.
  - Serialize `Alert.alert` calls, add native `BakeDialogs.showAlert` support on desktop GPUI (macOS `NSAlert` and Windows `TaskDialogIndirect`), guard duplicate iOS `.cancel` alert actions, and preserve Android 2-button cancel placement.
  - Buffer early `Linking` URL events before listener mount, wire iOS `inactive`/`active` `AppState` notifications, reset `Dimensions` cache when listeners drop to zero, sync Octane `useWindowDimensions` on mount, and dispatch desktop resize events on DPR changes.
  - Fix top-layer modal `getBoundingClientRect()` and hit-testing under ancestor rotations and `direct_transform`, Android multiline `\n` text height measurement and surrogate-safe ellipsis clamping, iOS custom-font ellipsis re-measurement, multi-finger UIKit touch/back-swipe handling, iOS `layoutSubviews` safe-area change detection, Android modal safe-area insets on rotation, and SwiftUI `BottomSheet` `preferredColorScheme` inheritance.
  - Support nested iOS `Info.plist` dictionaries/arrays, emit greenfield iOS module dependencies into `settings.yml` without duplicating `Info.plist` keys, support binary `ExportOptions.plist`, wire Android greenfield `sources.txt` with Configuration Cache-safe Gradle reads, fix `var` hoisting and `switch`/`export` tracking in lexical `getComputedStyle` checks, and expand no-DOM `Element`/`HTMLElement` typings.
- ad0a6be: Fix iOS multi-touch pointer delivery, production `Dimensions` and safe-area rotation notifications, native `Alert.alert` / `AppState` / `Linking.addEventListener`, `getBoundingClientRect()` under CSS `rotate()` transforms, `ScrollView` intrinsic sizing, Android `Modal` first-frame safe-area insets and root Back routing, iOS SwiftUI `scrollsPage` cutout avoidance and `BottomSheet` `colorScheme` inheritance, inline `fontFamily` / Android generic `monospace` and `@font-face` font loading, iOS `@font-face` ellipsis measurement, `TextInput` `autoCapitalize`/`autoCorrect` and native border reset, lexical `getComputedStyle` scope checking, no-DOM `Element` pointer-capture typings, and greenfield iOS/Android native module linking and App Store Connect packaging.
- be47d31: A multiline `TextInput` no longer fails the native build. Its native textarea carried `readOnly`, which native targets reject (`attribute-readOnly`), so every Octane app with a multiline field failed `bake build` for iOS, Android, macOS and Windows. `readOnly` now reaches only the web textarea.
- be47d31: The `Slider` from `@bake-native/react/ui` and `@bake-native/octane/ui` now exposes its value to assistive technology (`aria-valuemin`, `aria-valuemax`, `aria-valuenow`) and takes focus, so the arrow, Page Up/Down, Home and End keys move it by its step like a range input. A screen reader on the desktop hosts read 0 for every slider before.
- Updated dependencies [be47d31]
- Updated dependencies [f32eed4]
- Updated dependencies [98361f6]
- Updated dependencies [1e541d9]
- Updated dependencies [be47d31]
- Updated dependencies [c3df1a9]
- Updated dependencies [5b5632c]
- Updated dependencies [86d7aa0]
- Updated dependencies [b835cb0]
- Updated dependencies [be47d31]
- Updated dependencies [be47d31]
- Updated dependencies [468b733]
- Updated dependencies [ad0a6be]
- Updated dependencies [be47d31]
- Updated dependencies [1e541d9]
  - bake-native@0.10.0
  - @bake-native/core@0.10.0

## 0.9.0

### Patch Changes

- 1ad7553: `ActivityIndicator` draws in its `color` on every target. iOS also follows `size`: a 36-point box shows the large system spinner. The web, macOS and Windows draw a turning ring where they drew nothing.
- 1ad7553: Octane's `Chart` takes View's props as React's does: `ref`, `onLayout`, `onKeyDown` and the accessibility props reach the chart instead of being dropped.
- 6e52d40: `Pressable`, `TouchableOpacity` and `TouchableHighlight` now apply `padding`, `paddingVertical` and `paddingHorizontal`. `KeyboardAvoidingView` and `KeyboardStickyView` now pass the other View props on to their View.
- 1ad7553: `TextInput` on the web no longer submits on the Enter that ends an IME word (Korean, Japanese, Chinese). Octane's `TextInput` now runs `onSubmitEditing` on the web, passes it `{ nativeEvent: { text } }` as React does, and forwards `readOnly`, `autoFocus`, `placeholderTextColor`, `numberOfLines` and `onChange`.
- 1ad7553: A Universal UI `Text` whose `textStyle` sets `fontSize` without `lineHeight` gets a line 4/3 of that size on web, Android and Windows, instead of the default 20px line. A large label's box now fits its text, so `Row` and `Column` `alignment` line it up with its siblings.
- 2fe7de9: Universal UI `TextInput` runs `onSubmitEditing` on Android when the keyboard's return key or Enter is pressed while a word is still being composed. It now listens for the host's submit event on native hosts, as the renderer `TextInput` does.
- 1ad7553: On the web, the Enter that runs `onSubmitEditing` no longer clicks the button that the submit focuses. Closing a `BottomSheet` from `onSubmitEditing` returned focus to the button that opened it, and the same Enter pressed that button and opened the sheet again. A `TextInput` now prevents the default of the Enter it submits, as React Native Web does.
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [ee06fc7]
- Updated dependencies [9c286d4]
- Updated dependencies [12c8531]
- Updated dependencies [082ba61]
- Updated dependencies [17d4ff5]
- Updated dependencies [bd25a85]
- Updated dependencies [3c4573d]
- Updated dependencies [0c621fe]
- Updated dependencies [50aa659]
- Updated dependencies [2fe7de9]
- Updated dependencies [afad935]
- Updated dependencies [2fe7de9]
- Updated dependencies [2fe7de9]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [2fe7de9]
- Updated dependencies [bf7b1df]
- Updated dependencies [9c4677c]
- Updated dependencies [0a0bc6c]
- Updated dependencies [2fe7de9]
- Updated dependencies [1ad7553]
- Updated dependencies [1ad7553]
- Updated dependencies [6e52d40]
- Updated dependencies [1ad7553]
- Updated dependencies [429586a]
- Updated dependencies [792b626]
- Updated dependencies [2721bd4]
- Updated dependencies [db6024b]
- Updated dependencies [1ad7553]
- Updated dependencies [cbb4d8d]
- Updated dependencies [0894292]
  - @bake-native/core@0.9.0
  - bake-native@0.9.0

## 0.8.1

### Patch Changes

- Updated dependencies [5ceb4b7]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [a351b69]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [e580eab]
- Updated dependencies [ea7c59a]
- Updated dependencies [a32d9f0]
- Updated dependencies [d4174e0]
- Updated dependencies [3f519e5]
- Updated dependencies [95dabd7]
- Updated dependencies [f6cd78e]
- Updated dependencies [9570a89]
- Updated dependencies [e580eab]
  - bake-native@0.8.1
  - @bake-native/core@0.8.1

## 0.8.0

### Minor Changes

- 36203be: Add a production crash symbolication pipeline (`bake build` now composes TS/TSX/TSRX → JS → Hermes `.hbc` source maps with deterministic ECMA-426 Debug IDs into isolated `dist/symbols/<target>/`, and `bake symbolicate` resolves Hermes/web stacks, verifies symbol integrity, and integrates with Sentry/crash reporters) and introduce dedicated virtual component testing packages (`@bake-native/testing-react` and `@bake-native/testing-octane`) with `render`, Testing Library-style queries, `fireEvent`, `mockNativeModule`, `emitHostEvent`, `waitFor`, `cleanup`, and `octaneTestPlugin`.
- 6ff2607: Add native SwiftUI `ContextMenu` (`ContextMenu.Trigger`, `ContextMenu.Items`, and optional `ContextMenu.Preview` on iOS 16+, plus flat aliases) to `@bake-native/react/ui/swift-ui` and `@bake-native/octane/ui/swift-ui`, wire `<BakeView>` HTML/CSS portals on iOS SwiftUI hosts, and settle SwiftUI host intrinsic sizing synchronously on the first commit.

### Patch Changes

- Updated dependencies [d2ef979]
- Updated dependencies [e55878b]
- Updated dependencies [f3a2ff6]
- Updated dependencies [36203be]
- Updated dependencies [54c9878]
- Updated dependencies [b84fb87]
- Updated dependencies [15ce4e6]
- Updated dependencies [2e155fd]
- Updated dependencies [d9959f2]
- Updated dependencies [3e07edf]
- Updated dependencies [9cb670a]
- Updated dependencies [6ff2607]
- Updated dependencies [f07c673]
  - bake-native@0.8.0
  - @bake-native/core@0.8.0
  - @bake-native/screens@0.3.0

## 0.7.2

### Patch Changes

- Updated dependencies [db5babe]
  - bake-native@0.7.2
  - @bake-native/core@0.7.2

## 0.7.1

### Patch Changes

- bake-native@0.7.1
  - @bake-native/core@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [69776b8]
  - bake-native@0.7.0
  - @bake-native/core@0.7.0

## 0.6.0

### Patch Changes

- Updated dependencies [ca4bbf2]
  - @bake-native/core@0.6.0
  - bake-native@0.6.0

## 0.5.0

### Patch Changes

- Updated dependencies [dc5082b]
- Updated dependencies [3074a27]
- Updated dependencies [b45a739]
  - bake-native@0.5.0
  - @bake-native/core@0.5.0
  - @bake-native/screens@0.2.1

## 0.4.0

### Patch Changes

- Updated dependencies [547c7c8]
- Updated dependencies [bf25bf3]
  - bake-native@0.4.0
  - @bake-native/core@0.4.0

## 0.3.0

### Minor Changes

- cb4aebd: Add tab() and tabs() to the React and Octane routers. Each visited tab keeps its own navigation stack and screen state. Reselect a tab to return to its root. The router starter now includes Home, Inbox and Settings, and --template tabs selects the same starter. Rebuild mobile hosts and refresh the BakeNativeScreen spec before using tabs.

### Patch Changes

- Updated dependencies [cb4aebd]
  - @bake-native/core@0.3.0
  - @bake-native/screens@0.2.0
  - bake-native@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [ec2533c]
- Updated dependencies [b90fb5c]
- Updated dependencies [ee74b3e]
- Updated dependencies [68e3151]
  - bake-native@0.2.0
  - @bake-native/core@0.2.0

## 0.1.0

### Minor Changes

- 96eec81: Build React apps with `@bake-native/react` and keep existing Octane apps on `@bake-native/octane`. Both adapters use the shared `bake` CLI and native runtime from `@bake-native/core`. Configure fonts in `bake.config.ts` and import app APIs from the adapter root. Universal UI and SwiftUI keep their dedicated entry points. React apps can render long, fixed-height lists with `List` from the adapter root.
  
  Native React builds reject an initial screen containing only asynchronously decoded images or content hidden behind an opaque viewport cover.
  
  React swaps adjacent groups of keyed siblings by moving the smaller group, preserving native views and focus during list reorders.
  
  Rebuild native bundles with `bake build` when upgrading the host. Host protocol 4 uses `.baked` first-frame artifacts and rejects bundles built for older protocols.
- 96eec81: Import `defineConfig` and configuration types such as `BakeConfig` from `bake-native` in `bake.config.ts`. The core and renderer packages no longer export them. Install `bake-native` as a development dependency if your project only uses a global CLI.
- 96eec81: Rename native host package namespaces from `dev.bakenative` to `com.bakenative` (matching `bake-native.com`), replace `Bn*` native host/view prefixes with `BakeNative*` (public entrypoints: `BakeNativeRootView`, `BakeNativeMetrics`, `BakeNativeCustomViewRegistry`, `BakeNativeLinking`) and `Bake*` (views and internal types), and rename Rust crates and C ABI symbols from `bn-core`/`bn-jsi`/`bn_*`/`BN_*` to `bake-core`/`bake-jsi`/`bake_*`/`BAKE_*`.
- 96eec81: Add BakeNative Signal Engine architecture (`bake-core`, `bake-jsi`, `bake-host-gpui`, Signal Android `BakeRecyclerList` and iOS `BakeCollectionList` hosts, binary `.baked` zero-view cold-start adoption, fixed-box `<Text>` zero-layout updates, `hydrateRoot`, and support for `StyleSheet`, `List` and style arrays).
- 96eec81: Add first-party, frame-synchronized keyboard controller primitives (`Keyboard`, `KeyboardAvoidingView`, `KeyboardStickyView`, and `useKeyboardState`) across iOS, Android, and Web, with native `WindowInsetsAnimation` / iOS keyboard transition tracking, ref-counted manual avoidance mode (`Keyboard.setAvoidanceMode`), and interactive scroll-to-dismiss on iOS.
- 96eec81: Remove hidden `'react-native'` bundler auto-aliasing in favor of explicit unified `@bake-native/react` and `@bake-native/octane` root imports (with `tools/rn-doctor.ts` migration diagnostics), unify RN component styling and strict fail-closed prop/a11y contracts, add strictly validated dynamic inline styles and `ref.addEventListener` support, expand native Radix adapters (`label`, `collection`, `roving-focus`), and fix `bake-core` accessibility (56 ARIA roles, `aria-labelledby`, `<label for>`) and layout parity (`ring-1` zero layout inset, CSS Grid `normal` track stretching, anonymous `#text` CSS isolation).
- 96eec81: Support foldable layouts with native child slots, SwiftUI ArrangementView and custom view dependencies. The new arrangement-view and hinge registry entries let apps adopt two panes and angle readings independently.
- 96eec81: Define native modules and views in the host, or generate bindings from TypeScript with `bake module` and `bake view`. Wrap host calls with `invoke` without a spec. Calls without a spec now report missing modules at runtime. New greenfield hosts register linked registry implementations automatically after a rebuild. Embedded hosts choose what to register.
- 96eec81: Add on-demand synchronous lazy `.hbc` chunks (`__bn.evalChunk`) with zero-cascade content-hashed Delta OTA, ultra-lightweight `--resumable` / `--resumable-idle` boot shells, automatic `createRouter` per-route chunk splitting and immutable `vendor` chunk isolation, Octane Phase 2 single-screen and per-screen 0-hydration QRL (`__bn.bakedNode` / `__bn.bakedNodeIndex`), and Pre-Hermes interaction capture/replay on iOS and Android.
- 96eec81: Breaking change for list imports. React and Octane now expose one `List` component. Pass `data`, a fixed `itemHeight` and `renderItem={({ item, index }) => ...}`. Set a height on the list to scroll it independently. Render headers, footers and empty states separately. Use a horizontal `ScrollView` for a short row of cards.
- 96eec81: Octane's `View` and `Text` now cost what their host elements cost. `bake build` puts the host element (`bake-container` and `bake-text` on native targets, `div` and `span` on the web) in the place of a `View` or a `Text` that only passes its props on (`class`, `style`, `nativeID`, `testID`, `accessibilityLabel`), before Octane compiles the file. The view joins the template of the component it is written in, and a `@for` row of built-in views mounts as one template run. A use with a `ref`, a `key` or a spread stays a component, as does every use in a file that has a scoped `<style>` block or uses the imported name as a value.
  
  The AOT check reads these views as the compiler does. A `Text` or a `View` inside a `@for` row is no longer reported as a component in the row (`aot-template-program`). The rules for host elements now apply to them: a `class` or a `style` built at runtime on a `View` or a `Text` is reported as it is on a `div` (`aot-static-style`), and so is an attribute set twice (`aot-control-flow`). A build that passed strict AOT with such a view now fails with the same rewrite the element gets.
- 96eec81: Runtime files now ship by directory. Update imports that used these removed entry points.
  
  - Use `@bake-native/react/signal` for `signal/reconciler` and `signal/list`.
  - Use `@bake-native/octane/signal` for `signal/adapter`.
  - Import `resolveOctaneConfig` from `@bake-native/octane/compiler`.
  - Import scenario helpers from `@bake-native/core/host` in place of each renderer's `testing/native-scenarios`.
  
  Removed the obsolete `directStyleBindings` helper from `@bake-native/core/host` after the migration to Signal Engine.
- 96eec81: Add composable `route('/thread/$id', { component, defaultParams?, defaultSearch?, bake? })`, `group('auth', [...])`, and `createRouter([...], { notFound? })` DSL with framework-agnostic `setScreenGroup()` / `screenGroup()` / `screenGroups()` / `subscribeScreenGroup()` (persisting the active group synchronously for frame-0 cold launch and immediately re-rendering across React and Octane), clean separation of path `route.params` (`defaultParams`) vs query `route.search` (`defaultSearch`) in Rust `bake-core` before Hermes starts (`viewsCreatedOnAdopt === 0`), per-route/per-group `bake: false` opt-out, and terminal `frames/__notFound.baked` 404 support.
- 96eec81: Extend `bake add` and the official module registry to support custom views (`kind: "view"`) with first-class TypeScript/TSX client wrappers (`role: "client"`), deterministic `customViewTypeId(name)` / `defineCustomView` helpers, `BakeNativeCustomView` intrinsic auto-height reporting on iOS/Android/Rust, and automatic `BakeNativeAppViews.registerCustomViews()` generation in `bake native link`.
- 96eec81: Remove the legacy public `native` Proxy export in favor of `NativeModuleRegistry`, and add `unsupported?: 'throw' | 'noop'` to `NativeModuleRegistry.getEnforcing<T>(name, options?)`.
  
  - `NativeModuleRegistry.getEnforcing<T>(name, { unsupported: 'noop' })` returns a safe no-op proxy on unsupported targets (validated at spec-parse time so only sync `void` methods and `onX` events can opt in) and omits the module from `manifest.requires` on targets without an implementation.
  - `registry/modules/haptics` (`2.0.4`) opts into `unsupported: 'noop'`, so importing and calling `Haptics.impact('light')` directly works safely across all targets including Windows without `BAKE_TARGET` guards.
  - `registry/modules/notifications` (`1.2.2`) migrates `push.ts` from `native.Notifications` to the direct `Notifications` spec import.
  - Removes `export const native` from `@bake-native/core`, `@bake-native/react`, and `@bake-native/octane` (keeping `globalThis.native` as the internal host JSI install point).
- 96eec81: Use `createRouter` and `RouterProvider` from the matching router package for both launch routes and in-app navigation. The renderer roots no longer export the previous screen registration helper.
  
  Read the nearest RouterProvider's router with `useRouter()` from a screen or any child component. Pass the app router type to check navigation paths, parameters and search keys across files.
  
  Use `useRouterState(selector)` to subscribe to a value in the navigation history, `useRouterState()` for the whole stack, and `useIsFocused()` to track the active visit.
- 96eec81: Align remaining legacy `direct` names with the Signal Engine naming:
  - Hoist Android host package from `com.bakenative.direct` to `com.bakenative` and rename `bake-host-android/src/direct_jni.rs` to `host_jni.rs`.
  - Rename iOS UIKit source folder `native/uikit/Direct` to `native/uikit/Sources` and `BakeDirectSupport.swift` to `BakeSupport.swift`.
  - Rename JS Signal Engine subpaths and helpers from `direct/` (`createMockBn`, `createOctaneDirectAdapter`, `mock-bn.js`) to `signal/` (`createMockHost`, `createOctaneSignalAdapter`, `mock-host.js`).
  - Rename `tools/direct-catalog-build.mjs` to `tools/catalog-build.mjs` and the `direct-engine` check stage to `signal-engine`.
- 96eec81: Separate the `bake` CLI, compiler, bundler, and native toolchain dependencies into `bake-native`, slim `@bake-native/core` down to a zero-dependency shared runtime with consolidated exports (removing internal subpaths such as `./rn-apis` and `./rn-style`), move Octane-specific AOT checks and native view codegen into `@bake-native/octane/compiler`, and open `BakeConfig.renderer` to any renderer string.
- 96eec81: Expose SwiftUI's `buttonBorderShape` modifier for bordered and glass buttons, including circular icon buttons.
- 96eec81: Add SwiftUI `ContentUnavailableView` for native empty states with a title, symbol and description.
- 96eec81: Add SwiftUI `Link` and `LabeledContent` for native forms and settings.
- 96eec81: Add native SwiftUI row swipe actions for React and Octane. Put the row in `SwipeActions` and its buttons in a `SwipeActionGroup`.
  
  Add the `contentShape('rectangle')`, `labelStyle('iconOnly')`, and `monospacedDigit()` modifiers used by native forms.
- 96eec81: Use `NativeModuleRegistry.get<T>(name)` to look up an optional host module or `getEnforcing<T>(name)` to require it. The CLI tracks these lookups in the bundle manifest. Handwritten interfaces type calls without generating native code.
- 96eec81: Unify React Native-compatible components, hooks, and platform APIs directly on the root exports of both `@bake-native/react` and `@bake-native/octane` (`View`, `SafeAreaView`, `Text`, `Image`, `ImageBackground`, `Pressable`, `TouchableOpacity`, `TouchableHighlight`, `ScrollView`, `List`, `TextInput`, `Switch`, `ActivityIndicator`, `Modal`, `Chart`, `CustomView`, `StyleSheet`, `Platform`, `Dimensions`, `PixelRatio`, `useWindowDimensions`, `Linking`, `Share`, `Alert`, `AppState`), remove the `@bake-native/react/rn` subpath, and enforce root export parity between `@bake-native/react` and `@bake-native/octane` in `tools/check-js-api.ts`.
- 96eec81: Add a controlled BottomSheet to Universal UI with keyboard-aware positioning for forms.
- 96eec81: Add SafeAreaView to React and Octane with CSS safe-area padding on selected edges.
- 96eec81: The `ref` of the built-in `View` gives a `ViewRef` in React and Octane. `ref.current.setTransform(transform().translate(x, y))` and `ref.current.setOpacity(0.5)` move and fade the native view from a frame loop without a render, a batch, a restyle, a layout or a commit. On the web they set the element's inline style. A later render that changes the view's `style.transform` or `style.opacity` shows the declared value again. A native view whose transform or opacity a transition, an animation, `translate` / `rotate` / `scale` or an overriding rule owns is not written, and the reason is logged once (`E_DIRECT_REFUSED`). `ref` on `Text`, `Image` or `Pressable` is an error that says to wrap it in a `View`.
  
  Breaking: the benchmark helper `createDirectTransforms` and its `testing/direct` subpath in `@bake-native/core`, `@bake-native/react` and `@bake-native/octane` are removed. Use a `View` ref.
- 96eec81: React and Octane View refs now accept `setTransform(x, y)` to replace the transform with a translation. The native signal runtime passes both coordinates directly to the host without allocating a transform object for each frame. Large groups of sibling views also mount faster.

### Patch Changes

- 96eec81: Keep the live child order when a new sibling appears before a baked view. The shared renderer and Octane direct adapter reuse matching views and remove unused baked children without clearing the parent.
- 96eec81: Add the built-in Image component with bundled imports, remote sources, and resize modes. Both adapters use the shared image host on native platforms and preserve the image view when its source changes.
- 96eec81: Signal bindings on the inline `transform` or `opacity` of Octane `View`, `Text` and `Image` now take the direct update path. Before, `bake build` and `bake aot --direct` only counted intrinsic elements, so an app whose bindings were all on built-in views sent every change through the batch. `direct.exclude` now covers their styles too.
- 96eec81: Convert all internal `.mjs` sources to `.ts`, make all workspace manifests and `tsdown` build outputs pure ESM `.js` (keeping the IIFE transform at the Hermes boundary), upgrade TypeScript to 7 with `tsrs`, and add `oxlint`, `oxfmt`, and Nx workspace orchestration.
- 96eec81: Fix iOS UIKit `BakeText` single-line subpixel horizontal positioning, cmap `U+2026` ellipsis glyph rendering for line-clamped text, and float-snapped inline span baseline calculation at high DPI.
- 96eec81: Keep postponed iOS screens off the source page until their transition starts and respect the navigation bar when zooming. Move keyboard-aware forms with the keyboard, preserve focus between toolbar actions, and restore the original scroll position during dismissal.
- 96eec81: Keep the selected radio option's value separate from its checked state. On iOS, preserve horizontal drags over scrollable content and respect touch-action when navigating back. Keep the last line of wrapped text visible, let taps reach overlapping content in paint order, and allow a drag to reveal dialog actions hidden by the keyboard.
- 96eec81: Create built-in View containers with the first baked frame on native targets. React and Octane share the host kind and use a platform opacity update when the view's other paint and layout properties stay the same. Eligible opacity changes reuse the computed style and layout.
  
  React and Octane Text share a built-in native text kind with the core's baked and live text runs. UIKit updates changed text runs without reconfiguring the surrounding view.
- 96eec81: Wire bounded-height `List` to native `UICollectionView` (`BakeCollectionList`) and `RecyclerView` (`BakeRecyclerList`), add direct zero-commit `set_custom_floats` / fixed-box `set_text` fast paths, cache frozen style objects in `style-keys.js`, and quantize page-scroll JS event dispatches.
- 96eec81: Upgrade Octane to 0.32.2 and optimize the Octane native runtime path: disjoint sibling updates commit in one batch without re-rendering parents, built-in View/Text/Image components avoid wrapper owners and runtime target branches, List adds optional signal-driven `renderSlot`, host handles share prototypes with lazy listener maps, and `bake-core` deduplicates already-baked scoped stylesheets.
- 96eec81: Upgrade to unpatched Octane 0.34.0 (removing `patches/octane@0.32.2.patch`) now that `driver.mutations` and `capabilities.mutableBatches` are upstream, and align `@bake-native/octane` and Signal Engine host mutations with Octane 0.34.0's contract.
- 96eec81: Octane views with a signal bound to a numeric inline translation can move in one native call per view. Mixed layout updates and CSS motion keep their ordinary commit behavior.
- 96eec81: Declare the Octane root as a named component that mounts `RouterProvider` for native builds.
- 96eec81: Update the recycled slots that change rows when scrolling a List. Existing slots still render current items when the parent updates.
- 96eec81: Move ScreenStack to the renderer. Import it from `@bake-native/react/screens` or `@bake-native/octane/screens` and keep `@bake-native/screens` installed for the shared host and transition controls. The previous renderer subpaths of `@bake-native/screens` have been removed.
- 96eec81: Improve cross-platform React Native primitive parity and compiler diagnostics: add `pointerEvents` style support, imperative `ScrollView` handle (`scrollTo`/`scrollToEnd`), async multi-button `Alert.alert`, CSS `translateY` transforms in `KeyboardAvoidingView`/`KeyboardStickyView`, full-viewport `Modal` sizing and hoisted modal frame offset preservation on UIKit, clamped `setContentOffset` on UIKit, `Text` `numberOfLines` clamping on native targets, forwarded `Pressable` function-style/children handling in host-call rewrites, static `SpreadElement`/`undefined`/parameter style tracking in the React compiler, and linear-time string scanning in `fail-closed` analysis.
- 96eec81: Fold `@bake-native/core/swift-ui`, `@bake-native/core/devtools`, and `@bake-native/core/testing/native-scenarios` into `@bake-native/core/host` (with lazy global hook installation in `devtools.js`), narrowing `@bake-native/core`'s package exports to 7 entries while preserving `@bake-native/react` and `@bake-native/octane` public subpaths.
- 96eec81: Subscribe to screen group changes during the initial commit so the first navigation tap works when it wakes a resumable Octane screen.
- 96eec81: Add a SwiftUI BottomSheet onDismiss callback for work that must wait until the sheet has closed.
- 96eec81: Support full-screen SwiftUI sheets on iOS with the same controlled dismissal events. Add the native Close button role, secondary foreground style and list row backgrounds used by native settings and subscription forms.
- 96eec81: Add `autoFocus` and `readOnly` to `TextInputProps` type declarations to match the existing runtime implementation and prop contract.
- 96eec81: Support `onKeyDown` on `TextInput` and `Modal` across web and native targets so multiline composers can handle desktop keyboard shortcuts (such as Enter to send vs Shift+Enter for a newline) and modal dialogs can handle Escape key dismissal.
- 96eec81: Support `onKeyDown` on `View` and `Pressable`, and `aria-current` on shared primitives across `@bake-native/react` and `@bake-native/octane`.
- 96eec81: Fill virtual page lists from the native viewport after mounting, so the first screen has enough rows before you scroll. Keep the list's document position stable when layout updates during a scroll.
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
- Updated dependencies [96eec81]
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
  - @bake-native/screens@0.1.0
  - bake-native@0.1.0
