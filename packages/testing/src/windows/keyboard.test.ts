// pnpm exec vitest run packages/testing/src/windows/keyboard.test.ts
import { describe, expect, test } from 'vitest';
import { fakeSurface, node, probeFailure } from './fake-surface.test.helper.ts';
import { createKeyboard } from './keyboard.ts';

const noKey = () => {
  throw probeFailure('no-key', 'UNSUPPORTED_CAPABILITY');
};

describe('a key', () => {
  test('goes to the window as its virtual key or its character, with what is held', async () => {
    const { surface, sent } = fakeSurface([]);
    const keyboard = createKeyboard(surface);
    await keyboard.press('Enter');
    await keyboard.press('Control+a');
    expect(sent).toEqual([
      { cmd: 'key', hwnd: 77, vk: 0x0d },
      { cmd: 'key', hwnd: 77, char: 'a', modifiers: ['Control'] },
    ]);
  });

  test('a character no key of the layout types is typed as text', async () => {
    const { surface, sent } = fakeSurface([], { on: { key: noKey } });
    await createKeyboard(surface).press('é');
    expect(sent).toEqual([
      { cmd: 'key', hwnd: 77, char: 'é' },
      { cmd: 'text', hwnd: 77, text: 'é' },
    ]);
  });

  test('held with a modifier, or a named key, it is not: the failure stands', async () => {
    const { surface, sent } = fakeSurface([], { on: { key: noKey } });
    const keyboard = createKeyboard(surface);
    await expect(keyboard.press('Control+é')).rejects.toMatchObject({ code: 'UNSUPPORTED_CAPABILITY' });
    await expect(keyboard.press('F5')).rejects.toMatchObject({ code: 'UNSUPPORTED_CAPABILITY' });
    expect(sent.some((call) => call.cmd === 'text')).toBe(false);
  });

  test('the refusal of a held character no key types names what to press instead', async () => {
    const { surface } = fakeSurface([], { on: { key: noKey } });
    const error: any = await createKeyboard(surface)
      .press('Control+é')
      .catch((thrown) => thrown);
    expect(error).toMatchObject({ code: 'UNSUPPORTED_CAPABILITY', retryable: false });
    expect(error.message).toMatch(
      /^bake-windows-engine: Control\+é: .*\. Press a character of this keyboard layout with the modifiers, or press the character alone, which the engine types as text$/,
    );
  });
});

describe('typing', () => {
  const field = (over = {}) => node('n1', { role: 'textbox', patterns: ['Value'], focused: true, ...over });

  test('text goes to the field that has focus: characters as text, Enter and Tab as keys', async () => {
    const { surface, sent } = fakeSurface([field()]);
    await createKeyboard(surface).type('Ada\n한글\t', { replace: false });
    expect(sent).toEqual([
      { cmd: 'text', hwnd: 77, text: 'Ada' },
      { cmd: 'key', hwnd: 77, vk: 0x0d },
      { cmd: 'text', hwnd: 77, text: '한글' },
      { cmd: 'key', hwnd: 77, vk: 0x09 },
    ]);
  });

  test('replacing selects all and deletes first', async () => {
    const { surface, sent } = fakeSurface([field()]);
    await createKeyboard(surface).type('B', { replace: true });
    expect(sent).toEqual([
      { cmd: 'key', hwnd: 77, char: 'a', modifiers: ['Control'] },
      { cmd: 'key', hwnd: 77, vk: 0x2e },
      { cmd: 'text', hwnd: 77, text: 'B' },
    ]);
  });

  test('with no field in focus, or a read-only one, nothing is typed and the error says what to do', async () => {
    for (const nodes of [
      [],
      [field({ focused: false })],
      [field({ readonly: true })],
      [node('n2', { focused: true, patterns: ['Invoke'] })],
    ]) {
      const { surface, sent } = fakeSurface(nodes);
      await expect(createKeyboard(surface).type('x', { replace: true })).rejects.toMatchObject({
        code: 'NOT_ACTIONABLE',
        message: 'bake-windows-engine: no text field has focus to type into: tap or focus one first',
      });
      expect(sent).toEqual([]);
    }
  });
});
