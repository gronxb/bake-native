// The keyboard: keys and text posted to the window, which gives them to what has focus.
import { fail, NAME, unsupported } from './errors.ts';
import { keyMessage, typedParts } from './keys.ts';
import type { Surface } from './surface.ts';

export function createKeyboard(surface: Surface) {
  const press = async (key: string) => {
    const message = keyMessage(key);
    const hwnd = surface.hwnd();
    try {
      await surface.probe('key', { hwnd, ...message });
    } catch (error: any) {
      if (error?.probeCode !== 'no-key') throw error;
      // A character no key of this layout types is typed as text, when nothing is held with it.
      if (message.modifiers || message.char === undefined)
        throw unsupported(
          `${key}: ${String(error.message).replace(`${NAME}: `, '')}`,
          'Press a character of this keyboard layout with the modifiers, or press the character alone, ' +
            'which the engine types as text',
        );
      await surface.probe('text', { hwnd, text: message.char });
    }
  };

  const type = async (text: string, { replace }: { replace: boolean }) => {
    const hwnd = surface.hwnd();
    const focused = [...(await surface.read()).bindings.values()].find((node) => node.focused);
    if (!focused || !focused.patterns.includes('Value') || focused.readonly)
      throw fail('NOT_ACTIONABLE', 'no text field has focus to type into: tap or focus one first');
    if (replace) {
      await press('Control+a');
      await press('Delete');
    }
    for (const part of typedParts(text)) {
      if ('key' in part) await press(part.key);
      else await surface.probe('text', { hwnd, text: part.text });
    }
  };

  return { press, type };
}

export type Keyboard = ReturnType<typeof createKeyboard>;
