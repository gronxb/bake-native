import { join } from 'node:path';
import type { RegistrationOptions } from '@bake-native/codegen';
import { cliRoot } from './package-root.ts';

/** What an app's own Intl library is compiled with: BakeNative's wrapper, and the JSI of the host's Hermes. */
export const intlLibraryFiles: NonNullable<RegistrationOptions['intlLibrary']> = {
  include: [join(cliRoot, 'native/intl'), join(cliRoot, 'vendor/jsi')],
  source: join(cliRoot, 'vendor/jsi/jsi/jsi.cpp'),
};
