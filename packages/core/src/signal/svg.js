import { svgTextIssue } from '../markup-support.js';
import { svgLeftOut } from './svg-left-out.js';
import { TEXT_TAG_SET } from './tags.js';

export const SVG_CHILD_TAGS = new Set([
  'g',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'defs',
  'symbol',
  'use',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'title',
  'desc',
]);

function escapeXml(str) {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const SVG_ATTR_MAP = {
  strokeWidth: 'stroke-width',
  strokeLinecap: 'stroke-linecap',
  strokeLinejoin: 'stroke-linejoin',
  strokeDasharray: 'stroke-dasharray',
  strokeDashoffset: 'stroke-dashoffset',
  strokeOpacity: 'stroke-opacity',
  fillOpacity: 'fill-opacity',
  fillRule: 'fill-rule',
  clipRule: 'clip-rule',
  clipPath: 'clip-path',
  stopColor: 'stop-color',
  stopOpacity: 'stop-opacity',
  gradientUnits: 'gradientUnits',
  viewBox: 'viewBox',
  preserveAspectRatio: 'preserveAspectRatio',
};

const VALID_OPACITY_NUM_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?%?$/i;
const CSS_OPACITY_FN_RE = /(?:^|[\s,/(+\-*])(?:env|var|calc|max|min|clamp)\s*\(/i;
const CSS_IMPORTANT_END_RE = /\s*!\s*important\s*$/i;

function toCssPropName(key) {
  if (key.startsWith('--')) return key;
  return key.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
}

function splitCssDecls(input) {
  const parts = [];
  let start = 0;
  let quote = 0;
  let inComment = false;
  let parenDepth = 0;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    if (inComment) {
      if (c === 42 && input.charCodeAt(i + 1) === 47) {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (c === 92) {
        i++;
      } else if (c === quote) {
        quote = 0;
      }
      continue;
    }
    if (c === 47 && input.charCodeAt(i + 1) === 42) {
      inComment = true;
      i++;
    } else if (c === 34 || c === 39) {
      quote = c;
    } else if (c === 40) {
      parenDepth++;
    } else if (c === 41) {
      if (parenDepth > 0) parenDepth--;
    } else if (c === 59 && parenDepth === 0) {
      parts.push(input.slice(start, i));
      start = i + 1;
    }
  }
  if (start < input.length) parts.push(input.slice(start));
  return parts;
}

function findDeclColon(decl) {
  let quote = 0;
  let inComment = false;
  for (let i = 0; i < decl.length; i++) {
    const c = decl.charCodeAt(i);
    if (inComment) {
      if (c === 42 && decl.charCodeAt(i + 1) === 47) {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (c === 92) i++;
      else if (c === quote) quote = 0;
      continue;
    }
    if (c === 47 && decl.charCodeAt(i + 1) === 42) {
      inComment = true;
      i++;
    } else if (c === 34 || c === 39) {
      quote = c;
    } else if (c === 58) {
      return i;
    }
  }
  return -1;
}

function stripCssComments(s) {
  if (!s.includes('/*')) return s;
  let out = '';
  let quote = 0;
  let inComment = false;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (inComment) {
      if (c === 42 && s.charCodeAt(i + 1) === 47) {
        inComment = false;
        i++;
      }
      continue;
    }
    if (quote) {
      if (c === 92 && i + 1 < s.length) {
        out += s[i] + s[i + 1];
        i++;
        continue;
      }
      if (c === quote) quote = 0;
      out += s[i];
      continue;
    }
    if (c === 47 && s.charCodeAt(i + 1) === 42) {
      inComment = true;
      i++;
      continue;
    }
    if (c === 34 || c === 39) quote = c;
    out += s[i];
  }
  return out;
}

export function parseCssStyleObject(cssText) {
  const out = {};
  if (typeof cssText !== 'string') return out;
  const decls = splitCssDecls(cssText);
  for (let i = 0; i < decls.length; i++) {
    const d = decls[i].trim();
    if (!d) continue;
    const colon = findDeclColon(d);
    if (colon <= 0) continue;
    const rawKey = stripCssComments(d.slice(0, colon)).trim();
    const val = stripCssComments(d.slice(colon + 1)).trim();
    if (!rawKey || !val) continue;
    if (rawKey.startsWith('--')) {
      if (rawKey in out) delete out[rawKey];
      out[rawKey] = val;
    } else {
      const camel = rawKey.toLowerCase().replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (camel in out) delete out[camel];
      out[camel] = val;
    }
  }
  return out;
}

function isHostForwardedOpacity(v) {
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'string') return false;
  const raw = v.trim();
  if (!raw) return false;
  if (VALID_OPACITY_NUM_RE.test(raw) || CSS_OPACITY_FN_RE.test(raw)) return true;
  if (CSS_IMPORTANT_END_RE.test(raw)) {
    const inner = stripCssComments(raw.replace(CSS_IMPORTANT_END_RE, '')).trim();
    return Boolean(inner) && (VALID_OPACITY_NUM_RE.test(inner) || CSS_OPACITY_FN_RE.test(inner));
  }
  return false;
}

function collectStyleEntries(rawStyle, out) {
  if (!rawStyle) return;
  if (typeof rawStyle === 'string') {
    const decls = splitCssDecls(rawStyle);
    for (let i = 0; i < decls.length; i++) {
      const d = decls[i].trim();
      if (!d) continue;
      const colon = findDeclColon(d);
      if (colon <= 0) continue;
      const rawKey = stripCssComments(d.slice(0, colon)).trim();
      const val = stripCssComments(d.slice(colon + 1)).trim();
      if (!rawKey || !val) continue;
      const key = rawKey.startsWith('--') ? rawKey : rawKey.toLowerCase();
      out.set(key, val);
    }
    return;
  }
  if (Array.isArray(rawStyle)) {
    for (let i = 0; i < rawStyle.length; i++) {
      collectStyleEntries(rawStyle[i], out);
    }
    return;
  }
  if (typeof rawStyle === 'object') {
    for (const [k, v] of Object.entries(rawStyle)) {
      const key = toCssPropName(k);
      if (v === undefined || v === null || v === '') out.delete(key);
      else out.set(key, v);
    }
  }
}

export function serializeSvgNode(rec, isRoot = false) {
  if (rec.type === '#text') return escapeXml(rec.textValue || '');
  const tag = rec.type === 'Svg' ? 'svg' : rec.type;
  if (tag !== 'svg' && !SVG_CHILD_TAGS.has(tag)) {
    const isText = TEXT_TAG_SET.has(tag);
    if (svgLeftOut(tag, isText)) return '';
    const text = svgTextIssue(tag, isText);
    throw new Error(text?.message ?? 'Unsupported SVG child: ' + tag);
  }
  let out = '<' + tag;
  const props = rec.props || {};
  const classes = props.class ?? props.className;
  if (classes) out += ` class="${escapeXml(classes)}"`;

  let styleEntries = null;
  if (props.style) {
    styleEntries = new Map();
    collectStyleEntries(props.style, styleEntries);
  }
  // The root `<svg>` has a native host view whose inline `style.opacity` is already applied by
  // `properties.js` when valid/forwarded. Omit `opacity` from the root SVG XML so `bake-svg` does
  // not multiply it a second time, and drop any root presentation `opacity` attribute overridden
  // by that inline style.
  const hostOwnsOpacity =
    isRoot &&
    styleEntries !== null &&
    styleEntries.has('opacity') &&
    isHostForwardedOpacity(styleEntries.get('opacity'));

  for (const k in props) {
    if (k === 'children' || k === 'style' || k === 'class' || k === 'className' || k.startsWith('on')) continue;
    if (hostOwnsOpacity && k === 'opacity') continue;
    const v = props[k];
    if (v === undefined || v === null || (v === false && !k.startsWith('data-') && !k.startsWith('aria-'))) continue;
    if (k.charCodeAt(0) === 100 && k === 'data-bake-attrs') {
      if (typeof v === 'object') {
        for (const ek in v) {
          const ev = v[ek];
          if (ev === undefined || ev === null) continue;
          if (!ek.startsWith('data-') && !ek.startsWith('aria-')) continue;
          out += ` ${ek}="${escapeXml(ev === true ? 'true' : ev === false ? 'false' : ev)}"`;
        }
      }
      continue;
    }
    const attrName = SVG_ATTR_MAP[k] || k;
    out += ` ${attrName}="${escapeXml(v === true ? 'true' : v === false ? 'false' : v)}"`;
  }
  if (styleEntries && styleEntries.size > 0) {
    if (hostOwnsOpacity) styleEntries.delete('opacity');
    if (styleEntries.size > 0) {
      let css = '';
      for (const [k, v] of styleEntries) {
        if (css) css += ';';
        css += `${k}:${v}`;
      }
      out += ` style="${escapeXml(css)}"`;
    }
  }
  if (!rec.children.length) return out + '/>';
  out += '>';
  for (let i = 0; i < rec.children.length; i++) {
    out += serializeSvgNode(rec.children[i], false);
  }
  return out + `</${tag}>`;
}

export function flushDirtySvgs(bn, dirtySvgs) {
  if (dirtySvgs.size === 0) return;
  for (const svgRec of dirtySvgs) {
    if (!svgRec.handle || svgRec.destroyed) continue;
    const xml = serializeSvgNode(svgRec, true);
    bn.customPayload(svgRec.handle, xml);
  }
  dirtySvgs.clear();
}
