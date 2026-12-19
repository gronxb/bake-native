import { HANDLER_PRESS, resolveSignalTag, TAG_ID } from '@bake-native/core/host';

export interface ResumableBakedNode {
  kind: number;
  customTypeId?: number;
  handlers: number;
  text: string;
  children: ResumableBakedNode[];
}

export interface ResumablePlanNode {
  kind: string;
  type: string;
  slot: number;
  props?: Record<string, unknown>;
  bindings?: [string, number][];
  children?: ResumablePlanNode[];
}

function expandFragments(nodes: ResumablePlanNode[]): ResumablePlanNode[] {
  return nodes.flatMap((node) => (node.kind === 'fragment' ? expandFragments(node.children ?? []) : [node]));
}

// Match within each parent, counting every baked node in frame serialization order.
// A slot may produce zero, one or many nodes. Never infer its extent from a tag match.
export function matchBakedBindings(
  plan: ResumablePlanNode,
  root: ResumableBakedNode,
  independent: (slot: number) => boolean,
  routed: boolean,
) {
  const eventBindings: { bakedIdx: number; slotIdx: number }[] = [];
  const propBindings: { bakedIdx: number; prop: 'text' | 'className'; slotIdx: number }[] = [];

  let cursor = 0;
  function leaveBaked(node: ResumableBakedNode): boolean {
    cursor++;
    return !node.handlers && node.children.every(leaveBaked);
  }

  function matchChildren(children: ResumablePlanNode[], baked: ResumableBakedNode[]): boolean {
    const nodes = expandFragments(children);
    // Only a contiguous run of independent slots has a unique variable-width range.
    // Fixed siblings on either side account for exactly one direct child apiece.
    let first = -1;
    let last = -1;
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      if (node.kind !== 'slot' || !independent(node.slot)) continue;
      if (first < 0) first = i;
      else if (last !== i - 1) return false;
      last = i;
    }
    if (first < 0 && nodes.length !== baked.length) return false;
    if (first >= 0 && nodes.some((n, i) => n.kind === 'slot' && (i < first || i > last))) return false;
    let j = 0;
    for (let i = 0; i < nodes.length; i++) {
      if (i === first) {
        const end = baked.length - (nodes.length - last - 1);
        if (end < j) return false;
        while (j < end) if (!leaveBaked(baked[j++])) return false;
        i = last;
        continue;
      }
      const node = nodes[i];
      const actual = baked[j++];
      if (!actual) return false;
      const bakedIdx = cursor++;
      if (node.kind === 'host') {
        if (!matchHost(node, actual, bakedIdx)) return false;
      } else if ((node.kind === 'text' || node.kind === 'slot') && actual.kind === TAG_ID.Text) {
        if (node.kind === 'slot') propBindings.push({ bakedIdx, prop: 'text', slotIdx: node.slot });
      } else {
        return false;
      }
    }
    return j === baked.length;
  }

  function matchHost(node: ResumablePlanNode, actual: ResumableBakedNode, bakedIdx: number): boolean {
    try {
      const { tag, customTypeId } = resolveSignalTag(node.type, node.props);
      if (actual.kind !== tag || (actual.customTypeId ?? 0) !== customTypeId) return false;
    } catch {
      // Unknown or invalid custom tags cannot be adopted from a snapshot.
      return false;
    }
    for (const [key, slotIdx] of node.bindings ?? []) {
      if (key === 'onClick' || key === 'onPress') {
        if (!(actual.handlers & HANDLER_PRESS)) return false;
        eventBindings.push({ bakedIdx, slotIdx });
      } else if (key === 'class' || key === 'className') {
        propBindings.push({ bakedIdx, prop: 'className', slotIdx });
      } else if (!independent(slotIdx)) {
        return false;
      }
    }

    // The host may collapse a single text child onto the element itself.
    const children = node.children ?? [];
    if (children.length === 1 && !actual.children.length && (actual.kind === TAG_ID.Text || actual.text !== '')) {
      const only = children[0];
      if (only.kind === 'text') return true;
      if (only.kind === 'slot') {
        propBindings.push({ bakedIdx, prop: 'text', slotIdx: only.slot });
        return true;
      }
    }
    return matchChildren(children, actual.children);
  }

  let parent = root;
  if (routed) {
    // ScreenStack's viewport and single launch page are part of the frame.
    for (let i = 0; i < 2; i++) {
      if (parent.children.length !== 1) return null;
      parent = parent.children[0];
      if (parent.kind !== TAG_ID.View || parent.handlers) return null;
      cursor++;
    }
  }
  if (!matchChildren([plan], parent.children) || !eventBindings.length) return null;
  return { eventBindings, propBindings };
}
