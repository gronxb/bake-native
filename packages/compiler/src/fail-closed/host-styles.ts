import { issue } from '@bake-native/core/host';
import type { PostcssLoader } from '../list-layout.ts';
import { svgCssIssues } from './support.ts';

// Octane registers scoped sheets in the same module as its host plans. Match
// unconditional compound classes only. A conditional selector needs a live tree.
export function hostStyleChecks(sheets: string[], postcss?: PostcssLoader) {
  type Rule = { classes: string[]; prop: string; value: string };
  let rules: Rule[] | undefined;
  function parseRules() {
    const result: Rule[] = [];
    if (!postcss) return result;
    for (const css of sheets) {
      for (const rule of postcss().parse(css).nodes) {
        if (rule.type !== 'rule') continue;
        for (const selector of rule.selectors) {
          if (!/^(?:\.[\w-]+)+$/.test(selector)) continue;
          const classes = selector.slice(1).split('.');
          for (const decl of rule.nodes) {
            if (decl.type === 'decl') result.push({ classes, prop: decl.prop, value: decl.value });
          }
        }
      }
    }
    return result;
  }
  return (tag: string, props: [string, string | null][], inSvg: boolean, inText: boolean) => {
    const nestedText = inText && tag === 'bake-text';
    if (!inSvg && !nestedText) return [];
    const issues = [];
    if (nestedText && props.some(([key, val]) => key === 'dir' && val)) {
      issues.push(
        issue(
          'css-inline-isolate',
          'dir',
          'direction isolation on nested Text',
          null,
          'the nested run cannot isolate its writing direction',
          'set dir on a separate Text block',
        ),
      );
    }
    const cls = props.find(([key]) => key === 'class' || key === 'className')?.[1];
    if (!cls || !sheets.length) return issues;
    const names = new Set(cls.split(/\s+/));
    for (const { classes, prop, value } of (rules ??= parseRules())) {
      if (!classes.every((name) => names.has(name))) continue;
      if (inSvg) issues.push(...svgCssIssues(prop + ': ' + value, tag));
      if (nestedText && /^(margin|padding)(-|$)/.test(prop) && /\d%/.test(value)) {
        issues.push(
          issue(
            'css-inline-percent-edge',
            prop,
            'percentage ' + prop + ' on nested Text',
            null,
            'inline text runs cannot resolve percentage edges',
            'a fixed length or a separate View',
          ),
        );
      }
    }
    return issues;
  };
}
