// A Surface for the unit tests: nodes by id, and every probe command recorded instead of sent.
import { fail } from './errors.ts';
import type { Rect } from './geometry.ts';
import type { Seen, Surface } from './surface.ts';
import { type Binding, ROOT_ID } from './tree.ts';

export const CLIENT = { x: 0, y: 0, width: 402, height: 908 };
/** The app's content area under a 34 DIP title bar, as a root that reports it. */
export const CONTENT = { x: 0, y: 34, width: 402, height: 874 };

export function node(id: string, over: Partial<Binding> = {}): Binding {
  return {
    id,
    path: [1, Number(id.replace(/\D/g, '')) || 0],
    rid: [42, 9001, 4, 500, Number(id.replace(/\D/g, '')) || 0],
    parent: ROOT_ID,
    patterns: [],
    disabled: false,
    focused: false,
    focusable: false,
    readonly: false,
    ...over,
  };
}

export interface FakeSurface {
  surface: Surface;
  /** Every probe command, in order. */
  sent: any[];
  nodes: Map<string, Binding>;
  reads: () => number;
}

/**
 * `frame` is where the viewport is in the client area. `on` answers a probe command (and may
 * change `nodes`, as an app that reacts would); without one a command answers `{}`.
 */
export function fakeSurface(
  nodes: Binding[],
  {
    frame = CLIENT,
    on = {},
  }: { frame?: Rect; on?: Record<string, (args: any, nodes: Map<string, Binding>) => any> } = {},
): FakeSurface {
  const sent: any[] = [];
  let reads = 0;
  const all = new Map<string, Binding>([
    [ROOT_ID, node(ROOT_ID, { path: [], rid: undefined, parent: undefined, rect: { ...frame, x: 0, y: 0 } })],
    ...nodes.map((n): [string, Binding] => [n.id, n]),
  ]);
  const surface: Surface = {
    probe: async (cmd, args = {}) => {
      sent.push({ cmd, ...args });
      return on[cmd]?.(args, all) ?? {};
    },
    hwnd: () => 77,
    frame: () => frame,
    wheel: () => ({ lines: 3, chars: 3 }),
    read: async (): Promise<Seen> => {
      reads += 1;
      // A read is a snapshot: what the app changes later is not in it.
      return {
        root: {},
        bindings: new Map([...all].map(([id, n]) => [id, { ...n }])),
        viewport: { width: frame.width, height: frame.height },
      };
    },
  };
  return { surface, sent, nodes: all, reads: () => reads };
}

/** A probe failure as `startProbe` rejects with it. */
export const probeFailure = (probeCode: string, code: string) =>
  Object.assign(fail(code, `the probe said ${probeCode}`), { probeCode });
