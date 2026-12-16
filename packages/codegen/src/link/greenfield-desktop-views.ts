import { classify, desktopViewDefinition } from '../registry/files.ts';
import type { AppModuleSource } from './types.ts';

/** GPUI hosts include this file before creating the window. No registry in embedded hosts. */
export function greenfieldDesktopViewFiles(views: readonly AppModuleSource[]) {
  const files: { path: string; text: string }[] = [];
  const entries: string[] = [];
  const imports: string[] = [];
  for (const view of views) {
    const rust = view.files.filter((f) => f.path.endsWith('.rs') && classify(f.path).role === 'impl');
    const entry = rust.find((file) => desktopViewDefinition(file.text));
    if (!entry) {
      if (view.files.some((file) => /\.portable\.tsx?$/.test(file.path))) continue;
      console.warn(`native/${view.name}: no Rust pub fn definition() -> ViewDefinition, skipping desktop registration`);
      continue;
    }
    const dir = `view_${entries.length}`;
    for (const f of rust) files.push({ path: `gpui/${dir}/${f.path}`, text: f.text });
    imports.push(`#[path = ${JSON.stringify(`${dir}/${entry.path}`)}] mod ${dir};`);
    entries.push(`${dir}::definition()`);
  }
  files.push({
    path: 'gpui/views.rs',
    text: `${imports.join('\n')}
fn registry_views() -> Vec<bake_host_gpui::ViewDefinition> {
    vec![${entries.join(', ')}]
}
`,
  });
  return files;
}
