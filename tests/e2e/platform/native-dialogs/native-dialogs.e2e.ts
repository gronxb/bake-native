import { expect, test } from 'e2e';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { only } from '../../support/platform.ts';

// tests/native-dialogs: alert(), confirm() and prompt() show a dialog with the message; `await`
// resumes after it closes with the button pressed (confirm OK: true, Cancel: false; prompt OK:
// input string, Cancel: null), and a second alert waits for the first. Chromium is the reference
// (its blocking dialogs); on iOS UIAlertController and on Android MaterialAlertDialog.

test(
  'alert, confirm and prompt (Chromium)',
  {
    tags: scenarioTags('native-dialogs'),
    ...only(['web'], 'answers the blocking dialogs through the browser dialog API (browser.onDialog)'),
  },
  async ({ app, screen, browser }: Fixtures) => {
    const seen: string[] = [];
    const confirmAnswers = ['accept', 'dismiss'];
    const promptAnswers: Array<{ kind: 'accept'; value?: string } | { kind: 'dismiss' }> = [
      { kind: 'accept', value: 'Ada' }, // CDP accept() omits defaultValue unless passed
      { kind: 'accept', value: 'Grace' },
      { kind: 'dismiss' },
    ];
    await browser.onDialog(async (dialog: any) => {
      seen.push(`${dialog.type} ${dialog.message}`);
      if (dialog.type === 'confirm') {
        if (confirmAnswers.shift() === 'dismiss') await dialog.dismiss();
        else await dialog.accept();
      } else if (dialog.type === 'prompt') {
        const next = promptAnswers.shift();
        if (!next || next.kind === 'dismiss') await dialog.dismiss();
        else if (next.value !== undefined) await dialog.accept(next.value);
        else await dialog.accept();
      } else {
        await dialog.accept();
      }
    });

    await openScenario({ app, platform: 'web' }, 'native-dialogs');
    await screen.getByRole('button', 'Ask').tap();
    await expect(screen.getByText('log: ok')).toBeVisible();
    await screen.getByRole('button', 'Ask').tap();
    await expect(screen.getByText('log: ok cancel')).toBeVisible();
    await screen.getByRole('button', 'Tell').tap();
    await expect(screen.getByText('log: ok cancel closed')).toBeVisible();

    // prompt(): accept default 'Ada', accept custom 'Grace', dismiss -> 'null'
    await screen.getByRole('button', 'Prompt').tap();
    await expect(screen.getByText('log: ok cancel closed prompt:Ada')).toBeVisible();
    await screen.getByRole('button', 'Prompt').tap();
    await expect(screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace')).toBeVisible();
    await screen.getByRole('button', 'Prompt').tap();
    await expect(screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace prompt:null')).toBeVisible();

    // Queued alerts run in order.
    await screen.getByRole('button', 'Queue').tap();
    await expect(
      screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace prompt:null first second'),
    ).toBeVisible();

    expect(seen).toEqual([
      'confirm Delete this item?',
      'confirm Delete this item?',
      'alert Saved',
      'prompt Your name?',
      'prompt Your name?',
      'prompt Your name?',
      'alert First',
      'alert Second',
    ]);
  },
);

test(
  'alert, confirm and prompt (iOS)',
  {
    tags: scenarioTags('native-dialogs'),
    ...only(['ios'], 'presses the OK and Cancel buttons of a UIAlertController'),
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'ios' }, 'native-dialogs');
    const press = async (message: string, button: 'OK' | 'Cancel') => {
      await expect(screen.getByText(message)).toBeVisible();
      await screen.getByRole('button', button).tap();
    };

    await screen.getByRole('button', 'Ask').tap();
    await press('Delete this item?', 'OK');
    await expect(screen.getByText('log: ok')).toBeVisible();

    await screen.getByRole('button', 'Ask').tap();
    await press('Delete this item?', 'Cancel');
    await expect(screen.getByText('log: ok cancel')).toBeVisible();

    await screen.getByRole('button', 'Tell').tap();
    await press('Saved', 'OK');
    await expect(screen.getByText('log: ok cancel closed')).toBeVisible();

    // prompt(): OK keeps default 'Ada'
    await screen.getByRole('button', 'Prompt').tap();
    await press('Your name?', 'OK');
    await expect(screen.getByText('log: ok cancel closed prompt:Ada')).toBeVisible();

    // prompt(): fill 'Grace' + OK
    await screen.getByRole('button', 'Prompt').tap();
    await expect(screen.getByText('Your name?')).toBeVisible();
    await screen.getByRole('textbox').first().fill('Grace');
    await screen.getByRole('button', 'OK').tap();
    await expect(screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace')).toBeVisible();

    // prompt(): Cancel -> 'null'
    await screen.getByRole('button', 'Prompt').tap();
    await press('Your name?', 'Cancel');
    await expect(screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace prompt:null')).toBeVisible();

    // The second alert waits for the first to close.
    await screen.getByRole('button', 'Queue').tap();
    await press('First', 'OK');
    await press('Second', 'OK');
    await expect(
      screen.getByText('log: ok cancel closed prompt:Ada prompt:Grace prompt:null first second'),
    ).toBeVisible();
  },
);

test(
  'alert, confirm and prompt (Android)',
  {
    tags: scenarioTags('native-dialogs'),
    ...only(
      ['android'],
      'presses MaterialAlertDialog buttons by their Android resource ids and dismisses one with system back',
    ),
    timeout: 240000,
  },
  async ({ device, screen }: Fixtures) => {
    await openScenario({ device, platform: 'android' }, 'native-dialogs');
    // AlertDialog uses android.R.string.ok / android.R.string.cancel, which localize to the device
    // language (e.g. "확인" / "취소" on Korean devices). Use the standard AlertDialog button resource IDs
    // so the test is locale-independent.
    const buttonId = (button: 'OK' | 'Cancel') => (button === 'OK' ? 'android:id/button1' : 'android:id/button2');
    const press = async (message: string, button: 'OK' | 'Cancel') => {
      await expect(screen.getByText(message)).toBeVisible();
      await screen.getByTestId(buttonId(button)).tap();
    };

    await screen.getByRole('button', 'Ask').tap();
    await press('Delete this item?', 'OK');
    await expect(screen.getByText('log: ok')).toBeVisible();

    await screen.getByRole('button', 'Ask').tap();
    await press('Delete this item?', 'Cancel');
    await expect(screen.getByText('log: ok cancel')).toBeVisible();

    // System back dismisses confirm -> false ('cancel')
    await screen.getByRole('button', 'Ask').tap();
    await expect(screen.getByText('Delete this item?')).toBeVisible();
    await device.back();
    await expect(screen.getByText('log: ok cancel cancel')).toBeVisible();

    await screen.getByRole('button', 'Tell').tap();
    await press('Saved', 'OK');
    await expect(screen.getByText('log: ok cancel cancel closed')).toBeVisible();

    // prompt(): accept default 'Ada'
    await screen.getByRole('button', 'Prompt').tap();
    await press('Your name?', 'OK');
    await expect(screen.getByText('log: ok cancel cancel closed prompt:Ada')).toBeVisible();

    // prompt(): fill 'Grace' + OK
    await screen.getByRole('button', 'Prompt').tap();
    await expect(screen.getByText('Your name?')).toBeVisible();
    await screen.getByRole('textbox').first().fill('Grace');
    await screen.getByTestId(buttonId('OK')).tap();
    await expect(screen.getByText('log: ok cancel cancel closed prompt:Ada prompt:Grace')).toBeVisible();

    // prompt(): Cancel -> 'null'
    await screen.getByRole('button', 'Prompt').tap();
    await press('Your name?', 'Cancel');
    await expect(screen.getByText('log: ok cancel cancel closed prompt:Ada prompt:Grace prompt:null')).toBeVisible();

    // Queue: First OK -> Second OK
    await screen.getByRole('button', 'Queue').tap();
    await press('First', 'OK');
    await press('Second', 'OK');
    await expect(
      screen.getByText('log: ok cancel cancel closed prompt:Ada prompt:Grace prompt:null first second'),
    ).toBeVisible();
  },
);
