import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { systemDialogs } from '../../support/native-dialogs/dialogs.ts';

// tests/native-dialogs: alert(), confirm() and prompt() show the host's own dialog with the
// message; `await` resumes after it closes with the button pressed (confirm OK: true, Cancel:
// false; prompt OK: the field's text, Cancel: null), and a second alert waits for the first.
// Chromium's blocking dialogs are the reference. What the dialog is on each host, and how a test
// presses its buttons, is support/native-dialogs/dialogs.ts.
test(
  'alert, confirm and prompt resolve with the button pressed and a second alert waits for the first',
  { tags: scenarioTags('native-dialogs'), timeout: 240000 },
  async ({ app, browser, device, platform, screen }: Fixtures) => {
    const dialogs = await systemDialogs({ browser, device, platform, screen });
    await openScenario({ app, device, platform }, 'native-dialogs');
    const tap = (name: string) => () => screen.getByRole('button', name).tap();
    const log: string[] = [];
    const logged = async (...entries: string[]) => {
      log.push(...entries);
      await expect(screen.getByText(`log: ${log.join(' ')}`)).toBeVisible();
    };
    const remove = { kind: 'confirm', message: 'Delete this item?' } as const;
    const name = { kind: 'prompt', message: 'Your name?' } as const;

    await dialogs.answer(tap('Ask'), { ...remove, press: 'ok' });
    await logged('ok');
    await dialogs.answer(tap('Ask'), { ...remove, press: 'cancel' });
    await logged('cancel');
    if (platform === 'android') {
      // Android has one more way out of a dialog: system back, which is Cancel.
      await dialogs.answer(tap('Ask'), { ...remove, press: 'back' });
      await logged('cancel');
    }

    await dialogs.answer(tap('Tell'), { kind: 'alert', message: 'Saved', press: 'ok' });
    await logged('closed');

    // prompt(): OK returns the default left as it is, then the text typed over it; Cancel returns null.
    await dialogs.answer(tap('Prompt'), { ...name, press: 'ok', keeps: 'Ada' });
    await logged('prompt:Ada');
    await dialogs.answer(tap('Prompt'), { ...name, press: 'ok', types: 'Grace' });
    await logged('prompt:Grace');
    await dialogs.answer(tap('Prompt'), { ...name, press: 'cancel' });
    await logged('prompt:null');

    // Two alerts asked at once: the second shows after the first closes.
    await dialogs.answer(
      tap('Queue'),
      { kind: 'alert', message: 'First', press: 'ok' },
      { kind: 'alert', message: 'Second', press: 'ok' },
    );
    await logged('first', 'second');
  },
);

test(
  'useAlert serializes the owning root across sibling disposal',
  { tags: scenarioTags('native-dialogs') },
  async ({ app, browser, device, platform, screen }: Fixtures) => {
    const dialogs = await systemDialogs({ browser, device, platform, screen });
    await openScenario({ app, device, platform }, 'native-dialogs');
    const accept = (message: string) => ({ kind: 'alert', message, press: 'ok', structured: true }) as const;
    await dialogs.answer(
      () => screen.getByRole('button', 'Show choices').tap(),
      accept('First choice'),
      accept('Second choice'),
    );
    await expect(screen.getByText('log: first second')).toBeVisible();
  },
);

test(
  'Alert rejects ambiguous calls and teardown dismisses the open alert without firing a callback',
  { tags: scenarioTags('native-dialogs') },
  async ({ app, browser, device, platform, screen }: Fixtures) => {
    const dialogs = await systemDialogs({ browser, device, platform, screen });
    await openScenario({ app, device, platform }, 'native-dialogs');
    await screen.getByRole('button', 'Retire screen').tap();
    await expect(screen.getByText('Old screen')).toBeVisible();
    await expect(screen.getByText('Old screen')).toBeHidden();
    await expect(screen.getByText('Discarded')).toBeHidden();
    await expect(screen.getByText('log: E_ROOT_CONTEXT disposed')).toBeVisible();
    const accept = (message: string) => ({ kind: 'alert', message, press: 'ok', structured: true }) as const;
    await dialogs.answer(
      () => screen.getByRole('button', 'Show choices').tap(),
      accept('First choice'),
      accept('Second choice'),
    );
    await expect(screen.getByText('log: E_ROOT_CONTEXT disposed first second')).toBeVisible();
  },
);
