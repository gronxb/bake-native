// The capture contract is checked before filtering by visibility, element role or path.
export const requiredFields = ['rect', 'fontSize', 'fontWeight', 'color', 'background', 'lines'] as const;
type NodeFields = Record<string, unknown>;
export interface MeasuredNode {
  path: string;
  tag: string;
  sel?: string;
  rect: number[];
  text?: string;
  ownText?: string;
  color: string;
  background: string;
  fontSize: number;
  fontWeight: number;
  lineHeight?: string;
  lines?: number | null;
  label?: { text: string; lines: number | null };
  fonts?: string[];
}

function invalid(field: string): never {
  throw new Error('Invalid parity measurement: ' + field);
}
export function finite(value: number, field: string) {
  if (!Number.isFinite(value)) invalid(field);
  return value;
}
export function vector(value: unknown, label: string, lengths = [4]) {
  if (!Array.isArray(value) || !lengths.includes(value.length)) invalid(label);
  for (let i = 0; i < value.length; i++) finite(value[i], label + '[' + i + ']');
}
function color(value: unknown, label: string) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{8}$/i.test(value)) invalid(label);
}

export function validateGeometry(tree: { nodes: NodeFields[]; scroll?: unknown; document?: unknown }, side: string) {
  if (!Array.isArray(tree?.nodes)) invalid(side + '.nodes');
  for (const field of ['scroll', 'document'] as const)
    if (tree[field] !== undefined) vector(tree[field], side + '.' + field, [2]);
  for (const node of tree.nodes) {
    const label = side + ' ' + node?.path + '.';
    vector(node?.rect, label + 'rect');
    // Clips and transforms are sparse. UIKit alone supplies the visible box.
    for (const key of ['clip', 'clipRect', 'visibleRect']) if (node[key] != null) vector(node[key], label + key);
    if (node.occluders !== undefined) {
      if (!Array.isArray(node.occluders)) invalid(label + 'occluders');
      for (const rect of node.occluders) vector(rect, label + 'occluders');
    }
    if (node.transform != null) vector(node.transform, label + 'transform', [6, 16]);
  }
}

const FORM_FIELDS = new Set(['textarea', 'input', 'bake-textinput']);
/** A form field whose drawn lines the capture could not count. A DOM range does not see the text a
 *  field draws, so its 0 was never a measurement either. */
export function unmeasuredField(n: { tag?: unknown; text?: unknown; lines?: unknown }) {
  return FORM_FIELDS.has(String(n.tag)) && !!n.text && (n.lines === null || n.lines === 0);
}

export function validateTree(tree: { nodes: NodeFields[] }, side: string) {
  validateGeometry(tree, side);
  for (const n of tree.nodes) {
    const label = side + ' ' + n.path + '.';
    if (typeof n.path !== 'string' || !n.path) invalid(label + 'path');
    if (n.label !== undefined) {
      const value = n.label as NodeFields;
      if (typeof value?.text !== 'string') invalid(label + 'label.text');
      if (value.text === '' ? value.lines !== null : !Number.isInteger(value.lines) || Number(value.lines) < 0)
        invalid(label + 'label.lines');
    }
    for (const key of requiredFields) {
      const v = n[key];
      switch (key) {
        case 'rect':
          break;
        case 'color':
        case 'background':
          color(v, label + key);
          break;
        case 'lines':
          // `null` says "does not apply": only a node without text of its own may say it. A folded
          // control counts in its label, and a form field is "not compared" (see below).
          if (v === null && ((!n.text && !n.ownText) || n.label !== undefined || unmeasuredField(n))) break;
          if (v === undefined && !n.text) break;
          if (!Number.isInteger(v) || Number(v) < 0) invalid(label + key);
          break;
        default:
          if (!Number.isFinite(v)) invalid(label + key);
      }
    }
    for (const key of ['overlays', 'pseudoColors', 'textShadowColors']) {
      const colors = n[key];
      if (colors === undefined) continue;
      if (!Array.isArray(colors)) invalid(label + key);
      colors.forEach((c, i) => color(c, label + key + '[' + i + ']'));
    }
  }
}

// Native fragments share a line iff they belong to the same line box. DOM Range
// exposes only rectangles. Group text fragments (never icons) when their vertical
// overlap exceeds half the smaller height. Use the tallest run as the line's
// representative so a superscript cannot bridge two lines. Ignore reading order.
type Band = readonly [number, number];
export function labelLineCount(fragments: readonly Band[]) {
  const height = ([top, bottom]: Band) => finite(bottom - top, 'label fragment height');
  const lines: Band[] = [];
  for (const band of fragments) if (!(height(band) > 0)) invalid('label fragment height');
  for (const band of [...fragments].sort((a, b) => height(b) - height(a))) {
    if (!lines.some((line) => Math.min(line[1], band[1]) - Math.max(line[0], band[0]) > height(band) / 2))
      lines.push(band);
  }
  return lines.length;
}

// Coverage is independent of the verdict. A missing measurement cannot erase a known difference.
export function cellOutcome(
  structure: { ok: boolean; different?: boolean; notCompared?: string[] },
  otherFailure = false,
) {
  const notCompared = !!structure.notCompared?.length;
  const failed = otherFailure || (structure.different ?? !structure.ok);
  return { passed: !failed && !notCompared, failed, notCompared };
}
