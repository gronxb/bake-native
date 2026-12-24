import { parseSync, SUPPORT } from '@bake-native/compiler';

// HTML has <input> and <svg> too, so they do not show that a file was written for BakeNative.
const TAGS: string[] = SUPPORT.elements.authoring.filter((tag: string) => tag !== 'input' && tag !== 'svg');
const TAG = new RegExp(`<(?:${TAGS.join('|')})(?![\\w-])`);
// A component can return a piece of an SVG that its caller wraps in <svg>.
const SVG_ATTRIBUTE =
  /^(?:x|y|dx|dy|rotate|fill|stroke|transform|href|xlinkHref|viewBox|preserveAspectRatio|text-?(?:anchor|length)|dominant-?baseline)$/i;

const isSvg = (tag: string) =>
  tag === 'svg' ||
  tag === 'Svg' ||
  (!TAGS.includes(tag) && !!(SUPPORT.elements.supported[tag]?.svg || SUPPORT.elements.unsupported[tag]?.svg));

/** The first tag in `code` that only BakeNative gives a meaning: neither HTML nor part of an SVG. */
export function primitiveTag(code: string, file: string): { tag: string; line: number } | undefined {
  if (!TAG.test(code)) return;
  const { program, errors } = parseSync(file, code, file.endsWith('.tsrx') ? { lang: 'tsrx' } : undefined);
  if (errors.length) return; // The renderer reports syntax errors.
  const find = (node: any, inSvg: boolean): { tag: string; line: number } | undefined => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) {
        const found = find(item, inSvg);
        if (found) return found;
      }
      return;
    }
    const opening = node.type === 'JSXElement' ? node.openingElement : undefined;
    const tag = opening?.name.type === 'JSXIdentifier' ? opening.name.name : undefined;
    if (tag && !inSvg && TAGS.includes(tag)) {
      const drawing = opening.attributes.some((a: any) => a.name && SVG_ATTRIBUTE.test(a.name.name));
      if (!drawing) return { tag, line: code.slice(0, node.start).split('\n').length };
    }
    const within = tag === 'foreignObject' ? false : inSvg || (!!tag && isSvg(tag));
    for (const key in node) {
      if (key === 'parent') continue;
      const found = find(node[key], within);
      if (found) return found;
    }
  };
  return find(program, false);
}

/** `packageName` runs only for a file that has such a tag, and returns nothing for one to leave alone. */
export function missingPeerMessage(
  code: string,
  file: string,
  peer: string,
  packageName: () => string | undefined,
): string | undefined {
  const use = primitiveTag(code, file);
  const name = use && packageName();
  if (!name) return;
  return (
    `${file}:${use.line}: <${use.tag}> is a BakeNative tag, but the package "${name}" does not declare its renderer. ` +
    `Add "${peer}" to the peerDependencies of "${name}".`
  );
}
