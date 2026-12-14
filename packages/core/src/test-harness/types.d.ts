export type TextMatch = string | RegExp | ((normalizedText: string, rawText: string) => boolean);

export interface TextMatchOptions {
  exact?: boolean;
  normalizer?: (text: string) => string;
  includeHidden?: boolean;
}

export interface RoleQueryOptions extends TextMatchOptions {
  name?: TextMatch;
  checked?: boolean | 'mixed';
  disabled?: boolean;
  selected?: boolean;
  expanded?: boolean;
  pressed?: boolean;
  level?: number;
  hidden?: boolean;
}

export interface WaitForOptions {
  timeout?: number;
  interval?: number;
}

export interface TestNode {
  readonly id: number;
  readonly key: number;
  readonly tag: string;
  readonly type: string;
  readonly props: Record<string, unknown>;
  readonly attrs: Record<string, string>;
  readonly className: string;
  readonly style: unknown;
  readonly textContent: string;
  readonly value: string;
  readonly checked: boolean | 'mixed' | undefined;
  readonly disabled: boolean;
  readonly hidden: boolean;
  readonly focused: boolean;
  readonly role: string | null;
  readonly accessibleName: string;
  readonly testId: string | null;
  readonly parent: TestNode | null;
  readonly children: TestNode[];
  getAttribute(name: string): string | null;
  toPrettyString(): string;
}

export interface TestQueries {
  getByText(matcher: TextMatch, options?: TextMatchOptions): TestNode;
  queryByText(matcher: TextMatch, options?: TextMatchOptions): TestNode | null;
  getAllByText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  queryAllByText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  findByText(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode>;
  findAllByText(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode[]>;

  getByRole(role: string, options?: RoleQueryOptions): TestNode;
  queryByRole(role: string, options?: RoleQueryOptions): TestNode | null;
  getAllByRole(role: string, options?: RoleQueryOptions): TestNode[];
  queryAllByRole(role: string, options?: RoleQueryOptions): TestNode[];
  findByRole(role: string, options?: RoleQueryOptions, waitOptions?: WaitForOptions): Promise<TestNode>;
  findAllByRole(role: string, options?: RoleQueryOptions, waitOptions?: WaitForOptions): Promise<TestNode[]>;

  getByTestId(matcher: TextMatch, options?: TextMatchOptions): TestNode;
  queryByTestId(matcher: TextMatch, options?: TextMatchOptions): TestNode | null;
  getAllByTestId(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  queryAllByTestId(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  findByTestId(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode>;
  findAllByTestId(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode[]>;

  getByLabelText(matcher: TextMatch, options?: TextMatchOptions): TestNode;
  queryByLabelText(matcher: TextMatch, options?: TextMatchOptions): TestNode | null;
  getAllByLabelText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  queryAllByLabelText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  findByLabelText(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode>;
  findAllByLabelText(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode[]>;

  getByPlaceholderText(matcher: TextMatch, options?: TextMatchOptions): TestNode;
  queryByPlaceholderText(matcher: TextMatch, options?: TextMatchOptions): TestNode | null;
  getAllByPlaceholderText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  queryAllByPlaceholderText(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  findByPlaceholderText(
    matcher: TextMatch,
    options?: TextMatchOptions,
    waitOptions?: WaitForOptions,
  ): Promise<TestNode>;
  findAllByPlaceholderText(
    matcher: TextMatch,
    options?: TextMatchOptions,
    waitOptions?: WaitForOptions,
  ): Promise<TestNode[]>;

  getByDisplayValue(matcher: TextMatch, options?: TextMatchOptions): TestNode;
  queryByDisplayValue(matcher: TextMatch, options?: TextMatchOptions): TestNode | null;
  getAllByDisplayValue(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  queryAllByDisplayValue(matcher: TextMatch, options?: TextMatchOptions): TestNode[];
  findByDisplayValue(matcher: TextMatch, options?: TextMatchOptions, waitOptions?: WaitForOptions): Promise<TestNode>;
  findAllByDisplayValue(
    matcher: TextMatch,
    options?: TextMatchOptions,
    waitOptions?: WaitForOptions,
  ): Promise<TestNode[]>;
}

export interface FireEventFn {
  (node: TestNode, type: string, payload?: unknown): number;
  press(node: TestNode, payload?: unknown): number;
  click(node: TestNode, payload?: unknown): number;
  changeText(node: TestNode, text: string): number;
  type(node: TestNode, text: string): number;
  change(node: TestNode, valueOrPayload?: unknown): number;
  input(node: TestNode, value: string): number;
  focus(node: TestNode): number;
  blur(node: TestNode): number;
  keyDown(node: TestNode, init?: string | Record<string, unknown>): number;
  keyUp(node: TestNode, init?: string | Record<string, unknown>): number;
  submit(node: TestNode): number;
  scroll(
    node: TestNode,
    metrics?: {
      scrollX?: number;
      scrollY?: number;
      x?: number;
      y?: number;
      contentWidth?: number;
      contentHeight?: number;
    },
  ): number;
  layout(node: TestNode, rect?: { x?: number; y?: number; width?: number; height?: number }): number;
  pointerDown(node: TestNode, init?: Record<string, unknown>): number;
  pointerMove(node: TestNode, init?: Record<string, unknown>): number;
  pointerUp(node: TestNode, init?: Record<string, unknown>): number;
}

export interface NativeModuleMock<T extends Record<string, any> = Record<string, any>> {
  readonly name: string;
  readonly calls: { [K in keyof T]: unknown[][] } & Record<string, unknown[][]>;
  clearCalls(): void;
  emit(eventName: string, payload?: unknown): void;
  restore(): void;
}

export interface TestRenderOptions {
  /** Target platform simulated for `Platform.OS`, `Platform.select`, and mock host (`'ios' | 'android' | 'mac' | 'macos' | 'windows' | 'web'`). Default: `'ios'`. */
  platform?: 'ios' | 'android' | 'mac' | 'macos' | 'windows' | 'web';
  /** Simulated viewport dimensions for `Dimensions.get('window')` and `PixelRatio.get()`. */
  viewport?: { width?: number; height?: number; scale?: number };
  /** Initial props exposed via `host.props`. */
  hostProps?: Record<string, unknown>;
  /** Initial BCP 47 locale tag exposed via `locale()` / `dir()`. */
  locale?: string;
  /** Optional root props when rendering a component function directly. */
  props?: Record<string, unknown>;
  /** Optional handler for host-level back / Escape close requests. */
  onCloseRequest?: (code: number) => boolean | void;
}

export interface TestRenderResult<
  TTarget = unknown,
  TOptions extends TestRenderOptions = TestRenderOptions,
> extends TestQueries {
  readonly container: TestNode;
  readonly host: any;
  rerender(nextTarget: TTarget, nextOptions?: TOptions): void;
  unmount(): void;
  debug(node?: TestNode): string;
  toJSON(): string;
}

export interface TestHarness<TTarget = unknown, TOptions extends TestRenderOptions = TestRenderOptions> {
  render(target: TTarget, options?: TOptions): TestRenderResult<TTarget, TOptions>;
  readonly screen: TestRenderResult<TTarget, TOptions>;
  within(node: TestNode): TestQueries;
  fireEvent: FireEventFn;
  waitFor<T>(callback: () => T | Promise<T>, options?: WaitForOptions): Promise<T>;
  flushMicrotasks(turns?: number): Promise<void>;
  cleanup(): void;
  mockNativeModule<T extends Record<string, any>>(name: string, implementation: T | null): NativeModuleMock<T>;
  restoreNativeMocks(): void;
  emitHostEvent(name: string, payload?: unknown): void;
}
