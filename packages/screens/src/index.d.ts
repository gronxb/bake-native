import type { BakeNativeScreen } from './BakeNativeScreen.native.js';

export type ScreenValue =
  | string
  | number
  | boolean
  | null
  | readonly ScreenValue[]
  | { readonly [key: string]: ScreenValue };
export type ScreenArguments = { readonly [key: string]: ScreenValue | undefined };

/** Named easing curves matching react-native-screens v5 (CSS + Material 3). */
export type ScreenTransitionEasingName =
  | 'linear'
  | 'easeIn'
  | 'easeOut'
  | 'easeInOut'
  | 'standard'
  | 'standardAccelerate'
  | 'standardDecelerate'
  | 'emphasized'
  | 'emphasizedAccelerate'
  | 'emphasizedDecelerate';

/** Cubic bezier control points `[x1, y1, x2, y2]` with `x1` and `x2` in `[0, 1]`. */
export type ScreenTransitionBezier = readonly [number, number, number, number];

export type ScreenTransitionEasing = ScreenTransitionEasingName | ScreenTransitionBezier;

/** Travel distance in density-independent pixels/points, or a container percentage like `'8%'`. */
export type ScreenTransitionLength = number | `${number}%`;

/** Which animation plays when replacing the top screen (`'pop'` default, or `'push'`). */
export type ScreenReplaceAnimation = 'push' | 'pop';

/** Untimed built-in RNS v5 presets (accept no timing or distance options). */
export type UntimedScreenTemplateName = 'default' | 'none';

/** Timed built-in RNS v5 presets (accept `duration` and `easing`, not `distance`). */
export type TimedScreenTemplateName =
  | 'fade'
  | 'slideFromRight'
  | 'slideFromLeft'
  | 'slideFromBottom'
  | 'slideFromTop'
  | 'iosFromRight'
  | 'iosFromLeft';

/** Fade-from-edge built-in RNS v5 presets (accept `duration`, `easing`, and `distance`). */
export type FadeFromEdgeScreenTemplateName = 'fadeFromBottom' | 'fadeFromTop';

/** Built-in transition templates supported across iOS and Android (RNS v5 + zoom). */
export type BuiltInScreenTemplateName =
  | UntimedScreenTemplateName
  | TimedScreenTemplateName
  | FadeFromEdgeScreenTemplateName
  | 'zoom';

/** Common context fields supported on any screen transition. */
export interface ScreenTransitionCommonContext {
  /** Hold the enter transition until `startPostponedEnterTransition()` is called. */
  readonly postpone?: boolean;
}

export interface UntimedScreenTransitionContext extends ScreenTransitionCommonContext {
  readonly duration?: never;
  readonly easing?: never;
  readonly distance?: never;
  readonly sourceId?: never;
  readonly destinationId?: never;
}

export interface TimedScreenTransitionContext extends ScreenTransitionCommonContext {
  /** Replaces the preset's reference duration in milliseconds; push and pop rescale proportionally. */
  readonly duration?: number;
  /** Replaces the easing curve of every animated property in the preset. */
  readonly easing?: ScreenTransitionEasing;
  readonly distance?: never;
  readonly sourceId?: never;
  readonly destinationId?: never;
}

export interface FadeFromEdgeScreenTransitionContext extends ScreenTransitionCommonContext {
  /** Replaces the preset's reference duration in milliseconds; push and pop rescale proportionally. */
  readonly duration?: number;
  /** Replaces the easing curve of every animated property in the preset. */
  readonly easing?: ScreenTransitionEasing;
  /** How far the moving screen travels (dp/pt number or `'N%'`, default `'8%'`). */
  readonly distance?: ScreenTransitionLength;
  readonly sourceId?: never;
  readonly destinationId?: never;
}

export interface ZoomScreenTransitionContext extends ScreenTransitionCommonContext {
  /** Shared-element source node id (matching `id` on the source view). */
  readonly sourceId: string;
  /** Shared-element destination node id (defaults to `sourceId`). */
  readonly destinationId?: string;
  readonly duration?: never;
  readonly easing?: never;
  readonly distance?: never;
}

/** Context type map for all built-in templates. */
export interface BuiltInScreenTransitionContextMap {
  readonly default: UntimedScreenTransitionContext;
  readonly none: UntimedScreenTransitionContext;
  readonly fade: TimedScreenTransitionContext;
  readonly slideFromRight: TimedScreenTransitionContext;
  readonly slideFromLeft: TimedScreenTransitionContext;
  readonly slideFromBottom: TimedScreenTransitionContext;
  readonly slideFromTop: TimedScreenTransitionContext;
  readonly iosFromRight: TimedScreenTransitionContext;
  readonly iosFromLeft: TimedScreenTransitionContext;
  readonly fadeFromBottom: FadeFromEdgeScreenTransitionContext;
  readonly fadeFromTop: FadeFromEdgeScreenTransitionContext;
  readonly zoom: ZoomScreenTransitionContext;
}

/**
 * Module-augmentable context map for host-registered custom templates:
 * ```ts
 * declare module '@bake-native/screens' {
 *   interface CustomScreenTransitionContextMap {
 *     wholePage: { sourceId: string };
 *   }
 * }
 * ```
 */
export interface CustomScreenTransitionContextMap {}

export type ScreenTransitionContextMap = BuiltInScreenTransitionContextMap & CustomScreenTransitionContextMap;
export type RegisteredScreenTemplateName = keyof ScreenTransitionContextMap & string;

/** Built-in template name, augmented custom name, or any host-registered custom template name. */
export type ScreenTemplateName = RegisteredScreenTemplateName | (string & {});

type ContextField<Ctx> = Record<never, never> extends Ctx ? { readonly context?: Ctx } : { readonly context: Ctx };

/** Strict discriminated union of all built-in screen transitions (template -> allowed context). */
export type BuiltInScreenTransition =
  | {
      readonly template?: UntimedScreenTemplateName;
      readonly context?: UntimedScreenTransitionContext;
      readonly replaceAnimation?: ScreenReplaceAnimation;
    }
  | {
      readonly template: TimedScreenTemplateName;
      readonly context?: TimedScreenTransitionContext;
      readonly replaceAnimation?: ScreenReplaceAnimation;
    }
  | {
      readonly template: FadeFromEdgeScreenTemplateName;
      readonly context?: FadeFromEdgeScreenTransitionContext;
      readonly replaceAnimation?: ScreenReplaceAnimation;
    }
  | {
      readonly template: 'zoom';
      readonly context: ZoomScreenTransitionContext;
      readonly replaceAnimation?: ScreenReplaceAnimation;
    };

type CustomRegisteredScreenTransition = {
  [K in keyof CustomScreenTransitionContextMap & string]: {
    readonly template: K;
    readonly replaceAnimation?: ScreenReplaceAnimation;
  } & ContextField<CustomScreenTransitionContextMap[K]>;
}[keyof CustomScreenTransitionContextMap & string];

/** Discriminated union of all built-in and module-augmented custom screen transitions. */
export type ScreenTransition = BuiltInScreenTransition | CustomRegisteredScreenTransition;

/**
 * Type-safe transition descriptor for a specific template name `Name`:
 * - Built-in and augmented templates strictly enforce their per-template `context` shape.
 * - Unregistered custom host template names (e.g. `'wholePage'`) accept `ScreenArguments`.
 */
export type ScreenTransitionFor<Name extends ScreenTemplateName = 'default'> = Name extends 'zoom'
  ? {
      readonly template: 'zoom';
      readonly context: ZoomScreenTransitionContext;
      readonly replaceAnimation?: ScreenReplaceAnimation;
    }
  : Name extends UntimedScreenTemplateName
    ? {
        readonly template?: Name;
        readonly context?: UntimedScreenTransitionContext;
        readonly replaceAnimation?: ScreenReplaceAnimation;
      }
    : Name extends RegisteredScreenTemplateName
      ? {
          readonly template: Name;
          readonly replaceAnimation?: ScreenReplaceAnimation;
        } & ContextField<ScreenTransitionContextMap[Name]>
      : {
          readonly template: Name;
          readonly context?: ScreenArguments;
          readonly replaceAnimation?: ScreenReplaceAnimation;
        };

export type ScreenPushOptions<Name extends ScreenTemplateName = 'default'> = ScreenTransitionFor<Name> & {
  /** Arguments for the destination route. */
  readonly params?: ScreenArguments;
};

export declare function hasNativeScreens(): boolean;
export declare function pushScreen<const Name extends ScreenTemplateName = 'default'>(
  route: string,
  options?: ScreenPushOptions<Name>,
): void;
export declare function replaceScreen<const Name extends ScreenTemplateName = 'default'>(
  route: string,
  options?: ScreenPushOptions<Name>,
): void;
export declare const popScreen: BakeNativeScreen['pop'];
/** Hold the pending enter. The returned callback releases only this screen's transition. */
export declare function postponeEnterTransition(): () => void;
export declare const startPostponedEnterTransition: BakeNativeScreen['startPostponedEnterTransition'];

/** Identity belongs to a history entry. Two visits to the same URL can have different keys. */
export interface ScreenEntry {
  readonly key: string;
  readonly template?: ScreenTemplateName;
  readonly context?: ScreenArguments;
  readonly replaceAnimation?: ScreenReplaceAnimation;
  /** Keep the native tab bar attached to the underlying stack screen when pushed. */
  readonly hideTabBar?: boolean;
  /**
   * A native back (swipe, system back, the back button of the bar) does not remove this screen, for example while it
   * holds text that is not saved. Each try calls `onDismissPrevented`. The app removes the screen as always, by taking
   * it out of `screens`. iOS and Android only. It has no effect on the first screen, where back belongs to the host, nor on
   * an Android back gesture that has already begun.
   */
  readonly preventDismiss?: boolean;
}

export interface ScreenStackProps<T extends ScreenEntry, Content> {
  /**
   * Names this stack for the native host. Each mounted stack needs an id of its own. A stack in a page of another one is
   * fine; of stacks beside each other only one may be active.
   */
  readonly stackId?: string;
  readonly active?: boolean;
  readonly screens: readonly T[];
  readonly renderScreen: (screen: T) => Content;
  /** A native back completed. Remove this key in the owner of screens. */
  readonly onDismiss: (key: string) => void;
  /** The user tried to leave a screen with `preventDismiss`. It is still there: ask, or do nothing. */
  readonly onDismissPrevented?: (key: string) => void;
}

interface ScreenPage<T> {
  readonly id: string;
  readonly screen: T | undefined;
}

/** One host per mounted stack. Keep each page alive until its native exit completes. */
export declare function createScreenHost<T extends ScreenEntry>(
  initial: readonly T[],
  stackId?: string,
): {
  readonly containerId?: string;
  activate(active: boolean): void;
  readonly initial: readonly ScreenPage<T>[];
  connect(publish: (pages: readonly ScreenPage<T>[]) => void): (() => void) | undefined;
  update(screens: readonly T[], onDismiss: (key: string) => void, onDismissPrevented?: (key: string) => void): void;
  slots(pages: readonly ScreenPage<T>[], screens: readonly T[]): (ScreenPage<T> & { readonly hidden: boolean })[];
};
