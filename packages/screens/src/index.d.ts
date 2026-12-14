import type { BakeNativeScreen } from './BakeNativeScreen.native.js';

export type ScreenValue = string | number | boolean | null | ScreenValue[] | { [key: string]: ScreenValue };
export type ScreenArguments = { [key: string]: ScreenValue };

export interface ScreenPushOptions {
  /** A native template name registered by the host service. Omit it for the system transition. */
  template?: string;
  /** Arguments for the template's native implementation. */
  context?: ScreenArguments;
  /** Arguments for the destination route. */
  params?: ScreenArguments;
}

export declare function hasNativeScreens(): boolean;
export declare function pushScreen(route: string, options?: ScreenPushOptions): void;
export declare const popScreen: BakeNativeScreen['pop'];
/** Hold the pending enter. The returned callback releases only this screen's transition. */
export declare function postponeEnterTransition(): () => void;
export declare const startPostponedEnterTransition: BakeNativeScreen['startPostponedEnterTransition'];

/** Identity belongs to a history entry. Two visits to the same URL can have different keys. */
export interface ScreenEntry {
  readonly key: string;
  readonly template?: string;
  readonly context?: ScreenArguments;
  /** Keep the native tab bar attached to the underlying stack screen when pushed. */
  readonly hideTabBar?: boolean;
}

export interface ScreenStackProps<T extends ScreenEntry, Content> {
  readonly stackId?: string;
  readonly active?: boolean;
  readonly screens: readonly T[];
  readonly renderScreen: (screen: T) => Content;
  /** A native back completed. Remove this key in the owner of screens. */
  readonly onDismiss: (key: string) => void;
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
  update(screens: readonly T[], onDismiss: (key: string) => void): void;
  slots(pages: readonly ScreenPage<T>[], screens: readonly T[]): (ScreenPage<T> & { readonly hidden: boolean })[];
};
