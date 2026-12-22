/**
 * Pure pre-tap occlusion verification for macOS real-input delivery.
 *
 * Before posting a real NSEvent click on a located element, the driver queries
 * `AXUIElementCopyElementAtPosition` at the target screen point and collects the
 * hit element plus its `AXParent` chain. This module verifies that the hit element
 * IS the target element or a descendant of it — and produces a diagnostic naming
 * the covering element when something occludes it.
 */
import { type Point, type Rect, rectClose } from './coordinates.ts';

export interface AxElementInfo {
  readonly role?: string;
  readonly subrole?: string;
  readonly identifier?: string;
  readonly title?: string;
  readonly description?: string;
  readonly value?: string;
  /** Window-local top-down frame (already offset by the window's CGWindowBounds origin). */
  readonly frame?: Rect;
}

export interface HitTestResult {
  readonly ownerPid: number;
  readonly appPid: number;
  readonly ownerAppName?: string;
  /** Hit element at index 0, followed by its AXParent chain up to AXWindow. */
  readonly chain: readonly AxElementInfo[];
}

export interface TargetDescriptor {
  readonly id?: string;
  readonly role?: string;
  readonly name?: string;
  readonly text?: string;
  readonly testId?: string;
  readonly rect?: Rect;
}

export type OcclusionCheck =
  | { readonly occluded: false; readonly matchedAtDepth: number }
  | { readonly occluded: true; readonly coveringElement: string; readonly message: string };

const SUBROLE_TO_ARIA: Readonly<Record<string, readonly string[]>> = {
  AXSwitch: ['switch'],
  AXSearchField: ['search', 'searchbox', 'textbox'],
  AXDialog: ['dialog', 'alertdialog'],
  AXTabButton: ['tab'],
  AXTabPanel: ['tabpanel'],
  AXLandmarkNavigation: ['navigation'],
  AXLandmarkMain: ['main'],
  AXLandmarkBanner: ['banner'],
  AXLandmarkContentInfo: ['contentinfo'],
  AXLandmarkRegion: ['region'],
  AXLandmarkComplementary: ['complementary'],
  AXLandmarkSearch: ['search'],
  AXLandmarkForm: ['form'],
  AXDocumentArticle: ['article'],
  AXDocumentNote: ['note'],
  AXApplicationStatus: ['status'],
  AXApplicationAlert: ['alert'],
  AXApplicationLog: ['log'],
  AXUserInterfaceTooltip: ['tooltip'],
};

const ROLE_TO_ARIA: Readonly<Record<string, readonly string[]>> = {
  AXButton: ['button'],
  AXLink: ['link'],
  AXStaticText: ['text', 'option'],
  AXHeading: ['heading'],
  AXImage: ['image', 'img'],
  AXTextField: ['textbox', 'search', 'searchbox'],
  AXTextArea: ['textbox'],
  AXCheckBox: ['checkbox', 'switch'],
  AXRadioButton: ['radio', 'tab'],
  AXRadioGroup: ['radiogroup'],
  AXSlider: ['slider'],
  AXIncrementor: ['spinbutton'],
  AXPopUpButton: ['combobox'],
  AXComboBox: ['combobox'],
  AXDateField: ['date', 'time', 'datetime'],
  AXColorWell: ['color'],
  AXProgressIndicator: ['progressbar'],
  AXLevelIndicator: ['meter'],
  AXList: ['list', 'listbox'],
  AXTabGroup: ['tablist'],
  AXMenu: ['menu'],
  AXMenuBar: ['menubar'],
  AXMenuItem: ['menuitem', 'menuitemcheckbox', 'menuitemradio'],
  AXToolbar: ['toolbar'],
  AXTable: ['table', 'grid'],
  AXRow: ['row'],
  AXCell: ['cell', 'gridcell', 'columnheader'],
  AXSplitter: ['separator'],
  AXGroup: ['group', 'listitem', 'dialog', 'alertdialog', 'region', 'generic'],
  AXScrollArea: ['group', 'region'],
  AXWindow: ['window'],
  AXSheet: ['dialog'],
  AXPopover: ['dialog'],
};

/** Returns all compatible ARIA role names for a macOS AXRole + AXSubrole pair. */
export function axRolesToAria(role?: string, subrole?: string): readonly string[] {
  if (subrole && SUBROLE_TO_ARIA[subrole]) {
    const base = role && ROLE_TO_ARIA[role] ? ROLE_TO_ARIA[role] : [];
    return [...new Set([...SUBROLE_TO_ARIA[subrole], ...base])];
  }
  if (role && ROLE_TO_ARIA[role]) return ROLE_TO_ARIA[role];
  if (role) return [role.replace(/^AX/, '').toLowerCase()];
  return [];
}

function normalizeLabel(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function axLabels(ax: AxElementInfo): string[] {
  const values = [ax.title, ax.description, ax.value].map(normalizeLabel).filter((v): v is string => v !== undefined);
  return [...new Set(values)];
}

/** Formats an AX element concisely for occlusion failure diagnostics. */
export function describeAxElement(ax: AxElementInfo | undefined): string {
  if (!ax) return 'unknown element';
  const role = ax.subrole ? `${ax.role ?? 'AXUnknown'}/${ax.subrole}` : (ax.role ?? 'AXUnknown');
  const label = normalizeLabel(ax.title) ?? normalizeLabel(ax.description) ?? normalizeLabel(ax.value);
  const parts = [role];
  if (label) parts.push(JSON.stringify(label));
  if (ax.identifier) parts.push(`testId=${JSON.stringify(ax.identifier)}`);
  if (ax.frame) {
    parts.push(
      `rect=(${Math.round(ax.frame.x)},${Math.round(ax.frame.y)},${Math.round(ax.frame.width)}x${Math.round(ax.frame.height)})`,
    );
  }
  return parts.join(' ');
}

/** Formats a target SemanticNode descriptor concisely for occlusion failure diagnostics. */
export function describeTarget(target: TargetDescriptor): string {
  const parts: string[] = [];
  parts.push(target.role ?? 'element');
  const label = normalizeLabel(target.name) ?? normalizeLabel(target.text);
  if (label) parts.push(JSON.stringify(label));
  if (target.testId) parts.push(`testId=${JSON.stringify(target.testId)}`);
  if (target.id && !label && !target.testId) parts.push(`id=${target.id}`);
  return parts.join(' ');
}

/**
 * Whether an AX element in the hit-test ancestry chain represents `target`.
 */
export function matchesTarget(ax: AxElementInfo, target: TargetDescriptor, tolerancePx = 2.5): boolean {
  if (target.role) {
    const compat = axRolesToAria(ax.role, ax.subrole);
    if (!compat.includes(target.role)) return false;
  }

  if (target.testId) {
    if (ax.identifier !== target.testId) return false;
    if (target.rect && ax.frame && !rectClose(ax.frame, target.rect, tolerancePx)) return false;
    return true;
  }

  if (target.rect && ax.frame && !rectClose(ax.frame, target.rect, tolerancePx)) {
    return false;
  }

  const expected = [target.name, target.text].map(normalizeLabel).filter((v): v is string => v !== undefined);
  const actual = axLabels(ax);

  if (expected.length > 0) {
    if (actual.length > 0) {
      return expected.some((exp) => actual.includes(exp));
    }
    // Container roles (row/cell/listitem/group) can get synthesized text from children in @e2e-dev/desktop
    // while carrying no direct AXTitle/AXDescription on the container element itself.
    if (target.name !== undefined) return false;
    return target.rect !== undefined && ax.frame !== undefined;
  }

  return target.rect !== undefined && ax.frame !== undefined;
}

/**
 * Verifies that the AX hit-test result at `point` landed on `target` or one of its descendants.
 * Fails loudly naming the covering element (or covering app) if anything occludes `target`.
 */
export function checkTapOcclusion(
  hit: HitTestResult,
  target: TargetDescriptor,
  point: Point,
  tolerancePx = 2.5,
): OcclusionCheck {
  const targetLabel = describeTarget(target);
  const where = `(${point.x.toFixed(1)}, ${point.y.toFixed(1)})`;

  if (hit.ownerPid !== hit.appPid) {
    const owner = hit.ownerAppName ? `${hit.ownerAppName} (pid ${hit.ownerPid})` : `pid ${hit.ownerPid}`;
    const top = hit.chain[0] ? ` (${describeAxElement(hit.chain[0])})` : '';
    const coveringElement = `${owner}${top}`;
    return {
      occluded: true,
      coveringElement,
      message: `Tap on ${targetLabel} at ${where} blocked: point is covered by another application ${coveringElement}`,
    };
  }

  if (hit.chain.length === 0) {
    const coveringElement = 'no accessibility element';
    return {
      occluded: true,
      coveringElement,
      message: `Tap on ${targetLabel} at ${where} blocked: hit test returned no element at that point`,
    };
  }

  for (let depth = 0; depth < hit.chain.length; depth += 1) {
    if (matchesTarget(hit.chain[depth], target, tolerancePx)) {
      return { occluded: false, matchedAtDepth: depth };
    }
  }

  const coveringElement = describeAxElement(hit.chain[0]);
  return {
    occluded: true,
    coveringElement,
    message: `Tap on ${targetLabel} at ${where} blocked: point is covered by ${coveringElement}`,
  };
}
