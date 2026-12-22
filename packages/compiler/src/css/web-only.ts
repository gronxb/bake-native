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
// `:not(:has(~ x))`). One left with an empty argument goes too.
const SELECTOR_ARGUMENT = /^:(?:is|where|not|matches|-webkit-any)$/i;

/** `selector` without the pseudo-classes and pseudo-elements `allow` names, and the entries used. */
export function withoutPseudos(selector: string, allow: string[]): { text: string; used: string[] } {
  const { text, used } = strip(selector, allow);
  return { text: !text || /^[>+~]/.test(text) ? `*${text}` : text, used };
}

function strip(selector: string, allow: string[]): { text: string; used: string[] } {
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
    if (entry) used.push(entry);
    else if (end > i + name.length && SELECTOR_ARGUMENT.test(name)) {
      const args = splitTop(selector.slice(i + name.length + 1, end - 1), ',');
      const keep: string[] = [];
      for (const arg of args) {
        const inner = strip(arg, allow);
        used.push(...inner.used);
        if (inner.text) keep.push(inner.text);
      }
      if (keep.length) text += `${name}(${keep.join(', ')})`;
    } else text += selector.slice(i, end > 0 ? end : i + name.length);
    i = (end > 0 ? end : i + name.length) - 1;
  }
  return { text: text.trim(), used };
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
  // Stripping an exclusion from :not() can broaden the match. Probe only, then drop the whole selector.
  const clean = probe(candidates.map((i) => `${stripped[i]!.text}{}`));
  const drop = new Set(candidates.filter((_, k) => clean[k]));
  let at = 0,
    changed = false;
  rules.forEach((rule, r) => {
    const keep: string[] = [];
    for (const selector of lists[r]) {
      if (drop.has(at)) for (const entry of new Set(stripped[at]!.used)) dropped.push({ entry, text: selector.trim() });
      else keep.push(selector);
      at++;
    }
    if (keep.length === lists[r].length) return;
    changed = true;
    if (keep.length) rule.selector = keep.join(',');
    else rule.remove();
  });
  return changed;
}
