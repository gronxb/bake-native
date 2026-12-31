export interface RootLifetime {
  readonly live: boolean;
  readonly alert: import('./platform.js').AlertStatic;
  readonly appState: import('./platform.js').AppStateStatic;
  dispatch(event: 'visible' | 'hidden' | import('./platform.js').AppStateStatus): void;
  dispose(): void;
}
export declare function documentRoot(): RootLifetime;
export declare function mountRootLifetime(): RootLifetime;
export declare function overlayOptions(props: object): {
  level: number;
  passThrough: boolean;
  trapFocus: boolean;
  color: string;
};
export declare function syncOverlay(element: object | null, options: object | null): void;
type NativeCallback<E> = ((event: E) => void) | { handleEvent(event: E): void };
export declare class NativeListenerList<E = unknown> {
  constructor(onEmpty?: () => void);
  readonly size: number;
  add(fn: NativeCallback<E>, options?: boolean | { once?: boolean; signal?: AbortSignal }, capture?: boolean): boolean;
  remove(fn: NativeCallback<E>, capture?: boolean): void;
  clear(): void;
  [Symbol.iterator](): IterableIterator<((event: E) => void) & { capture: boolean }>;
}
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
export declare function browserFrame(
  box: object,
  parent: object,
): {
  x: number;
  y: number;
  width: number;
  height: number;
};
export declare const VIEW_UA_DECLARATIONS: Readonly<{
  display: 'flex';
  flexDirection: 'column';
  boxSizing: 'border-box';
}>;
export declare const VIEW_COMPUTED_DEFAULTS: typeof VIEW_UA_DECLARATIONS &
  Readonly<{
    flexShrink: 1;
    flexBasis: 'auto';
    flexGrow: 0;
    minWidth: 'auto';
    minHeight: 'auto';
    alignItems: 'normal';
    alignContent: 'normal';
    justifyContent: 'normal';
    position: 'static';
    overflow: 'visible';
    zIndex: 'auto';
  }>;
export declare const RN_VIEW_COMPAT_DEFAULTS: Readonly<{
  flexShrink: 0;
  minWidth: 0;
  minHeight: 0;
  position: 'relative';
  alignContent: 'flex-start';
}>;
export declare const DISALLOWED_VIEW_DISPLAYS: ReadonlySet<string>;
export declare function resolveViewStyle(authorStyle?: undefined): typeof VIEW_COMPUTED_DEFAULTS;
export declare function resolveViewStyle<T extends object | undefined>(
  authorStyle: T,
): T extends object ? Omit<typeof VIEW_COMPUTED_DEFAULTS, keyof T> & T : typeof VIEW_COMPUTED_DEFAULTS;
export declare function formatViewUaCss(selector?: string): string;
export type ViewChild =
  | { kind: 'anonymous-flex-item'; text: string }
  | { kind: 'ignored' }
  | { kind: 'element'; value: unknown };
export declare function classifyViewChild(child: readonly unknown[]): ViewChild[];
export declare function classifyViewChild(
  child: string | number | boolean | null | undefined,
): Exclude<ViewChild, { kind: 'element' }>;
export declare function classifyViewChild(child: unknown): ViewChild | ViewChild[];
export { keyboardPhaseListener, revealFieldDelta, settledKeyboardHeight } from './platform.js';
export { resolveScreen, routeFrameFile, type BakeResolveScreenOptions, type BakeScreenResolution } from './screen.js';
export { currentLocale, exposeState, installDevtools, onLocaleChange, type InspectJson } from './devtools.js';
export { runScenarios, type ScenarioCase } from './native-scenarios.js';
export type {
  FireEventFn,
  NativeModuleMock,
  RoleQueryOptions,
  TestHarness,
  TestNode,
  TestQueries,
  TestRenderOptions,
  TestRenderResult,
  TextMatch,
  TextMatchOptions,
  WaitForOptions,
} from './test-harness/types.js';
export declare function createTestHarness<
  TTarget = unknown,
  TOptions extends import('./test-harness/types.js').TestRenderOptions =
    import('./test-harness/types.js').TestRenderOptions,
>(
  adapter: { createRoot: (...args: any[]) => any },
  options?: {
    wrapAction?: <T>(fn: () => T) => T;
    resolveRenderTarget?: (target: TTarget, options?: TOptions) => { Component: any; props: Record<string, unknown> };
  },
): import('./test-harness/types.js').TestHarness<TTarget, TOptions>;
export declare function mockNativeModule<T extends Record<string, any>>(
  name: string,
  implementation: T | null,
): import('./test-harness/types.js').NativeModuleMock<T>;
export declare function restoreNativeMocks(): void;
export declare function emitHostEvent(name: string, payload?: unknown): void;
export declare function waitFor<T>(
  callback: () => T | Promise<T>,
  options?: import('./test-harness/types.js').WaitForOptions,
): Promise<T>;
export declare function flushMicrotasks(turns?: number): Promise<void>;
export declare function within(
  node: import('./test-harness/types.js').TestNode,
): import('./test-harness/types.js').TestQueries;
export declare const fireEvent: import('./test-harness/types.js').FireEventFn;

/** ActivityIndicator's web ring for a `side`-pixel indicator: a three-quarter border in `currentColor`. */
export declare function webSpinnerStyle(side: number, hidden?: boolean): Record<string, string | number>;
/** Turns `el` once every 0.8 s; the result stops it. */
export declare function spinWebElement(el: unknown): () => void;
/** What `onPress` and `onLongPress` get. */
export interface PressEvent {
  readonly type: 'press';
  readonly nativeEvent: {
    readonly locationX?: number;
    readonly locationY?: number;
    readonly pageX?: number;
    readonly pageY?: number;
    readonly timestamp?: number;
  };
  /** Keeps the press, or the long press, from the elements around this one. */
  stopPropagation(): void;
}
/** The tag of a `Pressable` inside another one on the web, where HTML allows no `<button>`. */
export declare const INNER_BUTTON: 'bakenative-button';
/** Defines that element, once per page. */
export declare function defineInnerButton(): void;
/** Whether this `pointerdown` begins a press of the button that hears it, on the web. */
export declare function beginsPress(event: unknown): boolean;
/**
 * Follows the press that began with the `pointerdown` `start` on the web, and calls `end` once when it is over,
 * wherever that is. The result drops the press without an end: call it when the button goes.
 */
export declare function holdWebPress(start: unknown, end: (event: unknown) => void): () => void;
/** The ARIA name of a role the app wrote. */
export declare function mapRole(role: unknown): string | undefined;
/** The role of a View, a Text or a Pressable: the written one, or `none` with `accessible={false}`. */
export declare function boxRole(props: object): string | undefined;
/** Whether a Pressable with this role is no button: `none` or `presentation`. */
export declare function hasNoRole(role: string | undefined): boolean;
/** The `hidden` attribute for a prop: `true`, `""` and `"hidden"` hide. Anything else leaves it out. */
export declare function hiddenAttribute(value: unknown): true | undefined;
/** Why this value of `hidden` is refused, or undefined. */
export declare function hiddenValueError(value: unknown): string | undefined;
/** The press event for a click, or for the event that began the press. */
export declare function pressEvent(event: unknown): PressEvent;
/**
 * Runs `onLongPress` when the press that began with `start` (`pressin`, `pointerdown` on the web) has
 * lasted `delay` ms, 500 by default. No click follows then, if the element also listens for clicks.
 * The result cancels it.
 */
export declare function startLongPress(
  start: unknown,
  onLongPress: (event: PressEvent) => void,
  delay?: number,
): () => void;
/**
 * For a keydown that submits a single-line field (Enter, not ending an IME composition, not
 * prevented): prevents the key's default, so no keypress clicks whatever the submit focuses, and
 * calls `submit` with the field's text. True when it submitted.
 */
export declare function submitOnKey(
  e:
    | {
        key?: string;
        keyCode?: number;
        nativeEvent?: { isComposing?: boolean; keyCode?: number } | null;
        isComposing?: boolean;
        defaultPrevented?: boolean;
        preventDefault(): void;
        currentTarget?: unknown;
        target?: unknown;
      }
    | null
    | undefined,
  submit: (text: string) => void,
): boolean;
/** For a keydown of Enter or Space, which activate a button or a tab: prevents the key's default and calls `run`. */
export declare function activateOnKey(e: { key?: string; preventDefault(): void }, run: () => void): void;
export declare function isSafeAreaEdge(edge: unknown): boolean;
export declare const safeAreaEdgesGuide: string;
export declare function safeAreaStyle(style: unknown, edges?: readonly string[]): unknown;
/** Views BakeNative brings itself. A host may lack one. */
export declare const BUILTIN_VIEWS: readonly string[];
export declare function customViewBindings(spec: {
  readonly name?: string;
  readonly typeId?: number;
  readonly props?: readonly string[];
  readonly events?: readonly string[];
  readonly serializePayload?: (props: any) => unknown;
  readonly onEvent?: (event: any, props: any) => void;
}): (props: any) => { customPayload: unknown; onCustomEvent?: (event: any) => void };
export declare const IMAGE_BACKGROUND_STYLE: Readonly<{
  position: 'absolute';
  left: 0;
  right: 0;
  top: 0;
  bottom: 0;
  width: '100%';
  height: '100%';
  zIndex: -1;
}>;
export declare function imageFit(mode?: string | null): string;
export declare function imageSource(source: unknown): string | undefined;
/** The style of a Text with `numberOfLines`. `hostClamps`: the element also gets `numberOfLines` itself. */
export declare function lineClampStyle(
  style: unknown,
  numberOfLines: unknown,
  hostClamps?: boolean,
  hidden?: boolean,
): any;
export declare function checkElement(tag: string, props: unknown, handlers: unknown, target?: string): any[];
export declare function unsentEventIssue(
  handler: string,
  target: string,
): { id: string; subject: string; message: string } | undefined;
export declare function unusedPropIssue(
  component: string,
  prop: string,
): { id: string; subject: string; message: string } | undefined;
export declare function svgTextIssue(
  tag: string,
  isText?: boolean,
): { id: string; subject: string; message: string } | undefined;
export declare function svgHasText(xml: string): boolean;
export declare function svgDataSource(uri: string): string | undefined;
export declare function svgImageTextMessage(name: string): string;
export declare function valueChecked(tag: string, name: string): boolean;
export declare function validateInlineCssVarValue(
  name: string,
  value: unknown,
  options?: { allowUrl?: boolean; maxLength?: number },
): string | null;
export declare function checkRuntimeCssVar(name: string, value: unknown): boolean;
/** Whether a number of the CSS property gets no `px`. */
export declare function isUnitless(cssProp: string): boolean;
export declare function issue(
  id: string,
  subject: string,
  what: string,
  entry?: any,
  why?: string,
  instead?: string,
): any;
export declare function isRtl(tag: string): boolean;
export declare const BATCH_DIGEST: string;
export declare function createBatchWriter(replacers?: Record<string, unknown>): any;
export declare const NO_DIRECT: symbol;
export declare function setStyleOverlay(style: unknown, overlay: unknown): void;
export declare function getStyleOverlay(style: unknown): unknown;
export declare function transformFunctions(t: unknown): unknown[];
export declare function unitOpacity(o: unknown): number;
export declare function viewRef(el: unknown): any;
export declare function viewRefCallback(ref: unknown): any;
export declare function writtenStyle(style: unknown): unknown;
export interface NativeLayoutEvent {
  x: number;
  y: number;
  width: number;
  height: number;
  nativeEvent: { layout: { x: number; y: number; width: number; height: number } };
}
export declare function createLayoutEvent(
  x: number,
  y: number,
  width: number,
  height: number,
  rootTop: number,
): NativeLayoutEvent;
export declare function listPageTop(event: { y: number }, scrollY: number): number;
export declare function virtualFirst(
  scrollY: number,
  top: number,
  height: number,
  itemHeight: number,
  overscan: number,
  count: number,
  pool: number,
): number;
export declare const LIST_FLAG_DYNAMIC_HEIGHT: number;
export declare const LIST_FLAG_STICKY_BOTTOM: number;
export declare const LIST_FLAG_ALIGN_END: number;
export declare const LIST_FLAG_INVERTED: number;
export declare const LIST_FLAG_MASONRY: number;
export declare const LIST_COLUMNS_SHIFT: number;
export declare const LIST_COLUMNS_MASK: number;
export declare const LIST_MAX_COLUMNS: number;
export declare const STICKY_BOTTOM_THRESHOLD: number;
export declare const SHARED_LIST_PROPS: readonly string[];
export declare const OCTANE_EXTRA_LIST_PROPS: readonly string[];
export declare const requiredListProps: readonly string[];
export declare function isMasonryLayout(props: { layout?: 'list' | 'masonry' }): boolean;
export declare function resolveListColumns(props: { layout?: 'list' | 'masonry'; numColumns?: number }): number;
export declare function resolveListGaps(
  style: unknown,
  computedStyle?: { columnGap?: string; rowGap?: string } | null,
): { columnGap: number; rowGap: number };
export declare function decodeListColumns(flags: number): number;
export declare function encodeFullWidthRows<T>(
  data: readonly T[],
  isFullWidth?: (item: T, index: number) => boolean,
): string | undefined;
export declare function isMasonryListFlags(flags: number): boolean;
export declare function encodeListFlags(props: {
  onVisibleItemsChange?: (event: { indices: number[] }) => void;
  estimatedItemHeight?: number;
  stickyToBottom?: boolean;
  alignToEnd?: boolean;
  inverted?: boolean;
  layout?: 'list' | 'masonry';
  numColumns?: number;
}): number;
export declare function attachScrollMotion(
  element: HTMLElement,
  read: () => ScrollMotionProps,
  cancelRef?: { current: (() => void) | null },
): () => void;
export declare function scrollMotionProps(props: ScrollMotionProps): Record<string, unknown>;
export interface ScrollMotionEvent {
  readonly nativeEvent: { readonly contentOffset: { readonly x: number; readonly y: number } };
}
interface ScrollMotionProps {
  horizontal?: boolean;
  pagingEnabled?: boolean;
  snapToInterval?: number;
  onScroll?: (event: unknown) => void;
  onScrollBeginDrag?: (event: ScrollMotionEvent) => void;
  onScrollEndDrag?: (event: ScrollMotionEvent) => void;
  onMomentumScrollEnd?: (event: ScrollMotionEvent) => void;
}
/** Pull to refresh in a browser. `commit(run)` calls `run` and commits every update that it made before it returns. */
export declare function attachWebRefresh(
  box: HTMLElement,
  commit: (run: () => void) => void,
): { update(props: { refreshing?: boolean; onRefresh?: () => void }): void; disconnect(): void };
/** The props of a native vertical scroller for `refreshing` and `onRefresh`. */
export declare function refreshProps(props: { refreshing?: boolean; onRefresh?: () => void; horizontal?: boolean }): {
  'data-bake-refreshing'?: boolean;
  onRefresh?: () => void;
};
export declare function usesTimelineScrollport(props: Record<string, unknown>, options?: { hasRef?: boolean }): boolean;
export declare function validateListProp(key: string, value: unknown, options?: { allowOctaneExtras?: boolean }): void;
export declare function validateListProps(
  props: Record<string, unknown>,
  options?: { allowOctaneExtras?: boolean; hasRef?: boolean },
): void;
export interface ListSlot {
  readonly id: number;
  readonly index: number;
  subscribe(listener: (index: number) => void, shown?: number, view?: ListWindow): () => void;
}
export interface ListWindow<T = unknown> {
  /** What each slot of a native list gets. More slots alone leave it as it is. */
  readonly forSlots: ListWindow<T>;
  readonly slots: readonly ListSlot[];
  readonly data: readonly T[];
  readonly count: number;
  readonly capacity: number;
  readonly first: number;
  /** The value of `data-bake-list-rows` on a native list. */
  readonly rows: string | undefined;
  /** The value of `data-bake-list-changed` on a native list. */
  readonly items: string | undefined;
  row(slot: ListSlot): number;
  key(index: number): string;
  rowChange(slot: ListSlot): number | undefined;
  renderKey(index: number): string | null;
}
export declare function defaultListKey(item: unknown, index: number): string;
export declare function listRowKey<T>(
  keyExtractor: (item: T, index: number) => string,
  item: T,
  index: number,
  recycleItems?: boolean,
): string;
type PrepareListWindow = <T>(
  data: readonly T[],
  capacity?: number,
  keyExtractor?: (item: T, index: number) => string,
  recycleItems?: boolean,
) => ListWindow<T>;
export declare function createListSlotPool(
  capacity: number,
  hostBinds?: boolean,
): {
  readonly capacity: number;
  prepare: PrepareListWindow;
  /** True when the native host needs more slots than `view` has: render again. */
  commit(view: ListWindow): boolean;
  update: PrepareListWindow;
  scroll(y: number, top: number, height: number, itemHeight: number, overscan: number): boolean;
  waitWhile(inUse?: () => boolean): void;
  /** True when the native host needs more slots than the list has: render again. */
  bind(slot: number, index: number, endPress?: () => void): boolean;
  /**
   * For the `bind` event of a native list. A page with its own slots has to know: a `slot` at or past its slot count
   * asks for `slot + 1` slots, the new one for row `position`. Slot 65535 is news about empty rows, not a slot.
   */
  onBind(event: { slot: number; position: number; endPress?: () => void }): boolean;
  /** `data-bake-scroll-index` for a row of the data that the list shows now, or for its end. */
  scrollCommand(index: number | 'end', animated?: boolean): string;
  dispose(): void;
};
/** The `scrollLeft` that lies `distance` from the start of the content: below 0 in a right-to-left box. */
export declare function scrollLeftAt(node: unknown, distance: number): number;
export declare function createHeightIndex(count: number, defaultHeight: number): any;
export declare function createTimelineLayout(options?: Record<string, unknown>): any;
export declare function createMasonryLayout(options?: Record<string, unknown>): any;
/** Work that waits for the end of the running commit: call `enter` and `leave` around each commit. */
export declare function createLater(): {
  enter(): void;
  leave(): void;
  readonly busy: boolean;
  readonly waits: boolean;
  run(): void;
  push(work: () => void): void;
  idle(work: () => void): void;
  dispose(): void;
};
export declare function createMeasureRounds(list: {
  apply(row: number, key: string, height: number): boolean;
  hasRow(row: number, key: string): boolean;
}): {
  measure(row: number, key: string, node: Pick<Element, 'getBoundingClientRect' | 'getClientRects'>): void;
  rendered(): void;
  stop(): void;
};
export declare function virtualLast(
  scrollY: number,
  top: number,
  height: number,
  itemHeight: number,
  overscan: number,
  count: number,
): number;
export declare function virtualPool(height: number, itemHeight: number, overscan: number, previous: number): number;
export declare function virtualSlotRow(first: number, slot: number, pool: number): number;
export declare const NOT_FOUND_SCREEN: string;
export declare const BAKED_PARAM_START: string;
export declare const BAKED_PARAM_SEP: string;
export declare const BAKED_PARAM_END: string;
export declare function isBakePreview(): boolean;
export declare function parseRoutePath(rawPath: string, contextLabel?: string): any;
export declare function resolveRouteComponent(entry: unknown): any;
export declare function __configureScreenRouter(options: unknown): void;
export declare function normalizeScreensConfig(entriesArg: unknown, optionsArg?: unknown): any;
export declare function parseWebQuery(): any;
export declare function queryScreenOnWeb(): string | null;
export declare function queryGroupOnWeb(): string | null;
export declare function savedGroupOnWeb(): string | null;
export declare function resolveActiveScreen(normalized: unknown): any;
export declare function buildRouteParams(defaultParams: unknown, allowParams: unknown, pathParams?: unknown): any;
export declare function buildRouteSearch(defaultSearch: unknown, allowParams: unknown): any;
export declare function __resolveRegisteredScreen(): any;
export declare function __resetScreenForTests(): void;
export declare function createAdoptionSession(
  bn: unknown,
  rootHandle: unknown,
  children: unknown,
  options?: Record<string, unknown>,
): any;
export declare function createHydrationDiagnostics(options?: Record<string, unknown>): any;
export declare function createMockHost(options?: Record<string, unknown>): any;
export declare function createSignalSession(bn: unknown, opts?: Record<string, unknown>): any;
export declare function composeBakeTransformMatrix(t: unknown): any;
export declare const BAKED_MAGIC: number;
export declare const BAKED_VERSION: number;
/** Header flag: the first render read the color scheme. The core refuses the file in dark mode. */
export declare const BAKED_FLAG_LIGHT_ONLY: number;
export declare const HEADER_SIZE: number;
export declare const NODE_ROW_SIZE: number;
export declare const STYLE_ROW_SIZE: number;
export declare const ATTR_ROW_SIZE: number;
export declare const NO_PARENT: number;
export declare function computeHbcIdentity(hbcBytes: Uint8Array): bigint;
export declare function encodeBaked(rootNode: unknown, options?: Record<string, unknown>): Uint8Array;
export interface BakedHeader {
  /** The little-endian file magic (always `BAKED_MAGIC`). */
  magic: number;
  version: number;
  flags: number;
  /** `flags` has BAKED_FLAG_LIGHT_ONLY. */
  lightOnly: boolean;
  nodeCount: number;
  styleSchema: number;
  kindTable: number;
  hbcIdentity: bigint;
  hbcIdentityHex: string;
  refWidth: number;
  refHeight: number;
  nodesOffset: number;
  stylesOffset: number;
  floatsOffset: number;
  floatCount: number;
  stringsOffset: number;
  stringsLen: number;
  styleCount: number;
  cssOffset: number;
  cssLen: number;
  attrsOffset: number;
  attrCount: number;
  totalBytes: number;
}
export interface BakedStyleEntry {
  key: number;
  name: string;
  unit: number;
  unitName: string;
  value: number;
}
export interface BakedDecodedNode {
  index: number;
  kind: number;
  tag: string;
  handlers: number;
  handlerNames: string[];
  parent: number | null;
  customTypeId: number;
  text: string | null;
  className: string;
  classList: string[];
  payload: string | null;
  floats: number[];
  styles: BakedStyleEntry[];
  attrs: Record<string, string>;
  children: BakedDecodedNode[];
}
export interface BakedParamOccurrence {
  key: string;
  fallback: string;
  nodeIndex: number;
  field: string;
}
export interface BakedDecoded {
  header: BakedHeader;
  sections: {
    header: { offset: number; bytes: number };
    nodes: { offset: number; count: number; bytes: number };
    styles: { offset: number; count: number; bytes: number };
    floats: { offset: number; count: number; bytes: number };
    strings: { offset: number; bytes: number };
    css: { offset: number; bytes: number };
    attrs: { offset: number; count: number; bytes: number };
    paddingBytes: number;
  };
  nodes: BakedDecodedNode[];
  roots: BakedDecodedNode[];
  css: string;
  params: BakedParamOccurrence[];
}
export declare const BAKED_ERROR: Readonly<
  Record<string, Readonly<{ code: number; variant: string; message: string }>>
>;
export declare class BakedDecodeError extends Error {
  code: number;
  variant: string;
  constructor(info: { code: number; variant: string; message: string }, detail?: string);
}
export declare function extractBakedParams(str: string): Array<{ key: string; fallback: string }>;
export declare function decodeBaked(
  input: ArrayBufferView | ArrayBufferLike,
  options?: { expectedHbcIdentity?: bigint | number | null },
): BakedDecoded;
export declare const TAG_ID: Record<string, number>;
export declare const TAG_NAMES: readonly string[];
export declare const TEXT_TAG_SET: ReadonlySet<string>;
export declare const STYLE_KEY: Record<string, number>;
export declare const STYLE_KEY_NAMES: readonly string[];
export declare const STYLE_SCHEMA_VERSION: number;
export declare const KIND_TABLE_VERSION: number;
export declare const UNIT_POINT: number;
export declare const UNIT_PERCENT: number;
export declare const UNIT_AUTO: number;
export declare const UNIT_UNSET: number;
export declare const UNIT_FR: number;
export declare const UNIT_VW: number;
export declare const UNIT_VH: number;
export declare const UNIT_EM: number;
export declare const UNIT_REM: number;
export declare const UNIT_DEG: number;
export declare const UNIT_RAD: number;
export declare const HANDLER_PRESS: number;
export declare const HANDLER_PRESS_STATE: number;
export declare const HANDLER_SCROLL: number;
export declare const HANDLER_INPUT: number;
export declare const HANDLER_CHANGE: number;
export declare const HANDLER_FOCUS: number;
export declare const HANDLER_BLUR: number;
export declare const HANDLER_KEY: number;
export declare const HANDLER_POINTER: number;
export declare const HANDLER_SUBMIT: number;
export declare const HANDLER_LAYOUT: number;
export declare const HANDLER_LOAD: number;
export declare const HANDLER_ANIMATION: number;
export declare const HANDLER_TRANSITION: number;
export declare const HANDLER_DISMISS: number;
export declare const HANDLER_TOUCH_ACTION_NONE: number;
export declare const HANDLER_TOUCH_ACTION_PAN_X: number;
export declare const HANDLER_TOUCH_ACTION_PAN_Y: number;
export declare const HANDLER_WHEEL: number;
export declare const HANDLER_LIST_BIND_ONLY: number;
export declare const HANDLER_PARENT_LAYOUT: number;
export declare const HANDLER_BUTTON: number;
export declare const CUSTOM_TYPE: Readonly<Record<string, number>>;
/** Why an app-registered custom view refuses `points`, and what to use: one text for the build and the runtime. */
export declare const CUSTOM_VIEW_POINTS: Readonly<{ what: string; why: string; instead: string }>;
export declare function resolveSignalTag(
  type: string,
  props?: Record<string, unknown>,
): { tag: number; customTypeId: number };
export declare function resolveTag(type: string): number;
export declare const BAKE_CSS_SUPPORTED_PROPS: ReadonlySet<string>;
export declare const ENUM_TABLES: Readonly<Record<string, Readonly<Record<string, number>>>>;
export declare const UNENCODABLE_SCHEMA_KEYS: ReadonlySet<string>;
export declare function isInlineStyleChecked(): boolean;
export interface InlineStyleDiagnostic {
  id: 'inline-style-property' | 'inline-style-unencodable' | 'inline-style-value';
  key: string;
  cssProp: string;
  message: string;
}
export declare function validateInlineStyleKey(rawKey: unknown): InlineStyleDiagnostic | null;
export declare function validateInlineStyleEntry(rawKey: unknown, value: unknown): InlineStyleDiagnostic | null;
export declare function tryParseColor(input: unknown): number | null;
export declare function parseColor(input: unknown): number;
export declare function parseDim(val: unknown): any;
export declare function flattenStyle(style: unknown, out?: Record<string, unknown>): Record<string, unknown>;
export declare function parseCssInlineString(cssText: string): Record<string, unknown>;
export declare function encodeExtraInlineCss(style: unknown): string;
export declare function encodePropsStyles(props: unknown, outMeta?: { mayHaveExtra?: boolean; checked?: boolean }): any;
export declare const swiftHost: Record<string, any>;
export declare const headerIcons: Record<string, any>;
/** The height in px a `<Header>` takes in the page where BakeNative draws it (web, macOS, Windows). */
export declare const headerHeights: { standard: number; large: number };
export declare const TAB_ICONS: Record<string, any>;
export declare function tabIcon(name: unknown): any;
export declare function tabIconPath(tab: unknown, selected: boolean): string;
export declare function tabLabel(item: unknown): any;
/** The text of a badge that BakeNative draws, which its button or tab also says; undefined for no badge. */
export declare function badgeText(badge: unknown): string | undefined;
export declare function padding(args: any): any;
export declare function frame(args: any): any;
export declare function background(color: any, shape?: any): any;
export declare function foregroundStyle(color: any): any;
export declare function listRowBackground(color: any): any;
export declare function font(args: any): any;
export declare function bold(): any;
export declare function italic(): any;
export declare function monospacedDigit(): any;
export declare function tint(color: any): any;
export declare function buttonStyle(style: any): any;
export declare function buttonBorderShape(shape: any): any;
export declare function controlSize(size: any): any;
export declare function glassEffect(args?: any): any;
export declare function cornerRadius(radius: any): any;
export declare function clipShape(shape: any): any;
export declare function contentShape(shape: any): any;
export declare function opacity(value: any): any;
export declare function shadow(args: any): any;
export declare function disabled(value?: boolean): any;
export declare function pickerStyle(style: any): any;
export declare function toggleStyle(style: any): any;
export declare function labelsHidden(): any;
export declare function labelStyle(style: any): any;
export declare function accessibilityLabel(value: any): any;
export declare function multilineTextAlignment(alignment: any): any;
export declare function lineLimit(value: any): any;
export declare function tag(value: any): any;
export declare function presentationDetents(detents: any): any;
export declare function presentationDragIndicator(visibility: any): any;
export declare function presentationBackgroundInteraction(value: any): any;
export declare function interactiveDismissDisabled(value?: boolean): any;
export declare function navigationTitle(title: any): any;
export declare function navigationBarTitleDisplayMode(mode: any): any;
export declare function toolbarBackground(value: any, bar?: string): any;
export declare function toolbarColorScheme(scheme: any, bar?: string): any;
export declare function toolbarVisibility(visibility: any, bar?: string): any;
export declare function environment(key: any, value: any): any;
export declare function ignoresSafeArea(edges?: any): any;
export declare function listStyle(style: any): any;
export declare function scrollContentBackground(visibility: any): any;
export declare function webStyle(mods: any): Record<string, any>;
export declare function find(mods: any, type: string): any;

export interface WebViewProps {
  uri?: string;
  html?: string;
  baseUrl?: string;
  backgroundColor?: string;
  javaScriptEnabled?: boolean;
  onLoad?: () => void;
  onError?: (error: { message: string }) => void;
  onMessage?: (data: string) => void;
}
export declare function webViewProps<T extends WebViewProps>(
  props: T,
): Omit<T, 'uri' | 'onLoad' | 'onError'> & {
  sourceUrl?: string;
  onLoadEnd?: WebViewProps['onLoad'];
  onLoadError?: WebViewProps['onError'];
};
export declare const webViewSpec: Parameters<typeof customViewBindings>[0] & { name: string };
export declare const PRESSABLE_ALLOWED_DISPLAYS: ReadonlySet<string>;
export declare function pressableDisplayWarning(display: unknown): string | undefined;
export declare function checkWebPressableDisplay(
  el: unknown,
  classKey: unknown,
  options?: {
    getComputedStyle?: (el: unknown) => { display?: string } | null | undefined;
    warn?: (message: string) => void;
    warned?: Set<string>;
  },
): string | undefined;
