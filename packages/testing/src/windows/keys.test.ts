// pnpm exec vitest run packages/testing/src/windows/keys.test.ts
import { describe, expect, test } from 'vitest';
import { keyMessage, typedParts } from './keys.ts';

describe('keys', () => {
  test('a named key is its virtual key, a character the key that types it', () => {
    const named: Record<string, number> = {
      Enter: 0x0d,
      Escape: 0x1b,
      Tab: 0x09,
      Backspace: 0x08,
      Delete: 0x2e,
      Space: 0x20,
      ArrowLeft: 0x25,
      ArrowUp: 0x26,
      ArrowRight: 0x27,
      ArrowDown: 0x28,
      Home: 0x24,
      End: 0x23,
      PageUp: 0x21,
      PageDown: 0x22,
      F1: 0x70,
      F12: 0x7b,
    };
    for (const [key, vk] of Object.entries(named)) expect(keyMessage(key), key).toEqual({ vk });
    for (const char of ['r', 'R', '/', 'é']) expect(keyMessage(char), char).toEqual({ char });
  });

  test('modifiers are held with the key; ControlOrMeta is Control', () => {
    expect(keyMessage('Shift+Tab')).toEqual({ vk: 0x09, modifiers: ['Shift'] });
    expect(keyMessage('Control+a')).toEqual({ char: 'a', modifiers: ['Control'] });
    expect(keyMessage('ControlOrMeta+Shift+z')).toEqual({ char: 'z', modifiers: ['Control', 'Shift'] });
    expect(keyMessage('Alt+ArrowLeft')).toEqual({ vk: 0x25, modifiers: ['Alt'] });
  });

  test('the Windows key is refused, and the refusal names the modifier to press instead', () => {
    let error: any;
    try {
      keyMessage('Meta+x');
    } catch (thrown) {
      error = thrown;
    }
    expect(error).toMatchObject({ code: 'UNSUPPORTED_CAPABILITY', retryable: false });
    expect(error.message).toBe(
      'bake-windows-engine: Meta+x: the Windows key belongs to the shell, a window is not sent it. ' +
        'Press the shortcut with Control, or with ControlOrMeta, which is Control here',
    );
  });

  test('a key the grammar does not have is refused', () => {
    expect(() => keyMessage('Nope+x')).toThrow(expect.objectContaining({ code: 'UNSUPPORTED_CAPABILITY' }));
    expect(() => keyMessage('')).toThrow(/no key ""/);
    expect(() => keyMessage(undefined as any)).toThrow(/no key/);
  });

  test('the refusal of a key the grammar does not have names the keys to press instead', () => {
    expect(() => keyMessage('Nope+x')).toThrow(
      /no key "Nope\+x"\. Press a named key \(Enter, .*F1 to F12\) or one printable character, after Shift, Control, Alt or ControlOrMeta joined by \+$/,
    );
  });
});

describe('typed text', () => {
  test('runs of characters, with Enter and Tab as keys', () => {
    expect(typedParts('Ada')).toEqual([{ text: 'Ada' }]);
    expect(typedParts('')).toEqual([]);
    expect(typedParts('one\ntwo\r\nthree\rfour')).toEqual([
      { text: 'one' },
      { key: 'Enter' },
      { text: 'two' },
      { key: 'Enter' },
      { text: 'three' },
      { key: 'Enter' },
      { text: 'four' },
    ]);
    expect(typedParts('a\tb\n\n')).toEqual([
      { text: 'a' },
      { key: 'Tab' },
      { text: 'b' },
      { key: 'Enter' },
      { key: 'Enter' },
    ]);
    expect(typedParts('한글 😀')).toEqual([{ text: '한글 😀' }]);
  });
});
