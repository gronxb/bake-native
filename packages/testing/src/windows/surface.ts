// What the parts of the engine share: the probe, the running app's window and its tree.
import type { Rect, Size } from './geometry.ts';
import type { Binding } from './tree.ts';

/** One read of the window's tree. Boxes are measured in the viewport. */
export interface Seen {
  root: any;
  bindings: Map<string, Binding>;
  viewport: Size;
}

export interface Surface {
  /** One command of the native probe. */
  probe(cmd: string, args?: Record<string, unknown>): Promise<any>;
  /** The running app's window; INVALID_STATE when no app runs. */
  hwnd(): number;
  /** The viewport in the client area's DIPs, as the last read found it: the probe's coordinates. */
  frame(): Rect;
  /** A fresh read of the tree. `whole`: names and text uncut, as a locate reads them. */
  read(whole?: boolean): Promise<Seen>;
  /** What one wheel notch scrolls for this user: lines down, characters across. */
  wheel(): { lines: number; chars: number };
}

/** A UI Automation action runs on the host's next frame; input sent after this pause follows it. */
export const FRAME_PAUSE_MS = 50;
