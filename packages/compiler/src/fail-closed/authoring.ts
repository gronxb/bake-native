import selectorParser from 'postcss-selector-parser';
import { checkElement, SUPPORT } from './support.ts';

interface AuthoringIssue {
  id: string;
  subject: string;
  message: string;
}

const tags = new Set<string>(SUPPORT.elements.authoring);

/** Validate shared markup before a renderer introduces its private host tags. */
export function authoringIssue(tag: string, inSvg: boolean): AuthoringIssue | undefined {
  if (inSvg && tag === 'text') return { id: 'element-text', subject: tag, message: 'Use <svg-text> inside <svg>.' };
  const svgChild = tag === 'svg-text' || SUPPORT.elements.supported[tag]?.svg;
  if (inSvg && svgChild) return;
  if (!inSvg && tags.has(tag)) return;
  if (svgChild) {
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

/** The error a renderer throws for `issue` at `start`. The build reports its rule and position. */
export function authoringError(issue: AuthoringIssue, file: string, code: string, start: number): Error {
  const before = code.slice(0, start);
  const line = before.split('\n').length;
  return Object.assign(new Error(`${file}:${line}: ${issue.message}`), {
    rule: issue.id,
    subject: issue.subject,
    loc: { file, line, column: start - before.lastIndexOf('\n') - 1 },
  });
}

export function checkPrimitiveSelectors(css: string, file: string, postcss: () => any) {
  postcss()
    .parse(css, { from: file })
    .walkRules((rule: any) => {
      if (rule.parent.type === 'atrule' && rule.parent.name.endsWith('keyframes')) return;
      selectorParser((selectors) => {
        selectors.walkTags((node) => {
          if (tags.has(node.value)) {
            throw new Error(`${file}:${rule.source.start.line}: ${node.value} is a primitive, use a class selector.`);
          }
        });
      }).processSync(rule.selector);
    });
}
