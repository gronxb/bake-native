// Pure V8 CPU Profile (`Profiler.Profile`) builder for Chrome DevTools Performance panel (`js_app.html`).

export interface RawProfileFrame {
  functionName: string;
  scriptId?: string;
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
}

export interface RawProfileSample {
  /** Sample timestamp in microseconds (monotonic). */
  timestampUs: number;
  /** Call stack from outermost (bottom) to innermost (top/leaf) frame. Empty = (idle). */
  frames: RawProfileFrame[];
}

export interface RawCpuRecording {
  startTimeUs: number;
  endTimeUs: number;
  samples: RawProfileSample[];
}

export interface CdpCpuProfileNode {
  id: number;
  callFrame: {
    functionName: string;
    scriptId: string;
    url: string;
    lineNumber: number;
    columnNumber: number;
  };
  hitCount: number;
  children?: number[];
}

export interface CdpCpuProfile {
  nodes: CdpCpuProfileNode[];
  startTime: number;
  endTime: number;
  samples: number[];
  timeDeltas: number[];
}

/**
 * Convert raw timestamped stack samples into a valid V8 `Profiler.Profile` object.
 * Chrome DevTools Performance (`TimelinePanel` in JS/Node mode) renders this directly as
 * a Flame Chart, Call Tree, Bottom-Up breakdown, and Summary.
 */
export function buildCpuProfile(recording: RawCpuRecording | undefined | null): CdpCpuProfile {
  const rawStart = Number(recording?.startTimeUs);
  const rawEnd = Number(recording?.endTimeUs);
  const startTime = Number.isFinite(rawStart) && rawStart >= 0 ? Math.round(rawStart) : 0;
  const endTime = Number.isFinite(rawEnd) && rawEnd > startTime ? Math.round(rawEnd) : startTime + 1000;

  const nodes: CdpCpuProfileNode[] = [
    {
      id: 1,
      callFrame: { functionName: '(root)', scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 },
      hitCount: 0,
      children: [],
    },
    {
      id: 2,
      callFrame: { functionName: '(idle)', scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 },
      hitCount: 0,
    },
    {
      id: 3,
      callFrame: { functionName: '(program)', scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 },
      hitCount: 0,
    },
  ];
  nodes[0].children!.push(2, 3);

  const childMap = new Map<string, number>();
  const ensureChild = (parentId: number, frame: RawProfileFrame): number => {
    const fn = frame.functionName || '(anonymous)';
    const scriptId = frame.scriptId || '0';
    const url = frame.url || '';
    const lineNumber = typeof frame.lineNumber === 'number' && Number.isFinite(frame.lineNumber) ? Math.trunc(frame.lineNumber) : -1;
    const columnNumber = typeof frame.columnNumber === 'number' && Number.isFinite(frame.columnNumber) ? Math.trunc(frame.columnNumber) : -1;
    const key = `${parentId}|${fn}|${scriptId}|${url}|${lineNumber}|${columnNumber}`;
    const existing = childMap.get(key);
    if (existing !== undefined) return existing;

    const id = nodes.length + 1;
    nodes.push({
      id,
      callFrame: { functionName: fn, scriptId, url, lineNumber, columnNumber },
      hitCount: 0,
    });
    const parent = nodes[parentId - 1];
    if (!parent.children) parent.children = [];
    parent.children.push(id);
    childMap.set(key, id);
    return id;
  };

  const rawSamples = Array.isArray(recording?.samples) ? recording.samples : [];
  const ordered = rawSamples
    .filter((s) => s && Number.isFinite(s.timestampUs))
    .sort((a, b) => a.timestampUs - b.timestampUs);
  const sampleIds: number[] = [];
  const timeDeltas: number[] = [];

  if (ordered.length === 0) {
    const mid = Math.max(1, Math.round((endTime - startTime) / 2));
    nodes[1].hitCount = 2;
    return {
      nodes,
      startTime,
      endTime: startTime + mid + Math.max(1, endTime - startTime - mid),
      samples: [2, 2],
      timeDeltas: [mid, Math.max(1, endTime - startTime - mid)],
    };
  }

  let prevTs = startTime;
  for (const s of ordered) {
    const targetTs = Math.max(prevTs, Math.round(s.timestampUs));
    const delta = Math.max(1, targetTs - prevTs);
    prevTs += delta;

    let leafId = 2; // (idle)
    if (Array.isArray(s.frames) && s.frames.length > 0) {
      let curParent = 1;
      for (const frame of s.frames) {
        if (!frame) continue;
        curParent = ensureChild(curParent, frame);
      }
      leafId = curParent;
    }
    nodes[leafId - 1].hitCount++;
    sampleIds.push(leafId);
    timeDeltas.push(delta);
  }

  return {
    nodes,
    startTime,
    endTime: Math.max(endTime, prevTs),
    samples: sampleIds,
    timeDeltas,
  };
}
