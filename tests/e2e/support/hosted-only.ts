import { isDesktop } from './platform.ts';

/**
 * The tests that use something of the person at the computer. A simulator, an emulator and a browser profile have
 * their own; the macOS and Windows hosts run in the person's own session. There such a test fails before the app
 * starts, so no run, also not a whole `pnpm e2e:macos`, reaches it by accident. It is a failure and no skip: nobody
 * takes a run for complete that left it out. To run the others, name them on the command line.
 *
 * Only a workflow on a hosted runner sets E2E_HOSTED_DESKTOP=1. scenarios.test.ts checks that each title is one test
 * and that the call is its first line.
 */
export const HOSTED_ONLY = {
  clipboard: {
    test: 'Clipboard round-trips text or reports permission/availability gate',
    why: 'it replaces what the person has copied',
  },
  keychain: {
    test: 'SecureStorage keeps a value across a relaunch, in both layouts',
    why: "it writes and deletes values in the person's keychain or Credential Manager",
  },
  'store review': {
    test: 'StoreReview settles where it is available and refuses where it is not',
    why: 'it can open a rating prompt in front of the person',
  },
  'clipboard, keychain and store review': {
    test: 'all 20 first-party modules pass together via Run All',
    why: 'it calls every module, also the three above',
  },
} as const;

export function hostedOnly(platform: string, what: keyof typeof HOSTED_ONLY, env = process.env): void {
  if (!isDesktop(platform) || env.E2E_HOSTED_DESKTOP === '1') return;
  throw new Error(`uses the ${what} of the person at this computer; runs hosted only (${HOSTED_ONLY[what].why})`);
}
