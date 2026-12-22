// Virtual TestNode representation over BakeNative's live SignalSession node records.
// Computes ARIA roles, accessible names, textContent, control values, and readable tree dumps.
import { isTextFieldRec } from '../signal/input-props.js';

const HEADING_LEVELS = { h1: 1, h2: 2, h3: 3, h4: 4, h5: 5, h6: 6 };

function getAttrOrProp(rec, name) {
  const props = rec.props;
  if (props && props[name] !== undefined && props[name] !== null) return props[name];
  const fromHandle = rec.handle?.attrs?.get(name);
  if (fromHandle !== undefined) return fromHandle;
  return undefined;
}

/** Compute the implicit ARIA role for a BakeNative/HTML intrinsic tag. */
export function implicitRoleOf(rec) {
  const tag = rec.type;
  const props = rec.props ?? {};
  switch (tag) {
    case 'button':
    case 'Pressable':
    case 'TouchableOpacity':
    case 'TouchableHighlight':
    case 'swiftui-button':
      return 'button';
    case 'a':
      return props.href != null ? 'link' : null;
    case 'h1':
    case 'h2':
    case 'h3':
    case 'h4':
    case 'h5':
    case 'h6':
      return 'heading';
    case 'input': {
      const t = String(props.type ?? 'text').toLowerCase();
      if (t === 'checkbox') return 'checkbox';
      if (t === 'radio') return 'radio';
      if (t === 'range') return 'slider';
      if (t === 'button' || t === 'submit' || t === 'reset') return 'button';
      if (t === 'search') return 'searchbox';
      if (t === 'number') return 'spinbutton';
      return 'textbox';
    }
    case 'textarea':
    case 'TextInput':
    case 'bake-textinput':
      return 'textbox';
    case 'Switch':
    case 'bake-switch':
    case 'swiftui-toggle':
      return 'switch';
    case 'select':
    case 'swiftui-picker':
      return 'combobox';
    case 'option':
      return 'option';
    case 'img':
    case 'Image':
    case 'bake-image':
      return 'img';
    case 'dialog':
    case 'Modal':
    case 'bake-modal':
      return 'dialog';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'header':
      return 'banner';
    case 'footer':
      return 'contentinfo';
    case 'aside':
      return 'complementary';
    case 'form':
      return 'form';
    case 'ul':
    case 'ol':
      return 'list';
    case 'li':
      return 'listitem';
    case 'hr':
      return 'separator';
    case 'progress':
      return 'progressbar';
    case 'table':
      return 'table';
    case 'tr':
      return 'row';
    case 'th':
      return 'columnheader';
    case 'td':
      return 'cell';
    default:
      return null;
  }
}

export function roleOf(rec) {
  const explicit = getAttrOrProp(rec, 'role') ?? getAttrOrProp(rec, 'accessibilityRole');
  if (typeof explicit === 'string' && explicit.trim()) {
    const normalized = explicit.trim().toLowerCase();
    if (normalized === 'header') return 'heading';
    if (normalized === 'image') return 'img';
    if (normalized === 'adjustable') return 'slider';
    return normalized;
  }
  return implicitRoleOf(rec);
}

export function headingLevelOf(rec) {
  const ariaLevel = getAttrOrProp(rec, 'aria-level');
  if (ariaLevel !== undefined && ariaLevel !== '') {
    const n = Number(ariaLevel);
    if (Number.isFinite(n)) return n;
  }
  return HEADING_LEVELS[rec.type] ?? null;
}

export function isHiddenRec(rec) {
  let cur = rec;
  while (cur) {
    if (cur.destroyed || cur.hiddenState) return true;
    const p = cur.props ?? {};
    if (p.hidden === true || p.hidden === 'true') return true;
    if (p['aria-hidden'] === true || p['aria-hidden'] === 'true') return true;
    if (cur.handle?.attrs?.get('aria-hidden') === 'true') return true;
    const style = p.style;
    if (style && typeof style === 'object' && !Array.isArray(style) && style.display === 'none') return true;
    cur = cur.parent;
  }
  return false;
}

export function isDisabledRec(rec) {
  const p = rec.props ?? {};
  if (p.disabled === true || p.disabled === 'true') return true;
  const handleDisabled = rec.handle?.attrs?.get('disabled');
  if (handleDisabled !== undefined) return handleDisabled !== 'false';
  if (p['aria-disabled'] === true || p['aria-disabled'] === 'true') return true;
  if (rec.handle?.attrs?.get('aria-disabled') === 'true') return true;
  if (p.editable === false) return true;
  return false;
}

export function collectSubtreeText(rec) {
  if (!rec || rec.destroyed) return '';
  if (rec.type === '#text') return String(rec.textValue ?? '');
  if (rec.children && rec.children.length > 0) {
    let out = '';
    for (let i = 0; i < rec.children.length; i++) {
      out += collectSubtreeText(rec.children[i]);
    }
    return out;
  }
  if (rec.handle && typeof rec.handle.text === 'string' && rec.handle.text) {
    return rec.handle.text;
  }
  return '';
}

function findById(rootRec, id) {
  if (!rootRec || !id) return null;
  if (rootRec.props?.id === id || rootRec.handle?.attrs?.get('id') === id) return rootRec;
  for (let i = 0; i < (rootRec.children?.length ?? 0); i++) {
    const hit = findById(rootRec.children[i], id);
    if (hit) return hit;
  }
  return null;
}

function findLabelFor(rootRec, targetRec) {
  const targetId = targetRec.props?.id ?? targetRec.handle?.attrs?.get('id');
  if (targetId) {
    let found = null;
    (function walk(node) {
      if (found || !node || node.destroyed) return;
      if (node.type === 'label') {
        const htmlFor = node.props?.htmlFor ?? node.props?.for ?? node.handle?.attrs?.get('for');
        if (htmlFor === targetId) {
          found = node;
          return;
        }
      }
      for (let i = 0; i < (node.children?.length ?? 0); i++) walk(node.children[i]);
    })(rootRec);
    if (found) return found;
  }
  let anc = targetRec.parent;
  while (anc) {
    if (anc.type === 'label') return anc;
    anc = anc.parent;
  }
  return null;
}

export function accessibleNameOf(rec, rootRec) {
  const ariaLabel = getAttrOrProp(rec, 'aria-label') ?? getAttrOrProp(rec, 'accessibilityLabel');
  if (typeof ariaLabel === 'string' && ariaLabel.trim()) return ariaLabel.trim();

  const labelledBy = getAttrOrProp(rec, 'aria-labelledby');
  if (typeof labelledBy === 'string' && labelledBy.trim() && rootRec) {
    const parts = labelledBy
      .trim()
      .split(/\s+/)
      .map((id) => {
        const ref = findById(rootRec, id);
        return ref ? collectSubtreeText(ref).trim() : '';
      })
      .filter(Boolean);
    if (parts.length) return parts.join(' ');
  }

  if (rootRec) {
    const label = findLabelFor(rootRec, rec);
    if (label && label !== rec) {
      const labelText = collectSubtreeText(label).trim();
      if (labelText) return labelText;
    }
  }

  if (rec.type === 'img' || rec.type === 'Image' || rec.type === 'bake-image') {
    const alt = getAttrOrProp(rec, 'alt');
    if (typeof alt === 'string' && alt.trim()) return alt.trim();
  }

  if (rec.type === 'input') {
    const t = String(rec.props?.type ?? 'text').toLowerCase();
    if (t === 'button' || t === 'submit' || t === 'reset') {
      const val = currentValueOf(rec);
      if (val) return val;
    }
  }

  const text = collectSubtreeText(rec).trim();
  if (text) return text;

  const title = getAttrOrProp(rec, 'title') ?? getAttrOrProp(rec, 'placeholder');
  if (typeof title === 'string' && title.trim()) return title.trim();

  return '';
}

export function currentValueOf(rec) {
  if (rec.type === 'select' || rec.type === 'swiftui-picker') {
    if (rec.props?.value !== undefined && rec.props?.value !== null) return String(rec.props.value);
    if (rec.handle?.attrs?.has('value')) return String(rec.handle.attrs.get('value'));
    return '';
  }
  if (isTextFieldRec(rec) || rec.type === 'input' || rec.type === 'textarea') {
    if (rec.handle?.attrs?.has('value')) return String(rec.handle.attrs.get('value'));
    if (rec.props?.value !== undefined && rec.props?.value !== null) return String(rec.props.value);
    if (rec.props?.defaultValue !== undefined && rec.props?.defaultValue !== null) {
      return String(rec.props.defaultValue);
    }
    return '';
  }
  return rec.props?.value != null ? String(rec.props.value) : '';
}

export function currentCheckedOf(rec) {
  if (typeof rec.props?.checked === 'boolean') return rec.props.checked;
  if (
    typeof rec.props?.value === 'boolean' &&
    (rec.type === 'Switch' || rec.type === 'bake-switch' || rec.type === 'swiftui-toggle')
  ) {
    return rec.props.value;
  }
  const handleChecked = rec.handle?.attrs?.get('checked');
  if (handleChecked === 'true') return true;
  if (handleChecked === 'false') return false;
  const ariaChecked = getAttrOrProp(rec, 'aria-checked');
  if (ariaChecked === 'true' || ariaChecked === true) return true;
  if (ariaChecked === 'false' || ariaChecked === false) return false;
  if (ariaChecked === 'mixed') return 'mixed';
  if (typeof rec.props?.defaultChecked === 'boolean') return rec.props.defaultChecked;
  return undefined;
}

export function wrapTestNode(rec, context) {
  if (!rec) return null;
  let cached = context.nodeCache.get(rec);
  if (cached) return cached;

  const node = {
    get _rec() {
      return rec;
    },
    get _context() {
      return context;
    },
    get id() {
      return rec.id;
    },
    get key() {
      return rec.key;
    },
    get tag() {
      return rec.type;
    },
    get type() {
      return rec.type;
    },
    get props() {
      return rec.props ?? {};
    },
    get attrs() {
      const out = Object.create(null);
      if (rec.handle?.attrs) {
        for (const [k, v] of rec.handle.attrs.entries()) out[k] = v;
      }
      return out;
    },
    get className() {
      return rec.handle?.className ?? rec.props?.className ?? '';
    },
    get style() {
      return rec.props?.style ?? null;
    },
    get textContent() {
      return collectSubtreeText(rec);
    },
    get value() {
      return currentValueOf(rec);
    },
    get checked() {
      return currentCheckedOf(rec);
    },
    get disabled() {
      return isDisabledRec(rec);
    },
    get hidden() {
      return isHiddenRec(rec);
    },
    get focused() {
      return context.session.activeElementId === rec.id;
    },
    get role() {
      return roleOf(rec);
    },
    get accessibleName() {
      return accessibleNameOf(rec, context.session.rootRec);
    },
    get testId() {
      const v = getAttrOrProp(rec, 'data-testid') ?? getAttrOrProp(rec, 'testID');
      return v != null ? String(v) : null;
    },
    get parent() {
      if (!rec.parent || rec.parent === context.session.rootRec) return null;
      return wrapTestNode(rec.parent, context);
    },
    get children() {
      return (rec.children ?? [])
        .filter((c) => !c.destroyed && c.type !== '#text')
        .map((c) => wrapTestNode(c, context));
    },
    getAttribute(name) {
      const val = getAttrOrProp(rec, name);
      return val === undefined || val === null ? null : String(val);
    },
    toPrettyString() {
      return formatNodeTree(rec, 0);
    },
  };

  context.nodeCache.set(rec, node);
  return node;
}

/** Pretty-print a virtual BakeNative node subtree (used in `debug()` and query failure messages). */
export function formatNodeTree(rec, depth = 0) {
  if (!rec || rec.destroyed) return '';
  const pad = '  '.repeat(depth);
  if (rec.type === '#text') {
    const text = String(rec.textValue ?? '');
    return text ? `${pad}${JSON.stringify(text)}` : '';
  }

  const attrs = [];
  const p = rec.props ?? {};
  const testId = getAttrOrProp(rec, 'data-testid') ?? getAttrOrProp(rec, 'testID');
  if (testId) attrs.push(`data-testid=${JSON.stringify(String(testId))}`);
  const role = getAttrOrProp(rec, 'role') ?? getAttrOrProp(rec, 'accessibilityRole');
  if (role) attrs.push(`role=${JSON.stringify(String(role))}`);
  const ariaLabel = getAttrOrProp(rec, 'aria-label') ?? getAttrOrProp(rec, 'accessibilityLabel');
  if (ariaLabel) attrs.push(`aria-label=${JSON.stringify(String(ariaLabel))}`);
  if (p.id) attrs.push(`id=${JSON.stringify(String(p.id))}`);
  if (p.type && rec.type === 'input') attrs.push(`type=${JSON.stringify(String(p.type))}`);
  if (p.placeholder) attrs.push(`placeholder=${JSON.stringify(String(p.placeholder))}`);
  if (isDisabledRec(rec)) attrs.push('disabled');
  const checked = currentCheckedOf(rec);
  if (checked === true) attrs.push('checked');
  const val = currentValueOf(rec);
  if (val && (rec.type === 'input' || rec.type === 'textarea' || rec.type === 'select' || isTextFieldRec(rec))) {
    attrs.push(`value=${JSON.stringify(val)}`);
  }

  const attrStr = attrs.length ? ' ' + attrs.join(' ') : '';
  const childLines = (rec.children ?? [])
    .filter((c) => !c.destroyed)
    .map((c) => formatNodeTree(c, depth + 1))
    .filter(Boolean);

  if (childLines.length === 0) {
    const ownText = rec.handle?.text;
    if (ownText) return `${pad}<${rec.type}${attrStr}>${ownText}</${rec.type}>`;
    return `${pad}<${rec.type}${attrStr} />`;
  }
  return `${pad}<${rec.type}${attrStr}>\n${childLines.join('\n')}\n${pad}</${rec.type}>`;
}
