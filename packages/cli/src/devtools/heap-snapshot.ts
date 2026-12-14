// Pure V8 .heapsnapshot & SamplingHeapProfile builders for Chrome DevTools Memory panel.
// Produces spec-compliant V8 HeapSnapshot JSON parsed natively by Chromium DevTools.

export interface RawHeapNode {
  id: number;
  type: 'hidden' | 'array' | 'string' | 'object' | 'code' | 'closure' | 'regexp' | 'number' | 'native' | 'synthetic';
  name: string;
  selfSize: number;
}

export interface RawHeapEdge {
  from: number;
  to: number;
  type: 'context' | 'element' | 'property' | 'internal' | 'hidden' | 'shortcut' | 'weak';
  nameOrIndex: string | number;
}

export interface RawHeapGraph {
  nodes: RawHeapNode[];
  edges: RawHeapEdge[];
  stats?: Record<string, number>;
}

export interface RawHeapSample {
  name: string;
  url?: string;
  lineNumber?: number;
  columnNumber?: number;
  selfSize: number;
  count?: number;
}

const NODE_TYPES = [
  'hidden',
  'array',
  'string',
  'object',
  'code',
  'closure',
  'regexp',
  'number',
  'native',
  'synthetic',
] as const;

const EDGE_TYPES = ['context', 'element', 'property', 'internal', 'hidden', 'shortcut', 'weak'] as const;

const NODE_TYPE_INDEX = new Map<string, number>(NODE_TYPES.map((t, i) => [t, i]));
const EDGE_TYPE_INDEX = new Map<string, number>(EDGE_TYPES.map((t, i) => [t, i]));

function safeNonNegInt(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/**
 * Serialize a captured runtime object graph into a V8 `.heapsnapshot` JSON string.
 * Chrome DevTools Memory panel parses this natively for Summary, Containment, and Statistics.
 */
export function buildV8HeapSnapshot(graph: RawHeapGraph): string {
  const strings: string[] = [''];
  const stringMap = new Map<string, number>([['', 0]]);
  const intern = (s: string): number => {
    const key = String(s ?? '');
    const existing = stringMap.get(key);
    if (existing !== undefined) return existing;
    const idx = strings.length;
    strings.push(key);
    stringMap.set(key, idx);
    return idx;
  };

  // Ensure a synthetic GC root at ordinal 0 so Chromium DevTools computes dominators & retainers.
  const inputNodes = Array.isArray(graph?.nodes) ? graph.nodes : [];
  const inputEdges = Array.isArray(graph?.edges) ? graph.edges : [];
  const rawNodes: RawHeapNode[] =
    inputNodes.length > 0 ? inputNodes : [{ id: 1, type: 'synthetic', name: 'globalThis', selfSize: 0 }];
  const allNodes: RawHeapNode[] = [
    { id: 0, type: 'synthetic', name: '', selfSize: 0 },
    ...rawNodes,
  ];

  // Map logical node id -> ordinal in `allNodes` (1..N; ordinal 0 is reserved exclusively for synthetic root).
  const NODE_FIELD_COUNT = 6;
  const idToOrdinal = new Map<number, number>();
  for (let i = 1; i < allNodes.length; i++) {
    const logicalId = allNodes[i].id;
    if (!idToOrdinal.has(logicalId)) {
      idToOrdinal.set(logicalId, i);
    }
  }

  // Group outgoing edges by source ordinal.
  const edgesByFrom: { type: RawHeapEdge['type']; nameOrIndex: string | number; toOrd: number }[][] = Array.from(
    { length: allNodes.length },
    () => [],
  );
  // Synthetic root (ordinal 0) links to the first runtime node (typically globalThis at ordinal 1).
  if (allNodes.length > 1) {
    edgesByFrom[0].push({ type: 'element', nameOrIndex: 1, toOrd: 1 });
  }
  for (const edge of inputEdges) {
    if (!edge) continue;
    const fromOrd = idToOrdinal.get(edge.from);
    const toOrd = idToOrdinal.get(edge.to);
    if (fromOrd === undefined || toOrd === undefined) continue;
    edgesByFrom[fromOrd].push({ type: edge.type, nameOrIndex: edge.nameOrIndex, toOrd });
  }

  const flatNodes: number[] = [];
  const flatEdges: number[] = [];

  for (let ord = 0; ord < allNodes.length; ord++) {
    const n = allNodes[ord];
    const outgoing = edgesByFrom[ord];
    const typeIdx = NODE_TYPE_INDEX.get(n.type) ?? NODE_TYPE_INDEX.get('object')!;
    const nameIdx = intern(n.name);
    // Strict unique positive odd V8 heap IDs: 1 for synthetic root, 3, 5, 7, ... for runtime nodes.
    const nodeId = ord * 2 + 1;
    const selfSize = safeNonNegInt(n.selfSize);
    flatNodes.push(typeIdx, nameIdx, nodeId, selfSize, outgoing.length, 0);

    for (const e of outgoing) {
      const eTypeIdx = EDGE_TYPE_INDEX.get(e.type) ?? EDGE_TYPE_INDEX.get('property')!;
      const nameOrIndex =
        e.type === 'element' || e.type === 'hidden'
          ? safeNonNegInt(typeof e.nameOrIndex === 'number' ? e.nameOrIndex : Number.parseInt(String(e.nameOrIndex), 10))
          : intern(String(e.nameOrIndex));
      flatEdges.push(eTypeIdx, nameOrIndex, e.toOrd * NODE_FIELD_COUNT);
    }
  }

  const snapshot = {
    snapshot: {
      meta: {
        node_fields: ['type', 'name', 'id', 'self_size', 'edge_count', 'trace_node_id'],
        node_types: [Array.from(NODE_TYPES), 'string', 'number', 'number', 'number', 'number'],
        edge_fields: ['type', 'name_or_index', 'to_node'],
        edge_types: [Array.from(EDGE_TYPES), 'string_or_number', 'node'],
        trace_function_info_fields: ['function_id', 'name', 'script_name', 'script_id', 'line', 'column'],
        trace_node_fields: ['id', 'function_info_index', 'count', 'size', 'children'],
        sample_fields: ['timestamp_us', 'last_assigned_id'],
        location_fields: ['object_index', 'script_id', 'line', 'column'],
      },
      node_count: allNodes.length,
      edge_count: flatEdges.length / 3,
      trace_function_count: 0,
    },
    nodes: flatNodes,
    edges: flatEdges,
    trace_function_infos: [],
    trace_tree: [],
    samples: [],
    locations: [],
    strings,
  };

  return JSON.stringify(snapshot);
}

/** Build a CDP `HeapProfiler.SamplingHeapProfile` object for Allocation Sampling mode. */
export function buildSamplingHeapProfile(samples: RawHeapSample[] | undefined | null): {
  head: {
    callFrame: { functionName: string; scriptId: string; url: string; lineNumber: number; columnNumber: number };
    selfSize: number;
    id: number;
    children: {
      callFrame: { functionName: string; scriptId: string; url: string; lineNumber: number; columnNumber: number };
      selfSize: number;
      id: number;
      children: never[];
    }[];
  };
  samples: { size: number; nodeId: number; ordinal: number }[];
} {
  let nextId = 2;
  const children = [];
  const profileSamples = [];
  let ordinal = 1;

  for (const s of Array.isArray(samples) ? samples : []) {
    const size = safeNonNegInt(s?.selfSize);
    if (!s || size <= 0) continue;
    const id = nextId++;
    children.push({
      callFrame: {
        functionName: s.name || '(anonymous)',
        scriptId: '0',
        url: s.url ?? '',
        lineNumber: safeNonNegInt(s.lineNumber),
        columnNumber: safeNonNegInt(s.columnNumber),
      },
      selfSize: size,
      id,
      children: [] as never[],
    });
    profileSamples.push({
      size,
      nodeId: id,
      ordinal: ordinal++,
    });
  }

  return {
    head: {
      callFrame: { functionName: '(root)', scriptId: '0', url: '', lineNumber: -1, columnNumber: -1 },
      selfSize: 0,
      id: 1,
      children,
    },
    samples: profileSamples,
  };
}
