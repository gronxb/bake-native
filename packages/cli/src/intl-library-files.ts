import { join } from 'node:path';
import type { RegistrationOptions } from '@bake-native/codegen';
import { cliRoot } from './package-root.ts';
import type { AndroidPackageIdentity } from './third-party.ts';

/** What an app's own Intl library is compiled with: BakeNative's wrapper, and the JSI of the host's Hermes. */
export const intlLibraryFiles: NonNullable<RegistrationOptions['intlLibrary']> = {
  include: [join(cliRoot, 'native/intl'), join(cliRoot, 'vendor/jsi')],
  source: join(cliRoot, 'vendor/jsi/jsi/jsi.cpp'),
};

/** All that a feature's library exports: the installer, and the JSI version that the host compares before it calls it. */
export const INTL_EXPORTS = ['bake_app_install_intl', 'bake_app_intl_jsi'];

/** `libcheckout_intl.so`: the only form of name that the runtime's loader opens (native/jsi/bake_intl_accept.h). */
export const intlLibraryName = ({ soPrefix }: Pick<AndroidPackageIdentity, 'soPrefix'>): string =>
  `${soPrefix}_intl.so`;
