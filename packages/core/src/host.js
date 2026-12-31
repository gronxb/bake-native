export { documentRoot, mountRootLifetime } from './app-state.js';
export { overlayOptions, syncOverlay } from './web-overlay.js';
// Framework-agnostic host & adapter contract shared by BakeNative renderers (`@bake-native/react`,
// `@bake-native/octane`, and future renderers), `@bake-native/router-core`, and `bake-native`.
export { BATCH_DIGEST, createBatchWriter } from './batch-wire.js';
export { browserFrame } from './browser-layout.js';
export { createWebListViewportObserver, observeWebScreenStackHeight } from './web-container.js';
export { isRtl, resolveLocale, resolveWithSaved } from './locale.js';
export { NO_DIRECT, getStyleOverlay, setStyleOverlay } from './direct-style.js';
export {
  addDeclarations,
  addLonghands,
  addWhole,
  encoderOrder,
  inSourceOrder,
  mergeStyle,
  withPlaceholderColor,
  overlapsStyle,
  webSourceOrder,
} from './style-order.js';
export { ABSOLUTE_FILL_OBJECT, createStyleEngine, passesThrough, validateStyleProperty } from './style.js';
export {
  classifyViewChild,
  DISALLOWED_VIEW_DISPLAYS,
  formatViewUaCss,
  resolveViewStyle,
  RN_VIEW_COMPAT_DEFAULTS,
  VIEW_COMPUTED_DEFAULTS,
  VIEW_UA_DECLARATIONS,
} from './view-defaults.js';
export { keyboardPhaseListener, revealFieldDelta, settledKeyboardHeight } from './platform.js';
export { activateOnKey, submitOnKey } from './submit-key.js';
export { INNER_BUTTON, defineInnerButton } from './inner-button.js';
export { pressEvent, startLongPress } from './press.js';
export { beginsPress, holdWebPress } from './web-press.js';
export { boxRole, hasNoRole, mapRole } from './role.js';
export { hiddenAttribute, hiddenValueError } from './hidden.js';
export { scrollLeftAt } from './scroll-start.js';
export { spinWebElement, webSpinnerStyle } from './activity-indicator.js';
export { isSafeAreaEdge, safeAreaEdgesGuide, safeAreaStyle } from './safe-area.js';
export { BUILTIN_VIEWS, customViewBindings } from './views.js';
export { IMAGE_BACKGROUND_STYLE, imageFit, imageSource } from './image-props.js';
export { lineClampStyle } from './line-clamp.js';
export { transformFunctions, unitOpacity, viewRef, viewRefCallback, writtenStyle } from './view-ref.js';
export { createLayoutEvent, listPageTop } from './layout-event.js';
export { virtualFirst, virtualLast, virtualPool, virtualSlotRow } from './virtual-window.js';
export {
  LIST_COLUMNS_MASK,
  LIST_COLUMNS_SHIFT,
  LIST_FLAG_ALIGN_END,
  LIST_FLAG_DYNAMIC_HEIGHT,
  LIST_FLAG_INVERTED,
  LIST_FLAG_MASONRY,
  LIST_FLAG_STICKY_BOTTOM,
  LIST_MAX_COLUMNS,
  OCTANE_EXTRA_LIST_PROPS,
  SHARED_LIST_PROPS,
  STICKY_BOTTOM_THRESHOLD,
  decodeListColumns,
  encodeFullWidthRows,
  encodeListFlags,
  isMasonryLayout,
  isMasonryListFlags,
  requiredListProps,
  resolveListColumns,
  resolveListGaps,
  usesTimelineScrollport,
  validateListProp,
  validateListProps,
} from './list-contract.js';
export { refreshProps } from './signal/refresh-event.js';
export { attachWebRefresh } from './web-refresh.js';
export { createListSlotPool, defaultListKey, listRowKey } from './list-slot-pool.js';
export { createLater } from './signal/commit-reports.js';
export { createMeasureRounds } from './list-measure-rounds.js';
export { createHeightIndex, createTimelineLayout } from './virtual-list-engine.js';
export { createMasonryLayout } from './masonry-layout.js';
export {
  checkElement,
  issue,
  svgDataSource,
  svgHasText,
  svgImageTextMessage,
  svgTextIssue,
  unsentEventIssue,
  unusedPropIssue,
  valueChecked,
} from './markup-support.js';
export { checkRuntimeCssVar, validateInlineCssVarValue } from './css-var-validation.js';
export { isUnitless } from './signal/extra-css.js';
export {
  BAKED_PARAM_END,
  BAKED_PARAM_SEP,
  BAKED_PARAM_START,
  NOT_FOUND_SCREEN,
  __configureScreenRouter,
  __resetScreenForTests,
  __resolveRegisteredScreen,
  buildRouteParams,
  buildRouteSearch,
  isBakePreview,
  normalizeScreensConfig,
  parseRoutePath,
  parseWebQuery,
  queryGroupOnWeb,
  queryScreenOnWeb,
  resolveActiveScreen,
  resolveScreen,
  routeFrameFile,
  savedGroupOnWeb,
  screenGroupChanges,
} from './screen.js';
export {
  createHydrationAdoptionSession as createAdoptionSession,
  createHydrationDiagnostics,
} from './signal/hydration-diagnostics.js';
export {
  BAKED_FLAG_LIGHT_ONLY,
  BAKED_MAGIC,
  BAKED_VERSION,
  HEADER_SIZE,
  NODE_ROW_SIZE,
  NO_PARENT,
  STYLE_ROW_SIZE,
  computeHbcIdentity,
  encodeBaked,
} from './signal/baked-format.js';
export {
  ATTR_ROW_SIZE,
  BAKED_ERROR,
  BakedDecodeError,
  decodeBaked,
  extractBakedParams,
} from './signal/baked-decode.js';
export { reasonText, resolveRouteComponent } from './route-component.js';
export { beforeFirstMount } from './first-mount.js';
export { NativeListenerList } from './native-listeners.js';
export { createMockHost } from './signal/mock-host.js';
export { composeBakeTransformMatrix, createSignalSession } from './signal/signal-driver.js';
export * from './signal/style-keys.js';
export * from './swift-ui/index.js';
export { currentLocale, exposeState, installDevtools, onLocaleChange } from './devtools.js';
export { runScenarios } from './native-scenarios.js';
export {
  createTestHarness,
  emitHostEvent,
  fireEvent,
  flushMicrotasks,
  mockNativeModule,
  restoreNativeMocks,
  waitFor,
  within,
} from './test-harness/index.js';
export { webViewProps, webViewSpec } from './web-view.js';
export { PRESSABLE_ALLOWED_DISPLAYS, checkWebPressableDisplay, pressableDisplayWarning } from './pressable-display.js';
