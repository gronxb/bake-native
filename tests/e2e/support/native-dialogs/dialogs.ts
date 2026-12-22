// How a test answers alert(), confirm() and prompt() on each host. The dialog is the host's own:
//   web      Chromium's blocking dialog, answered through the browser's dialog API by a handler
//            registered before the page opens: it never joins the page's tree.
//   iOS      a UIAlertController with OK and Cancel.
//   Android  a MaterialAlertDialog. Its buttons take the device language ("확인" / "취소" on a
//            Korean device), so they are found by the AlertDialog resource ids; system back cancels.
//   macOS    an NSAlert sheet on the host's window, whose buttons the host titles OK and Cancel.
//   Windows  a TaskDialog owned by the host's window for alert() and confirm(), whose common
//            buttons take the system language, and the host's own dialog for prompt(): both give
//            OK and Cancel the control ids IDOK (1) and IDCANCEL (2), which UI Automation reports
//            as `CommandButton_1` / `CommandButton_2` and `1` / `2`.
import { expect } from 'e2e';
import type { Fixtures } from '../../scenarios.ts';

export interface DialogAnswer {
  /** Which call opened it. The browser reports it; a native dialog shows it by its shape. */
  kind: 'alert' | 'confirm' | 'prompt';
  message: string;
  /** Structured Alert uses custom button IDs starting at 1000 in TaskDialog. */
  structured?: boolean;
  /** `back` is Android's system back, which cancels. */
  press: 'ok' | 'cancel' | 'back';
  /** prompt(): the default the field holds, left as it is when OK is pressed. */
  keeps?: string;
  /** prompt(): text typed over the default before OK is pressed. */
  types?: string;
}

export interface SystemDialogs {
  /** Runs `trigger`, then answers the dialogs it opens, in the order given. */
  answer(trigger: () => Promise<unknown>, ...answers: DialogAnswer[]): Promise<void>;
}

type Button = 'ok' | 'cancel';

async function browserDialogs(
  browser: NonNullable<Fixtures['browser']>,
  screen: Fixtures['screen'],
): Promise<SystemDialogs> {
  const pending: DialogAnswer[] = [];
  const seen: string[] = [];
  await browser.onDialog(async (dialog: any) => {
    seen.push(`${dialog.type} ${dialog.message}`);
    const next = pending.shift();
    if (!next || next.press !== 'ok') await dialog.dismiss();
    // CDP accept() omits the default value unless it is passed.
    else if (dialog.type === 'prompt') await dialog.accept(next.types ?? next.keeps);
    else await dialog.accept();
  });
  return {
    async answer(trigger, ...answers) {
      if (answers[0]?.structured) {
        await trigger();
        for (const answer of answers) {
          await expect(screen.getByText(answer.message)).toBeVisible();
          await screen.getByRole('button', answer.press === 'ok' ? 'OK' : 'Cancel').tap();
        }
        return;
      }
      const from = seen.length;
      pending.push(...answers);
      await trigger();
      await expect.poll(() => seen.slice(from)).toEqual(answers.map(({ kind, message }) => `${kind} ${message}`));
    },
  };
}

function hostButton({ platform, screen }: Pick<Fixtures, 'platform' | 'screen'>, button: Button) {
  switch (platform) {
    case 'ios':
    case 'macos':
      return screen.getByRole('button', button === 'ok' ? 'OK' : 'Cancel');
    case 'android':
      return screen.getByTestId(button === 'ok' ? 'android:id/button1' : 'android:id/button2');
    case 'windows':
      return screen.getByTestId(button === 'ok' ? /^(CommandButton_)?1$/ : /^(CommandButton_)?2$/);
    default:
      throw new Error(`system dialogs: no dialog buttons known for ${JSON.stringify(platform)}`);
  }
}

function hostDialogs({ device, platform, screen }: Pick<Fixtures, 'device' | 'platform' | 'screen'>): SystemDialogs {
  return {
    async answer(trigger, ...answers) {
      await trigger();
      for (const { message, press, types, structured } of answers) {
        await expect(screen.getByText(message)).toBeVisible();
        if (types !== undefined) await screen.getByRole('textbox').first().fill(types);
        if (press === 'back') await device!.back();
        else if (structured && platform === 'windows')
          await screen.getByRole('button', press === 'ok' ? 'OK' : 'Cancel').tap();
        else await hostButton({ platform, screen }, press).tap();
      }
    },
  };
}

/** The dialogs of the running host. Call it before the screen opens: the browser's handler must be in place. */
export async function systemDialogs({
  browser,
  device,
  platform,
  screen,
}: Pick<Fixtures, 'browser' | 'device' | 'platform' | 'screen'>): Promise<SystemDialogs> {
  if (platform === 'web') {
    if (!browser) throw new Error('system dialogs: the browser fixture is required on web');
    return browserDialogs(browser, screen);
  }
  return hostDialogs({ device, platform, screen });
}
