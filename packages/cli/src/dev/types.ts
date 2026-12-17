import type { Preflight } from '../build.ts';
import type { DevTiming } from '../dev-native-session.ts';

export interface PendingChange {
  at: number;
  reason: string;
  files: string[];
  /** A file was added or deleted: the module graph changed in a way a hot update does not follow. */
  structural: boolean;
}

/** One target's result in a round's `build` event. */
export interface RoundResult {
  ok: boolean;
  ms: number;
  diagnostics?: string[];
  warnings?: string[];
  errors?: any[];
  dir?: string;
  [key: string]: any;
}

export interface ShownWatch {
  promise: Promise<boolean>;
  readonly done: boolean;
  cancel(): void;
  line(text: string): boolean;
  /** The host's own `shown` over the control connection. */
  shown(build: number, phase: string, ms: number): void;
}

export interface ShownWatchExtra {
  deviceDir?: string;
  restart?: string;
  event?: Record<string, any>;
}

export interface WebRunner {
  url: string;
  /** Checks the round: every module the page loads transforms, and has no fail-closed finding. */
  build(n: number, change: PendingChange, pre: Preflight): Promise<RoundResult>;
  /** Gives the page the round that passed: `given` once the dev server sent it, `shown` (true)
   *  once a page reported it drawn (a page that loads later reports it too). */
  show(timing: DevTiming): { shown: Promise<boolean>; given: Promise<void> };
  /** Forces a full reload of all connected web pages. */
  reload(): void;
  close(): Promise<void>;
}
