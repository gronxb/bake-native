// The probe's `uia-tree` (the window's UI Automation control view) as an observation.
import { OBSERVED_NAME_LIMIT, OBSERVED_TEXT_LIMIT } from '@e2e-dev/core/engine';
import { type Rect, type Size, viewportFrame } from './geometry.ts';
import { joinPieces, type Piece, pieceOf } from './text-runs.ts';

/** The id of the observation root: the window, the same across observations and launches. */
export const ROOT_ID = 'root';

/** ARIA's name for a ControlType, for a node whose provider gives no AriaRole. */
const CONTROL_ROLES: Record<string, string> = {
  Button: 'button',
  CheckBox: 'checkbox',
  ComboBox: 'combobox',
  Edit: 'textbox',
  Group: 'group',
  Hyperlink: 'link',
  Image: 'image',
  List: 'list',
  ListItem: 'listitem',
  Menu: 'menu',
  MenuItem: 'menuitem',
  ProgressBar: 'progressbar',
  RadioButton: 'radio',
  Separator: 'separator',
  Slider: 'slider',
  Spinner: 'spinbutton',
  Tab: 'tablist',
  TabItem: 'tab',
  Table: 'table',
  Text: 'text',
  ToolBar: 'toolbar',
  ToolTip: 'tooltip',
};
/** AriaRole values the contract spells otherwise; `generic` is no role. */
const ARIA_ROLES: Record<string, string | undefined> = { img: 'image', generic: undefined, none: undefined };
/** Roles whose checked state is theirs: a toggle that is off is `checked: false`. */
const CHECKABLE = new Set(['checkbox', 'switch', 'radio', 'menuitemcheckbox', 'menuitemradio']);
/** Roles that hold a value a person edits. */
const EDITABLE = new Set(['textbox', 'searchbox']);
/** Roles named by a label, which is not text they show: only text inside them is. */
const LABELLED = new Set([
  ...EDITABLE,
  'combobox',
  'slider',
  'spinbutton',
  'progressbar',
  'checkbox',
  'switch',
  'radio',
]);

/** What an action needs to reach a node of one observation again. */
export interface Binding {
  id: string;
  /** Control view child indexes from the window's element: how the probe finds the node again. */
  path: number[];
  /** The UI Automation runtime id the node had; the probe answers `stale` when it changed. */
  rid?: number[];
  parent?: string;
  role?: string;
  patterns: string[];
  /** The node's box in the viewport. */
  rect?: Rect;
  disabled: boolean;
  focused: boolean;
  focusable: boolean;
  readonly: boolean;
  /** The number a RangeValue pattern reads. */
  range?: number;
}

export interface TreeOptions {
  /** The revision of every ref. */
  revision?: string;
  /** Names and text uncut, as a locate reads them; an observation cuts them. */
  whole?: boolean;
  /** The window's client area: the viewport is the part of it the window's element covers. */
  client?: Size;
}

function roleOf(n: any): string | undefined {
  if (n.aria) return n.aria in ARIA_ROLES ? ARIA_ROLES[n.aria] : n.aria;
  return CONTROL_ROLES[n.type];
}

function shown(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

/**
 * The probe's `uia-tree` as an observation: the SemanticNode tree and, by node id, what an action
 * needs to reach the node again. A node's id is its UI Automation runtime id, which it keeps for
 * as long as it lives; the window is `root` and its system title bar is left out.
 *
 * The viewport is the box of the window's element inside the client area, and every box is
 * measured from its top left. `frame` is that box in client DIPs, which is what the probe's
 * pointer and capture commands take.
 */
export function uiaToSemantic(uia: any, { revision = '', whole = false, client }: TreeOptions = {}) {
  const bindings = new Map<string, Binding>();
  const limits = whole ? {} : { name: OBSERVED_NAME_LIMIT, text: OBSERVED_TEXT_LIMIT };
  const cut = (value: string | undefined, limit: number | undefined) =>
    value === undefined || limit === undefined ? value : value.slice(0, limit);
  const rootRect: Rect | undefined = uia?.rect;
  const frame = client || rootRect ? viewportFrame(rootRect, client ?? rootRect!) : undefined;
  const inViewport = (rect: Rect | undefined): Rect | undefined =>
    rect && frame ? { x: rect.x - frame.x, y: rect.y - frame.y, width: rect.width, height: rect.height } : rect;

  // Returns the node and the whole text it shows, which its ancestors show too.
  const project = (n: any, path: number[], parent?: string): { node: any; text?: string } => {
    const isRoot = parent === undefined;
    const patterns: string[] = n.patterns ?? [];
    let id = isRoot ? ROOT_ID : n.rid?.length ? n.rid.join('.') : `path:${path.join('.')}`;
    if (bindings.has(id)) id = `${id}@${path.join('.')}`;
    const role = isRoot ? undefined : roleOf(n);
    const name = isRoot ? undefined : shown(n.name);
    const readonly = n.readonly === true || n.disabled === true;
    const rect = isRoot && frame ? { x: 0, y: 0, width: frame.width, height: frame.height } : inViewport(n.rect);
    bindings.set(id, {
      id,
      path,
      ...(n.rid?.length ? { rid: n.rid } : {}),
      ...(isRoot ? {} : { parent }),
      ...(role ? { role } : {}),
      patterns,
      ...(rect ? { rect } : {}),
      disabled: n.disabled === true,
      focused: !isRoot && n.focused === true,
      focusable: n.focusable === true,
      readonly,
      ...(n.range && Number.isFinite(n.range.value) ? { range: n.range.value } : {}),
    });

    const children: any[] = [];
    const inside: Piece[] = [];
    (n.children ?? []).forEach((child: any, index: number) => {
      if (isRoot && child.type === 'TitleBar') return;
      const projected = project(child, [...path, index], id);
      children.push(projected.node);
      const piece = pieceOf(child, projected.node.role, projected.text);
      if (piece) inside.push(piece);
    });
    const text = isRoot ? undefined : (shown(joinPieces(inside)) ?? (role && LABELLED.has(role) ? undefined : name));

    const states: Record<string, boolean> = {};
    if (n.disabled) states.disabled = true;
    if (n.offscreen) states.hidden = true;
    if (!isRoot && n.focused) states.focused = true;
    const toggled = n.toggle === 1 ? true : n.toggle === 0 ? false : undefined;
    if (role && CHECKABLE.has(role)) {
      const checked = toggled ?? (n.toggle === undefined ? n.selected : undefined);
      if (checked !== undefined) states.checked = checked;
    } else {
      if (toggled !== undefined) states.pressed = toggled;
      if (n.selected !== undefined) states.selected = n.selected;
    }
    if (n.expanded !== undefined) states.expanded = n.expanded;
    if (role && EDITABLE.has(role) && patterns.includes('Value')) states.readonly = readonly;

    const value =
      n.value !== undefined && (n.value !== '' || (role && EDITABLE.has(role)))
        ? n.value
        : n.range && Number.isFinite(n.range.value)
          ? String(n.range.value)
          : role && EDITABLE.has(role)
            ? ''
            : undefined;
    // Under the names the other engines use: the accessible name and the developer's identifier.
    // `controlType`, `ariaRole`, `landmark` (the LandmarkType id) and `patterns` are the
    // provider's own, for a test of what the host tells UI Automation.
    const attributes: Record<string, string> = {
      controlType: n.type,
      ...(n.aria ? { ariaRole: n.aria } : {}),
      ...(n.landmark ? { landmark: String(n.landmark) } : {}),
      ...(name !== undefined && name.length <= 1000 ? { label: name } : {}),
      ...(n.id ? { identifier: n.id } : {}),
      ...(n.help ? { hint: n.help } : {}),
      ...(n.live ? { live: n.live } : {}),
      ...(n.required ? { required: 'true' } : {}),
      ...(n.invalid ? { invalid: 'true' } : {}),
      ...(patterns.length ? { patterns: patterns.join(',') } : {}),
      ...(n.range && Number.isFinite(n.range.min) ? { min: String(n.range.min) } : {}),
      ...(n.range && Number.isFinite(n.range.max) ? { max: String(n.range.max) } : {}),
    };
    const node = {
      ref: { id, revision },
      ...(role ? { role } : {}),
      ...(name !== undefined ? { name: cut(name, limits.name) } : {}),
      ...(text !== undefined ? { text: cut(text, limits.text) } : {}),
      ...(value !== undefined ? { value } : {}),
      ...(!isRoot && n.id ? { testId: n.id } : {}),
      ...(Object.keys(states).length ? { states } : {}),
      ...(n.level ? { level: n.level } : {}),
      ...(isRoot ? {} : { attributes }),
      ...(rect ? { rect } : {}),
      ...(children.length ? { children } : {}),
    };
    return { node, ...(text === undefined ? {} : { text }) };
  };

  const root = project(uia, []).node;
  return {
    root,
    bindings,
    ...(frame ? { viewport: { width: frame.width, height: frame.height }, frame } : {}),
  };
}
