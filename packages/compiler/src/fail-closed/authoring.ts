import selectorParser from 'postcss-selector-parser';
import { checkElement, SUPPORT } from './support.ts';

const tags = new Set<string>(SUPPORT.elements.authoring);

/** Validate shared markup before a renderer introduces its private host tags. */
export function authoringIssue(tag: string, inSvg: boolean): string | undefined {
  if (inSvg && tag === 'text') return 'Use <svg-text> inside <svg>.';
  const svgChild = tag === 'svg-text' || SUPPORT.elements.supported[tag]?.svg;
  if (inSvg && svgChild) return;
  if (!inSvg && tags.has(tag)) return;
  if (svgChild) return `<${tag}> requires an enclosing <svg> (element-svg-context).`;
  return checkElement(tag, [], [])[0]?.message ?? `<${tag}> is not a public primitive.`;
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
