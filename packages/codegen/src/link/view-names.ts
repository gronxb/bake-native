// A custom view is found on its host by a number made from its name (`customViewTypeId`), so two
// views of one app need different names and different numbers. Pure: callers pass the views.
import { customViewTypeId } from '@bake-native/core';

export interface NamedSpec {
  /** Folder under native/. */
  name: string;
  /** Name the spec declares. */
  module: string;
}

/** Views every host has. An app view of the same name replaces one. */
const BUILTIN_VIEWS = ['CameraView', 'WebView'];

const specFile = (spec: NamedSpec) => `native/${spec.name}/${spec.module}.native.ts`;

/** One message per name that several folders declare. */
export function sameNameIssues(specs: readonly NamedSpec[]): string[] {
  const byName = new Map<string, NamedSpec[]>();
  for (const spec of specs) byName.set(spec.module, [...(byName.get(spec.module) ?? []), spec]);
  return [...byName]
    .filter(([, same]) => same.length > 1)
    .map(([name, same]) => `${same.map(specFile).join(' and ')} both declare ${name}. Rename one of them.`);
}

/** One message per pair of differently named views with the same type number. */
export function sharedTypeIdIssues(views: readonly NamedSpec[]): string[] {
  const issues: string[] = [];
  const byId = new Map<number, { module: string; text: string }>(
    BUILTIN_VIEWS.map((module) => [customViewTypeId(module), { module, text: `the built-in view ${module}` }]),
  );
  for (const view of [...views].sort((a, b) => (a.module < b.module ? -1 : a.module > b.module ? 1 : 0))) {
    const id = customViewTypeId(view.module);
    const text = `${view.module} (${specFile(view)})`;
    const previous = byId.get(id);
    if (!previous || previous.module === view.module) byId.set(id, { module: view.module, text });
    else if (previous.text.startsWith('the built-in'))
      issues.push(`${text} and ${previous.text} share type number ${id}. Rename ${view.module}.`);
    else issues.push(`${previous.text} and ${text} share type number ${id}. Rename one of them.`);
  }
  return issues;
}
