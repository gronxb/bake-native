import { isDesktop } from './platform.ts';

/**
 * The tests that use something of the person at the computer. A simulator, an emulator and a headless browser have
 * their own; the macOS and Windows hosts and a browser with a window run in the person's own session. There such a
 * test fails before the app starts, so no run, also not a whole `pnpm e2e:macos`, reaches it by accident. It is a
 * failure and no skip: nobody takes a run for complete that left it out. To run the others, name them on the command
 * line.
 *
 * Only a workflow on a hosted runner sets E2E_HOSTED_DESKTOP=1. scenarios.test.ts checks that each title is one test
 * and that the call is its first line.
 */
export const HOSTED_ONLY = {
  clipboard: {
    tests: [
      'Clipboard round-trips text or reports permission/availability gate',
      'Octane System modules copies and reads clipboard text without module errors',
      'React System modules copies and reads clipboard text without module errors',
    ],
    why: 'it replaces what the person has copied',
  },
  keychain: {
    tests: ['SecureStorage keeps a value across a relaunch, in both layouts'],
    why: "it writes and deletes values in the person's keychain or Credential Manager",
  },
  'store review': {
    tests: ['StoreReview settles where it is available and refuses where it is not'],
    why: 'it can open a rating prompt in front of the person',
  },
  'clipboard, keychain and store review': {
    tests: [
      'all 20 first-party modules pass together via Run All',
      'React verifier runs all 20 modules and reports the aggregate',
    ],
    why: 'it calls every module, also the three above',
  },
} as const;

/**
 * Whether the browser of this worker shows its window. A headless Chromium keeps a clipboard of its own, a headed one
 * uses the one of the computer: measured on macOS and Windows with Chromium 159 in the hosted run 51908978937.
 */
const HEADED = 'E2E_BROWSER_HEADED';

/** The engine of a browser target, which tells `hostedOnly` how the browser starts. */
export function notesHeaded<E extends { init: (info: never) => Promise<void> }>(engine: E, env = process.env): E {
  return {
    ...engine,
    init: (info: { headed: boolean } & never) => {
      env[HEADED] = info.headed === false ? '0' : '1';
      return engine.init(info);
    },
  };
}

export function hostedOnly(platform: string, what: keyof typeof HOSTED_ONLY, env = process.env): void {
  if (env.E2E_HOSTED_DESKTOP === '1') return;
  const headed = platform === 'web' && what.includes('clipboard') && env[HEADED] !== '0';
  if (!isDesktop(platform) && !headed) return;
  throw new Error(
    `uses the ${what} of the person at this computer; runs ${headed ? 'headless or ' : ''}hosted only (${HOSTED_ONLY[what].why})`,
  );
}
