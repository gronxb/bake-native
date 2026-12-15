// Keys and typed text as the probe's requests.
import { parseKey } from '@e2e-dev/core/engine';
import { unsupported } from './errors.ts';

const VIRTUAL_KEYS: Record<string, number> = {
  Enter: 0x0d,
  Escape: 0x1b,
  Tab: 0x09,
  Backspace: 0x08,
  Delete: 0x2e,
  Insert: 0x2d,
  Space: 0x20,
  ArrowLeft: 0x25,
  ArrowUp: 0x26,
  ArrowRight: 0x27,
  ArrowDown: 0x28,
  Home: 0x24,
  End: 0x23,
  PageUp: 0x21,
  PageDown: 0x22,
};
for (let n = 1; n <= 12; n += 1) VIRTUAL_KEYS[`F${n}`] = 0x6f + n;

/**
 * A key of the contract grammar as the probe's `key` request: `{ vk }` for a named key, `{ char }`
 * for a character (the probe presses the key that types it), and the modifiers held with it.
 * `ControlOrMeta` is Control here; the Windows key belongs to the shell and is refused.
 */
export function keyMessage(key: string): { vk?: number; char?: string; modifiers?: string[] } {
  const parsed = typeof key === 'string' ? parseKey(key) : undefined;
  if (!parsed)
    throw unsupported(
      `no key ${JSON.stringify(key)}`,
      'Press a named key (Enter, Escape, Tab, Backspace, Delete, Insert, Space, an arrow, Home, End, PageUp, ' +
        'PageDown, F1 to F12) or one printable character, after Shift, Control, Alt or ControlOrMeta joined by +',
    );
  const modifiers = parsed.modifiers.map((modifier) => (modifier === 'ControlOrMeta' ? 'Control' : modifier));
  if (modifiers.includes('Meta'))
    throw unsupported(
      `${key}: the Windows key belongs to the shell, a window is not sent it`,
      'Press the shortcut with Control, or with ControlOrMeta, which is Control here',
    );
  const held = modifiers.length ? { modifiers: [...new Set(modifiers)] } : {};
  return parsed.key.kind === 'named'
    ? { vk: VIRTUAL_KEYS[parsed.key.name], ...held }
    : { char: parsed.key.char, ...held };
}

/** Text as a person types it: runs of characters, with Enter for a line break and Tab for a tab. */
export function typedParts(text: string): ({ text: string } | { key: 'Enter' | 'Tab' })[] {
  const parts: ({ text: string } | { key: 'Enter' | 'Tab' })[] = [];
  for (const piece of text.split(/(\r\n|\r|\n|\t)/)) {
    if (piece === '') continue;
    if (piece === '\t') parts.push({ key: 'Tab' });
    else if (/^[\r\n]+$/.test(piece)) parts.push({ key: 'Enter' });
    else parts.push({ text: piece });
  }
  return parts;
}
