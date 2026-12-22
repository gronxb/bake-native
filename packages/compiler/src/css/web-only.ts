// Web-only CSS allowlist filtering: drops selectors/declarations listed in css.webOnly.
import { closing, splitTop } from './utils.ts';

const same = (a: string, b: string): boolean =>
  a.replace(/\(\)$/, '').toLowerCase() === b.replace(/\(\)$/, '').toLowerCase();
const matchesEntry = (entry: string, key: string): boolean =>
  entry.endsWith('*') ? key.toLowerCase().startsWith(entry.slice(0, -1).toLowerCase()) : same(entry, key);

/** The web-only entry that names this declaration: its property, or `property: value`. */
export function declarationEntry(decl: any, allow: string[]): string | undefined {
  const compact = (text: string): string => text.replace(/\s+/g, '').toLowerCase();
  return allow.find((entry) => {
    if (/^[:@]/.test(entry)) return false;
    const colon = entry.indexOf(':');
    if (colon < 0) return entry.toLowerCase() === decl.prop.toLowerCase();
    return (
      entry.slice(0, colon).trim().toLowerCase() === decl.prop.toLowerCase() &&
      compact(entry.slice(colon + 1)) === compact(decl.value)
    );
  });
}

// Pseudo-classes whose argument is a selector list: an entry may sit inside one, as Tailwind's
// `group-has-*` and `has-*` variants write it (`:is(:where(.group):has(> svg) *)`,
// `:not(:has(~ x))`). Only :is() and :where() can keep a subset of their arguments.
const SELECTOR_ARGUMENT = /^:(?:is|where|not|matches|-webkit-any)$/i;
const FORGIVING = /^:(?:is|where)$/i;

/** `selector` without the pseudo-classes and pseudo-elements `allow` names, and the entries used. */
export function withoutPseudos(selector: string, allow: string[]) {
  const { text, used, emitted } = strip(selector, allow);
  return { text: !text || /^[>+~]/.test(text) ? `*${text}` : text, used, emitted };
}

// The probe removes just the named tokens so unrelated errors remain visible. The output
// discards their entire branch, up to the nearest forgiving list or the top-level selector.
function strip(selector: string, allow: string[]): { text: string; used: string[]; emitted: string | null } {
  let emitted: string | null = '';
  let from = 0;
  let text = '',
    brackets = 0;
  const used: string[] = [];
  for (let i = 0; i < selector.length; i++) {
    const c = selector[i];
    if (c === '\\') {
      text += selector.slice(i, i + 2);
      i++;
      continue;
    }
    if (c === '[') brackets++;
    else if (c === ']') brackets--;
    const name = brackets === 0 && c === ':' ? /^::?[\w-]+/.exec(selector.slice(i))?.[0] : null;
    if (!name) {
      text += c;
      continue;
    }
    const end = selector[i + name.length] === '(' ? closing(selector, i + name.length) : i + name.length;
    const entry = end > 0 ? allow.find((e) => e.startsWith(':') && matchesEntry(e, name)) : null;
    if (entry) {
      used.push(entry);
      emitted = null;
    } else if (end > i + name.length && SELECTOR_ARGUMENT.test(name)) {
      const args = splitTop(selector.slice(i + name.length + 1, end - 1), ',');
      const keep: string[] = [];
      const surviving: string[] = [];
      const before = used.length;
      for (const arg of args) {
        const inner = strip(arg, allow);
        used.push(...inner.used);
        if (inner.text) keep.push(inner.text);
        if (inner.emitted?.trim()) surviving.push(inner.emitted);
      }
      if (keep.length) text += `${name}(${keep.join(', ')})`;
      if (emitted !== null && used.length !== before) {
        // Even a nested reduction under :not() could admit previously excluded elements.
        if (!FORGIVING.test(name) || !surviving.length) emitted = null;
        else {
          emitted += selector.slice(from, i) + `${name}(${surviving.join(',').trim()})`;
          from = end;
        }
      }
    } else text += selector.slice(i, end > 0 ? end : i + name.length);
    i = (end > 0 ? end : i + name.length) - 1;
  }
  return { text: text.trim(), used, emitted: emitted === null ? null : emitted + selector.slice(from) };
}

/** Leaves out the selectors the check rejects only for what `allow` names. A rule with no
 *  selector left goes. Returns whether anything changed. */
export function dropSelectors(
  rules: any[],
  allow: string[],
  probe: (lines: string[]) => boolean[],
  dropped: { entry: string; text: string }[],
): boolean {
  const lists = rules.map((rule) => splitTop(rule.selector, ','));
  const all = lists.flat();
  const accepted = probe(all.map((s) => `${s.trim()}{}`));
  const stripped = all.map((s, i) => (accepted[i] ? null : withoutPseudos(s, allow)));
  const candidates = stripped.flatMap((x, i) => (x?.used.length ? [i] : []));
  const clean = probe(candidates.map((i) => `${stripped[i]!.text}{}`));
  const filter = new Set(candidates.filter((_, k) => clean[k]));
  let at = 0,
    changed = false;
  rules.forEach((rule, r) => {
    const keep: string[] = [];
    for (const selector of lists[r]) {
      if (filter.has(at)) {
        const { emitted, used } = stripped[at]!;
        if (emitted !== null) keep.push(emitted);
        for (const entry of new Set(used)) dropped.push({ entry, text: selector.trim() });
      } else keep.push(selector);
      at++;
    }
    const next = keep.join(',');
    if (next === rule.selector) return;
    changed = true;
    if (keep.length) rule.selector = next;
    else rule.remove();
  });
  return changed;
}
