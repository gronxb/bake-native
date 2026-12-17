// Biometrics on the web: direct local-only biometric verification without a WebAuthn ceremony is
// unavailable in browsers, so availability checks honestly return false / [].
// Spec: Biometrics.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { BiometricPromptOptions, Biometrics, BiometryType } from './Biometrics.native';

function failure(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

const web: Biometrics = {
  async isAvailable() {
    return false;
  },
  async isEnrolled() {
    return false;
  },
  async supportedTypes(): Promise<BiometryType[]> {
    return [];
  },
  async authenticate(options: BiometricPromptOptions) {
    if (typeof options?.promptMessage !== 'string' || options.promptMessage.trim().length === 0) {
      throw failure('E_ARGUMENT', 'Biometrics.authenticate: promptMessage must not be empty');
    }
    return {
      success: false,
      code: 'unavailable',
      error: 'Direct local biometric authentication is not available on web; use WebAuthn credentials instead.',
    };
  },
};

registerWebModule('Biometrics', web);
