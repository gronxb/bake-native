// Native views (docs/design/native-views.md): what every generated view component shares.

/** Box and global props of a native view: they style and label the box; the view never sees them. */
export interface BakeNativeViewBoxProps<R> {
  class?: string;
  style?: Record<string, string | number> | string;
  id?: string;
  hidden?: boolean;
  /** Accessibility role of the box (default: the spec's `role`). */
  role?: string;
  'aria-label'?: string;
  testID?: string;
  'data-testid'?: string;
  /** The view's commands (`<Name>Ref`). */
  ref?: { current: R | null } | ((ref: R | null) => void);
}

/** Every view ref: `node` is the element (web) or the node handle (native). */
export interface BakeNativeViewRef {
  readonly node: unknown;
}

/** Runs a view command on a mounted view (the generated refs call this). */
export declare function viewCommand(el: unknown, view: string, command: string, args: unknown[]): Promise<any>;

/**
 * Deterministic `CustomView` type ID from a view name (FNV-1a 32-bit over UTF-8 bytes,
 * mapped into `[1000, 60999]`). Matches Swift, Kotlin, and Rust hosts.
 */
export declare function customViewTypeId(name: string): number;

/** Fails when this host has no view for `typeId`: an error in a checked build, a log entry in release. */
export declare function requireRegisteredView(typeId: number): void;
