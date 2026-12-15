// Recordings of the docs’ own examples, one entry per clip. `node tools/doc-demo.ts` encodes a raw
// recording into these paths and prints the entry to paste here. The docs audit
// (tools/doc-evidence.ts) reads the literals back and checks that both files exist.

export const demoClips = {
  builtInApisIos: {
    src: '/videos/reference/built-in-apis-ios.mp4',
    poster: '/images/reference/built-in-apis-ios.jpg',
    label: "Pressing About on iOS opens a native alert that reads ios · en",
    portrait: true,
  },
  apiDisplayIos: {
    src: '/videos/reference/api-display-ios.mp4',
    poster: '/images/reference/api-display-ios.jpg',
    label: "Pressing Show display on iOS opens an alert with the platform, the window size and the pixel ratio",
    portrait: true,
  },
  apiDialogsIos: {
    src: '/videos/reference/api-dialogs-ios.mp4',
    poster: '/images/reference/api-dialogs-ios.jpg',
    label: "A prompt, a confirmation and an alert opening one after another on iOS",
    portrait: true,
  },
  apiKeyboardIos: {
    src: '/videos/reference/api-keyboard-ios.mp4',
    poster: '/images/reference/api-keyboard-ios.jpg',
    label: "Focus moving from Name to City, then the keyboard closing, on iOS",
    portrait: true,
  },
  apiLanguageIos: {
    src: '/videos/reference/api-language-ios.mp4',
    poster: '/images/reference/api-language-ios.jpg',
    label: "Pressing Measure on iOS shows the width of the greeting under the language label",
    portrait: true,
  },
  apiComponentsIos: {
    src: '/videos/reference/api-components-ios.mp4',
    poster: '/images/reference/api-components-ios.jpg',
    label: "Typing a name and pressing Save name updates the greeting on iOS",
    portrait: true,
  },
  universalUiIos: {
    src: '/videos/reference/universal-ui-ios.mp4',
    poster: '/images/reference/universal-ui-ios.jpg',
    label: "Turning the Contactless switch off and on changes the delivery text on iOS",
    portrait: true,
  },
  uiControlsIos: {
    src: '/videos/reference/ui-controls-ios.mp4',
    poster: '/images/reference/ui-controls-ios.jpg',
    label: "Dragging the tip slider, rounding up, resetting the rate and switching the tip off on iOS",
    portrait: true,
  },
  uiPickerIos: {
    src: '/videos/reference/ui-picker-ios.mp4',
    poster: '/images/reference/ui-picker-ios.jpg',
    label: "Choosing Large from the Size picker menu on iOS",
    portrait: true,
  },
  uiInputIos: {
    src: '/videos/reference/ui-input-ios.mp4',
    poster: '/images/reference/ui-input-ios.jpg',
    label: "Typing Ada into the text field and submitting it on iOS",
    portrait: true,
  },
  uiSheetIos: {
    src: '/videos/reference/ui-sheet-ios.mp4',
    poster: '/images/reference/ui-sheet-ios.jpg',
    label: "Renaming Ada to Sam in a bottom sheet, closing it and reopening it on iOS",
    portrait: true,
  },
  uiPickerWheelIos: {
    src: '/videos/reference/ui-picker-wheel-ios.mp4',
    poster: '/images/reference/ui-picker-wheel-ios.jpg',
    label: "Turning the Size wheel from Small to Large on iOS",
    portrait: true,
  },
  uiNavigationIos: {
    src: '/videos/reference/ui-navigation-ios.mp4',
    poster: '/images/reference/ui-navigation-ios.jpg',
    label: "Switching to the Saved tab, then pressing Reset in the header, on iOS",
    portrait: true,
  },
  swiftUiSheetIos: {
    src: '/videos/guides/swift-ui-sheet-ios.mp4',
    poster: '/images/guides/swift-ui-sheet-ios.jpg',
    label: "Opening a SwiftUI sheet, dragging it from medium to large and swiping it away on iOS",
    portrait: true,
  },
  swiftUiContextMenuBasicIos: {
    src: '/videos/guides/swift-ui-context-menu-basic-ios.mp4',
    poster: '/images/guides/swift-ui-context-menu-basic-ios.jpg',
    label: "Holding the text to lift its preview and open the More submenu on iOS",
    portrait: true,
  },
  swiftUiContextMenuHtmlIos: {
    src: '/videos/guides/swift-ui-context-menu-html-ios.mp4',
    poster: '/images/guides/swift-ui-context-menu-html-ios.jpg',
    label: "Holding an HTML card on iOS lifts an HTML preview with a native menu; choosing Bookmark updates the text",
    portrait: true,
  },
  swiftUiContextMenuWebViewIos: {
    src: '/videos/guides/swift-ui-context-menu-web-view-ios.mp4',
    poster: '/images/guides/swift-ui-context-menu-web-view-ios.jpg',
    label: "Holding a repository card on iOS lifts a WebView preview of the GitHub page; choosing Star updates the text",
    portrait: true,
  },
} as const;
