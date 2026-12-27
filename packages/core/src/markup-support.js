import SUPPORT from './native-support.json' with { type: 'json' };

export function issue(id, subject, what, entry, why, instead) {
  return {
    id,
    subject,
    message: `${what} is not supported${entry?.everyTarget ? '' : ' on native targets'}: ${entry?.why ?? why}. Instead: ${entry?.instead ?? instead} (${id}).`,
  };
}

/** The list's entry of a handler; `onPointerDownCapture` is the capture phase of an event that propagates. */
function listedEvent(h) {
  const { supported } = SUPPORT.events;
  if (supported[h]) return supported[h];
  const base = h.endsWith('Capture') ? supported[h.slice(0, -7)] : undefined;
  return base?.capture ? base : undefined;
}

function eventTargetIssue(h, entry, target) {
  return issue(
    'event-target',
    h,
    `\`${h}\` on ${target}`,
    entry,
    `the ${target} host does not feed the core raw input yet (delivered on ${entry.targets.join(', ')})`,
    'onClick, or branch on import.meta.env.BAKE_TARGET',
  );
}

/** The refusal of a handler whose event no native host sends, or undefined. For a component's props: checkElement sees only elements. */
export function unsentEventIssue(h, target) {
  const entry = listedEvent(h);
  if (entry?.why && !entry.targets.includes(target)) return eventTargetIssue(h, entry, target);
}

const OWN_COLORS = 'each platform draws the switch in its own colors';
// The renderers and core have the two props. They stay refused until every host has them.
const NO_PULL_YET = 'not every platform has pull to refresh yet';
const HIDDEN_IN_VIEW = { why: 'it does not pass the attribute on', instead: 'put it in a <View hidden>' };
const HIDDEN_BY_VISIBLE = { why: 'it shows and hides with `visible`', instead: 'set visible to false' };
const UNUSED_PROPS = {
  Modal: { hidden: HIDDEN_BY_VISIBLE },
  Overlay: { hidden: HIDDEN_BY_VISIBLE },
  Chart: { hidden: HIDDEN_IN_VIEW },
  WebView: { hidden: HIDDEN_IN_VIEW },
  KeyboardAwareScrollView: { hidden: HIDDEN_IN_VIEW },
  KeyboardToolbar: { hidden: HIDDEN_IN_VIEW },
  Switch: { trackColor: OWN_COLORS, thumbColor: OWN_COLORS, ios_backgroundColor: OWN_COLORS },
  ActivityIndicator: { hidesWhenStopped: 'a stopped indicator renders nothing' },
  ScrollView: { refreshing: NO_PULL_YET, onRefresh: NO_PULL_YET },
  List: { hidden: HIDDEN_IN_VIEW, refreshing: NO_PULL_YET, onRefresh: NO_PULL_YET },
  Slider: { hidden: HIDDEN_IN_VIEW },
};

/** The refusal of a prop that has no effect on `component`, or undefined. */
export function unusedPropIssue(component, prop) {
  const props = Object.hasOwn(UNUSED_PROPS, component) ? UNUSED_PROPS[component] : undefined;
  if (!props || !Object.hasOwn(props, prop)) return undefined;
  const entry = props[prop];
  const { why, instead } = typeof entry === 'string' ? { why: entry, instead: `remove ${prop}` } : entry;
  return issue('prop-unused', prop, `the prop \`${prop}\` on <${component}>`, { everyTarget: true, why, instead });
}

const SVG_TEXT = SUPPORT.elements.unsupported.text;
const svgTextTags = new Set(['svg-text']); // what <text> in an SVG was called before
for (const [tag, entry] of Object.entries(SUPPORT.elements.unsupported)) {
  if (entry.id === SVG_TEXT.id) svgTextTags.add(tag);
}

/** The refusal of text inside an SVG, or undefined. Text primitives count when the caller saw one in an SVG. */
export function svgTextIssue(tag, isText = false) {
  if (isText || svgTextTags.has(tag)) return issue(SVG_TEXT.id, tag, `<${tag}> inside <svg>`, SVG_TEXT);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
// Comments, CDATA and instructions first, so a tag they only mention is not one.
const XML_TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(?:([\w.-]+):)?([\w.-]+)(?:"[^"]*"|'[^']*'|[^"'>])*>/g;

/** Whether SVG source contains a text element. */
export function svgHasText(xml) {
  for (const [, prefix, tag] of xml.matchAll(XML_TOKEN)) {
    if (!tag || !svgTextTags.has(tag)) continue;
    if (!prefix || new RegExp(`xmlns:${prefix.replaceAll('.', '\\.')}\\s*=\\s*["']${SVG_NS}["']`).test(xml))
      return true;
  }
  return false;
}

/** The SVG source of a `data:image/svg+xml` URI, or undefined. */
export function svgDataSource(uri) {
  const match = /^data:image\/svg\+xml([^,]*),([\s\S]*)$/i.exec(uri);
  if (!match) return undefined;
  try {
    if (!/;\s*base64\s*$/i.test(match[1])) return decodeURIComponent(match[2]);
    return typeof atob === 'function' ? atob(decodeURIComponent(match[2])) : undefined;
  } catch {
    return match[2]; // Not valid percent-encoding: browsers read it as written.
  }
}

/** The error (build) or warning (development) for an SVG image with text in it. */
export function svgImageTextMessage(name) {
  return `the SVG ${name} contains text, and ${SVG_TEXT.why}. Instead: ${SVG_TEXT.instead} (image-svg-text).`;
}

function elementEntry(tag) {
  const supported = SUPPORT.elements.supported;
  if (Object.hasOwn(supported, tag)) return supported[tag];
  for (const [k, v] of Object.entries(supported)) {
    if (!k.endsWith('*') || !tag.startsWith(k.slice(0, -1))) continue;
    if (!v.kinds || v.kinds.includes(tag.slice(k.length - 1))) return v;
  }
  return null;
}

/** The wildcard entry (`swiftui-*`) whose prefix `tag` has but whose `kinds` list lacks it. */
function unlistedKind(tag) {
  return (
    Object.entries(SUPPORT.elements.supported).find(
      ([k, v]) => k.endsWith('*') && v.kinds && tag.startsWith(k.slice(0, -1)),
    )?.[1] ?? null
  );
}

/** Whether checkElement reads the value of attribute `name` on <tag> (a fixed list of values). */
export function valueChecked(tag, name) {
  const attrs = SUPPORT.attributes;
  return !!(elementEntry(tag)?.values?.[name] ?? attrs.values[name] ?? attrs.valueTargets?.[name]);
}

/** props: [[name, value|null]], handlers: ['onClick'] -> issues ({id, subject, message}). */
export function checkElement(tag, props, handlers, target) {
  const svgText = svgTextIssue(tag);
  if (svgText) return [svgText];
  const out = [];
  // A native view (the component `bake native view gen` writes marks <bake-name> with
  // data-bake-view): its props are the spec's; `bake build` checks the view per target (view-<name>).
  if (tag.startsWith('bake-') && props.some(([name]) => name === 'data-bake-view')) return out;
  const entry = elementEntry(tag);
  if (!entry) {
    const unsupported = Object.hasOwn(SUPPORT.elements.unsupported, tag) ? SUPPORT.elements.unsupported[tag] : null;
    const reason = unsupported ?? unlistedKind(tag)?.unknown;
    out.push(
      issue(
        unsupported ? `element-${tag}` : 'element-unknown',
        tag,
        `<${tag}>`,
        reason,
        'native has no such element',
        'a native primitive such as View or Text (see the support list)',
      ),
    );
    return out;
  }
  if (entry.targets && !entry.targets.includes(target)) {
    out.push(
      issue(
        'element-target',
        tag,
        `<${tag}> on ${target}`,
        null,
        `it is drawn only on ${entry.targets.join(', ')}`,
        'branch on import.meta.env.BAKE_TARGET',
      ),
    );
  }
  const attrs = SUPPORT.attributes;
  const any = entry.attributes === '*';
  const own = Array.isArray(entry.attributes) ? entry.attributes : [];
  for (const [name, value] of props) {
    if (any || /^on[A-Z]/.test(name)) continue;
    const known =
      attrs.global.includes(name) ||
      own.includes(name) ||
      (entry.svg && attrs.svg.includes(name)) ||
      attrs.prefixes.some((p) => name.startsWith(p));
    if (!known) {
      const unsupported = attrs.unsupported[name];
      const [id, e] = unsupported
        ? [`attribute-${name}`, unsupported]
        : /^aria-|^aria[A-Z]/.test(name)
          ? ['attribute-aria', attrs['aria-unsupported']]
          : ['attribute-unknown', null];
      out.push(
        issue(
          id,
          name,
          `the attribute \`${name}\` on <${tag}>`,
          e,
          'native ignores it',
          'remove it, or a supported attribute',
        ),
      );
      continue;
    }
    const values = entry.values?.[name] ?? attrs.values[name];
    if (values && typeof value === 'string' && !values.includes(value.toLowerCase())) {
      out.push(
        issue(
          'attribute-value',
          name,
          `\`${name}="${value}"\` on <${tag}>`,
          null,
          `native handles only ${values.join(', ')}`,
          'one of those',
        ),
      );
      continue;
    }
    // A value only some targets handle (`dir="rtl"`).
    const pending = typeof value === 'string' ? attrs.valueTargets?.[name]?.[value.toLowerCase()] : undefined;
    if (pending && !pending.targets.includes(target)) {
      out.push(issue('attribute-value-target', name, `\`${name}="${value}"\` on <${tag}> on ${target}`, pending));
    }
  }
  const ev = SUPPORT.events;
  for (const h of handlers) {
    const supported = listedEvent(h);
    // An adapter's own element is not checked, except for an event no host sends. An app's view names its own events.
    if (any && (tag === 'bake-custom' || !supported?.why)) continue;
    if (supported?.targets && !supported.targets.includes(target)) {
      out.push(eventTargetIssue(h, supported, target));
      continue;
    }
    if (supported && (!supported.elements || supported.elements.includes(tag))) continue;
    const prefix = Object.keys(ev.unsupportedPrefixes)
      .filter((p) => h.startsWith(p))
      .sort((a, b) => b.length - a.length)[0];
    const [id, e] = ev.unsupported[h]
      ? [`event-${h}`, ev.unsupported[h]]
      : prefix
        ? [`event-${prefix}`, ev.unsupportedPrefixes[prefix]]
        : supported
          ? ['event-element', null]
          : ['event-unknown', null];
    const why = supported
      ? `native delivers it only on <${supported.elements.join('>, <')}>`
      : 'native never delivers it';
    out.push(issue(id, h, `\`${h}\` on <${tag}>`, e, why, 'a supported handler (see the support list)'));
  }
  return out;
}
