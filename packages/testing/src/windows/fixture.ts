// The `desktop` fixture on Windows: the part of `@e2e-dev/desktop`'s (macOS) that a test here needs.
import type { EngineFixtureContext, EngineKeyboard } from '@e2e-dev/core/engine';

/** `desktop.keyboard.type(text)`: text to the field that has the focus. It focuses nothing, and fails when no field has it. */
export function desktopFixture(keyboard: () => Pick<EngineKeyboard, 'type'>) {
  return (context: EngineFixtureContext) => {
    const desktop = {
      keyboard: { type: (text: string) => keyboard().type(text, { replace: false }, context.operation()) },
    };
    return context.fixture('desktop', desktop, {
      keyboard: { type: { kind: 'resource', label: (text) => `${text.length} chars` } },
    });
  };
}
