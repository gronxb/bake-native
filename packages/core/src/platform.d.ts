export type PlatformOS = 'ios' | 'android' | 'macos' | 'windows' | 'web';

export interface PlatformStatic {
  readonly OS: PlatformOS;
  readonly Version: number | string;
  readonly isTV: boolean;
  select<T>(specifics: Partial<Record<PlatformOS | 'native' | 'default', T>>): T | undefined;
}

export const Platform: PlatformStatic;

export interface ScaledSize {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly fontScale: number;
}

export interface EventSubscription {
  remove(): void;
}

export interface DimensionsStatic {
  get(dim: 'window' | 'screen'): ScaledSize;
  addEventListener(
    type: 'change',
    handler: (event: { window: ScaledSize; screen: ScaledSize }) => void,
  ): EventSubscription;
  _notify(): void;
}

export const Dimensions: DimensionsStatic;

export interface PixelRatioStatic {
  get(): number;
  getFontScale(): number;
  getPixelSizeForLayoutSize(size: number): number;
  roundToNearestPixel(size: number): number;
}

export const PixelRatio: PixelRatioStatic;

export interface LinkingStatic {
  openURL(url: string): Promise<void>;
  canOpenURL(url: string): Promise<boolean>;
  getInitialURL(): Promise<string | null>;
  openSettings(): Promise<void>;
  addEventListener(type: 'url', handler: (event: { url: string }) => void): EventSubscription;
}

export const Linking: LinkingStatic;

export interface ShareContent {
  message?: string;
  title?: string;
  url?: string;
}

export interface ShareAction {
  readonly action: 'sharedAction' | 'dismissedAction';
}

export interface ShareStatic {
  readonly sharedAction: 'sharedAction';
  readonly dismissedAction: 'dismissedAction';
  share(content: ShareContent): Promise<ShareAction>;
}

export const Share: ShareStatic;

export interface AlertButton {
  text?: string;
  onPress?: () => void;
  style?: 'default' | 'cancel' | 'destructive';
}

export interface AlertOptions {
  cancelable?: boolean;
  onDismiss?: () => void;
}

export interface AlertStatic {
  alert(
    title?: string | null,
    message?: string | null,
    buttons?: readonly AlertButton[] | null,
    options?: AlertOptions | null,
  ): void;
}

export const Alert: AlertStatic;

export type AppStateStatus = 'active' | 'background' | 'inactive';

export interface AppStateStatic {
  readonly currentState: AppStateStatus;
  addEventListener(type: 'change', handler: (state: AppStateStatus) => void): EventSubscription;
}

export const AppState: AppStateStatic;

export type BackHandlerEventName = 'hardwareBackPress';

export interface BackHandlerStatic {
  addEventListener(eventName: BackHandlerEventName, handler: () => boolean | null | undefined): EventSubscription;
  exitApp(): void;
}

export const BackHandler: BackHandlerStatic;

export type KeyboardEventName =
  | 'keyboardWillShow'
  | 'keyboardDidShow'
  | 'keyboardWillHide'
  | 'keyboardDidHide'
  | 'keyboardMove'
  | 'change';

export interface KeyboardCoordinates {
  readonly width: number;
  readonly height: number;
  readonly screenX: number;
  readonly screenY: number;
}

export interface KeyboardState {
  readonly visible: boolean;
  readonly height: number;
  readonly targetHeight: number;
  readonly bottomInset: number;
  readonly progress: number;
  readonly duration: number;
  readonly state: 'willShow' | 'didShow' | 'willHide' | 'didHide' | 'move';
}

export interface KeyboardEvent extends KeyboardState {
  readonly endCoordinates: KeyboardCoordinates;
}

interface HardwareKeyEvent {
  readonly key: string;
  readonly code: string;
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly repeat: boolean;
  readonly defaultPrevented: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

export interface KeyboardStatic {
  /** Window shortcuts on web and desktop. Focused events propagate through the same root. */
  addKeyListener(
    type: 'keydown' | 'keyup',
    handler: (event: HardwareKeyEvent) => void,
    options?: { capture?: boolean },
  ): EventSubscription;
  dismiss(): void;
  isVisible(): boolean;
  getHeight(): number;
  getState(): KeyboardState;
  addListener(eventName: KeyboardEventName, handler: (event: KeyboardEvent) => void): EventSubscription;
  removeAllListeners(eventName?: KeyboardEventName): void;
}

export const Keyboard: KeyboardStatic;

/** A focused text field: an element handle (a DOM element on the web). */
export type FocusedTextField = {
  focus(): void;
  blur(): void;
  getBoundingClientRect(): Readonly<Element extends { getBoundingClientRect(): infer R } ? R : {
    x: number; y: number; width: number; height: number;
    top: number; right: number; bottom: number; left: number;
  }>;
};

export interface FocusedInputStatic {
  /** The focused text field (input of a text type, textarea), or null. */
  current(): FocusedTextField | null;
  /** Called with the focused text field each time it changes (null: none has focus). */
  addListener(handler: (field: FocusedTextField | null) => void): EventSubscription;
}

export const FocusedInput: FocusedInputStatic;

export type FocusDirection = 'next' | 'prev' | 'current';

export interface KeyboardControllerStatic {
  /** Hides the keyboard and blurs the focused field. */
  dismiss(): void;
  /** Moves focus to the next or previous enabled text field in document order, or back to the
   *  last focused one (`current`, which shows the keyboard again). Returns whether focus moved. */
  setFocusTo(direction: FocusDirection): boolean;
  /** Whether setFocusTo(direction) has a field to move to. */
  canFocus(direction: FocusDirection): boolean;
  isVisible(): boolean;
  state(): KeyboardState;
}

export const KeyboardController: KeyboardControllerStatic;

export interface KeyboardPhaseEvent {
  /** The keyboard's height (onStart: the height it moves to). */
  readonly height: number;
  /** 0 hidden … 1 shown (onStart: the progress it moves to). */
  readonly progress: number;
  readonly duration: number;
  /** The focused text field, if any. */
  readonly target: FocusedTextField | null;
}

export interface KeyboardPhaseHandlers {
  onStart?(event: KeyboardPhaseEvent): void;
  onMove?(event: KeyboardPhaseEvent): void;
  onEnd?(event: KeyboardPhaseEvent): void;
}

/** A Keyboard 'change' listener that runs start / move / end phases (useKeyboardHandler). */
export function keyboardPhaseListener(
  handlers: () => KeyboardPhaseHandlers | null | undefined,
): (event: KeyboardEvent) => void;
/** The keyboard's height once its animation ends (0 while hidden or hiding). */
export function settledKeyboardHeight(state: KeyboardState): number;
/** How far (px, + down) `scroller` has to scroll so `field` clears a keyboard of `keyboardHeight`
 *  (0 when the window resized around the keyboard instead) and the scroller's own bottom
 *  by `bottomOffset` and stays below the scroller's top. */
export function revealFieldDelta(
  scroller: { contains(other: unknown): boolean; getBoundingClientRect(): { top: number; bottom: number } },
  field: FocusedTextField,
  keyboardHeight: number,
  bottomOffset?: number,
): number;
