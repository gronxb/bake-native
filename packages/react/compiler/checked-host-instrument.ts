import MagicString from 'magic-string';

export interface CheckedHostEdit {
  method: 'spread' | 'element' | 'clone' | 'jsx' | 'jsx-child';
  node: any;
  tag?: string;
}

export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

/** Returns true if a call or any unwrapped member/call step in its callee uses optional chaining. */
export function isOptionalCall(node: any): boolean {
  if (node?.optional) return true;
  let cur = node?.callee;
  while (cur) {
    if (cur.optional) return true;
    if (cur.type === 'MemberExpression') cur = cur.object;
    else if (cur.type === 'CallExpression') cur = cur.callee;
    else break;
  }
  return false;
}

/** Rewrites checked-host sites in `code` to invoke `checked-host.js` helpers without double evaluation. */
export function instrumentCheckedHost(
  code: string,
  file: string,
  target: string,
  checkedHost: string,
  edits: Iterable<CheckedHostEdit>,
  loc: (file: string, source: string, offset: number) => SourceLocation,
): { code: string; map: any } {
  let checker = '__bakeCheckedHost';
  while (code.includes(checker)) checker += '_';
  const output = new MagicString(code);
  output.prepend(`import * as ${checker} from ${JSON.stringify(checkedHost)};\n`);
  const siteFile = file.replace(/^.*\/node_modules\//, '');
  for (const { method, node, tag } of edits) {
    const at = loc(siteFile, code, node.start);
    const jsx = method.startsWith('jsx');
    const optional = method !== 'spread' && !jsx && isOptionalCall(node);
    const helper = jsx
      ? 'element'
      : method === 'spread'
        ? 'host'
        : method === 'clone'
          ? optional
            ? 'wrapClone'
            : 'clone'
          : optional
            ? 'wrapCreate'
            : 'create';
    const check = `${checker}.${helper}(${JSON.stringify(`${at.file}:${at.line}:${at.column}`)}, ${JSON.stringify(target)}, `;
    if (jsx) {
      // <Type a={b} /> -> element(at, target, <Type a={b} />), in braces where it is a child or an attribute
      const [open, close] = method === 'jsx-child' ? ['{', ')}'] : ['', ')'];
      output.prependRight(node.start, open + check).appendLeft(node.end, close);
    } else if (method === 'spread') {
      // {...props} -> {...host(at, target, tag, props)}
      output.appendLeft(node.start, `${check}${tag}, `).prependRight(node.end, ')');
    } else if (optional) {
      // React?.createElement(Type, props) -> wrapCreate(at, target, React?.createElement)?.(Type, props)
      output.appendLeft(node.callee.start, check).overwrite(node.callee.end, node.arguments[0].start, ')?.(');
    } else {
      // cloneElement(el, props) / createElement(Type, props) -> clone/create(at, target, fn, ...)
      output.appendLeft(node.callee.start, check).overwrite(node.callee.end, node.arguments[0].start, ', ');
    }
  }
  return { code: output.toString(), map: output.generateMap({ hires: true }) };
}
