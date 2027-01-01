import selectorParser from 'postcss-selector-parser';
import { svgTextIssue } from '@bake-native/core/host';
import { checkElement, SUPPORT } from './support.ts';

interface AuthoringIssue {
  id: string;
  subject: string;
  message: string;
}

const tags = new Set<string>(SUPPORT.elements.authoring);

/** Validate shared markup before a renderer introduces its private host tags. */
export function authoringIssue(tag: string, inSvg: boolean): AuthoringIssue | undefined {
  if (!inSvg && tags.has(tag)) return;
  const svgText = svgTextIssue(tag);
  if (svgText) return svgText;
  if (SUPPORT.elements.supported[tag]?.svg) {
    if (inSvg) return;
    const id = 'element-svg-context';
    return { id, subject: tag, message: `<${tag}> requires an enclosing <svg> (${id}).` };
  }
  return (
    checkElement(tag, [], [])[0] ?? {
      id: 'element-unknown',
      subject: tag,
      message: `<${tag}> is not a public primitive (element-unknown).`,
    }
  );
}

/**
 * The error a renderer throws for `issue` at `start`. The build reports its rule and position. `tag`: where the tag
 * starts that the issue is about, null for none. The build leaves out what its later checks find there again.
 */
export function authoringError(
  issue: AuthoringIssue,
  file: string,
  code: string,
  start: number,
  tag: number | null,
): Error {
  const placeOf = (offset: number) => {
    const before = code.slice(0, offset);
    return { line: before.split('\n').length, column: offset - before.lastIndexOf('\n') - 1 };
  };
  const loc = { file, ...placeOf(start) };
  return Object.assign(new Error(`${file}:${loc.line}: ${issue.message}`), {
    rule: issue.id,
    subject: issue.subject,
    loc,
    tag: tag === null ? null : placeOf(tag),
  });
}

/**
 * Refuses a primitive as a selector. `refuse` takes each one, without it the first is thrown. `source` is the text of
 * `file`, which has `css` at `offset`.
 */
export function checkPrimitiveSelectors(
  css: string,
  file: string,
  postcss: () => any,
  refuse?: (error: Error) => void,
  source = css,
  offset = 0,
) {
  postcss()
    .parse(css, { from: file })
    .walkRules((rule: any) => {
      if (rule.parent.type === 'atrule' && rule.parent.name.endsWith('keyframes')) return;
      selectorParser((selectors) => {
        selectors.walkTags((node) => {
          if (tags.has(node.value)) {
            const id = 'css-primitive-selector';
            const message = `${node.value} is a primitive, use a class selector (${id}).`;
            const start = offset + rule.source.start.offset + node.sourceIndex;
            const error = authoringError({ id, subject: node.value, message }, file, source, start, null);
            if (!refuse) throw error;
            refuse(error);
          }
        });
      }).processSync(rule.raws.selector?.raw ?? rule.selector);
    });
}
