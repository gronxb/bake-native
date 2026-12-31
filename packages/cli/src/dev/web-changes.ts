// Which modules `bake dev -t web` compiles again after a file came or went. Editing a file needs no answer from here:
// the dev server follows a module to those that import it.
import { existsSync } from 'node:fs';
import type { FindingLedger, ImportLedger, WebDevServerSession } from '@bake-native/bundler-vite';

/** Files of the project's root that decide how every module is compiled or found. */
const PROJECT_CONFIG =
  /^(?:tsconfig\.json|package\.json|bake\.config\.[cm]?[jt]s|bake-modules\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/;

/** Whether `file`, relative to the project's root, needs every module compiled again. */
export function isProjectConfig(file: string | undefined): boolean {
  return file !== undefined && PROJECT_CONFIG.test(file);
}

export interface CompiledApp {
  root: string;
  imports: Pick<ImportLedger, 'changed'> | null;
  ledger: Pick<FindingLedger<unknown>, 'files'> | null;
}

/**
 * The files to compile again once `changed` came or went: those with an import or an `import.meta.glob` that leads
 * to other files now, those with a finding (it may be about a file that was missing), and the app's stylesheets,
 * as a tool such as Tailwind reads the names of the classes in every file.
 */
export async function filesToCompile(
  session: Pick<WebDevServerSession, 'resolveImport' | 'globImporters' | 'stylesheets'>,
  app: CompiledApp,
  changed: readonly string[],
  exists: (file: string) => boolean = existsSync,
): Promise<Set<string>> {
  const out = (await app.imports?.changed(session.resolveImport)) ?? new Set<string>();
  for (const file of changed) for (const importer of await session.globImporters(file, exists(file))) out.add(importer);
  // Asking for the imports may have added a finding.
  for (const file of app.ledger?.files() ?? []) out.add(file);
  const folder = `${app.root.replaceAll('\\', '/')}/`;
  for (const file of session.stylesheets())
    if (file.startsWith(folder) && !file.slice(folder.length).includes('node_modules/')) out.add(file);
  return out;
}
