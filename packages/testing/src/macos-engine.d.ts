import type { Engine, LocatorAction, NodeRef, OperationContext } from '@e2e-dev/core/engine';
import type {
  ActivateResult,
  AppTarget,
  CallOptions,
  ClickOptions,
  DragOptions,
  DriverTransport,
  MacInputDriver,
  PointerEventResult,
  WheelOptions,
} from './macos/driver.ts';
import type { Momentum, Point, Rect, ScrollDirection, Size } from './macos/coordinates.ts';
import type { AxElementInfo, HitTestResult, OcclusionCheck, TargetDescriptor } from './macos/occlusion.ts';

export type {
  ActivateResult,
  AppTarget,
  AxElementInfo,
  CallOptions,
  ClickOptions,
  DragOptions,
  DriverTransport,
  HitTestResult,
  MacInputDriver,
  Momentum,
  OcclusionCheck,
  Point,
  PointerEventResult,
  Rect,
  ScrollDirection,
  Size,
  TargetDescriptor,
  WheelOptions,
};

export interface MacosEngineOptions {
  readonly appPath: string;
  readonly base: Record<string, any>;
  readonly realInput?: boolean;
  readonly driver?: MacInputDriver;
  readonly pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export declare const MACOS_POINTER_ACTIONS: readonly [
  'tap',
  'doubleTap',
  'secondaryTap',
  'hover',
  'swipe',
  'swipeTo',
  'dragTo',
];
export declare const MACOS_EXTRA_ACTIONS: readonly ['doubleTap', 'hover', 'dragTo'];

export declare function bakeMacosEngine(options: MacosEngineOptions): Engine;
export declare function performAccessibilityAction(
  base: Record<string, any>,
  ref: NodeRef,
  action: LocatorAction,
  context: OperationContext,
): Promise<void>;
export declare function createMacInputDriver(transport?: DriverTransport): MacInputDriver;
export declare function createStdioTransport(resolveBinary?: () => string): DriverTransport;
export declare function ensureCompiledHelper(sourcePath?: string, cacheDir?: string): string;
export declare function cursorUnchanged(before: Point, after: Point, tolerancePx?: number): boolean;
export declare function checkTapOcclusion(
  hit: HitTestResult,
  target: TargetDescriptor,
  point: Point,
  tolerancePx?: number,
): OcclusionCheck;
