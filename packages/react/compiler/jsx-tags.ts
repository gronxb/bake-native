// What the text of a file already says about the components its JSX uses, so that most files need no parse.

// `<Name`: JSX whose type can be a value. A `<` right after a name opens type arguments, except after a
// keyword.
const TAG = String.raw`(?:(?<![\w$])|(?<=(?<![\w$.])(?:return|default|yield|await|case|else|do|of|in)))<`;
const VALUE_TAG = new RegExp(String.raw`${TAG}([A-Z_$][\w$]*)(?![\w$.])`, 'g');
const MEMBER_TAG = new RegExp(String.raw`${TAG}[A-Za-z_$][\w$]*\.`);

// Here a name binds nothing: in a path, a member, a string, a tag, the text after a tag or a type query,
// or as the inner name of `const Row = memo(function Row`.
const NO_BINDING = /(?:(?<!\*)\/|[.'"`<>]|\btypeof\s+|\b(?:memo|forwardRef)\((?:async\s+)?function\s+)$/;
const DECLARED = /(?:\b(?:function\*?|class)\s+|(?:^|[\n;])\s*import\s[^;'"]*)$/;
const REACT_WRAPPED = /^\s*=\s*(?:memo|forwardRef)\s*[(<]/;
const REACT_IMPORT = /import\s[^;'"]*\{[^}]*\b(?:memo|forwardRef)\b[^}]*\}\s*from\s*['"]react['"]/;

/** `<name.part>`: the text cannot say what a part of an import or an object is. */
export const hasMemberTag = (code: string): boolean => MEMBER_TAG.test(code);

/** The names of the values that this source's JSX takes its types from, without `<name.part>`. */
export const valueTags = (code: string): Set<string> => new Set([...code.matchAll(VALUE_TAG)].map((tag) => tag[1]!));

/**
 * Whether the text alone shows that each of these names is an import, a function, a class, or one of
 * them in React's `memo` or `forwardRef`. A second place that could bind the name makes the answer no,
 * also when it is only a comment: then the file is parsed.
 */
export function namesEveryComponent(code: string, tags: ReadonlySet<string> = valueTags(code)): boolean {
  for (const tag of tags) {
    let declared = false;
    const name = new RegExp(`(?<![\\w$])${tag.replaceAll('$', '\\$')}(?![\\w$])`, 'g');
    for (const { index } of code.matchAll(name)) {
      const before = code.slice(Math.max(0, index - 2000), index);
      if (NO_BINDING.test(before)) continue;
      const wrapped = /\bconst\s+$/.test(before) && REACT_WRAPPED.test(code.slice(index + tag.length, index + 200));
      if (declared || !(DECLARED.test(before) || (wrapped && REACT_IMPORT.test(code)))) return false;
      declared = true;
    }
  }
  return true;
}
