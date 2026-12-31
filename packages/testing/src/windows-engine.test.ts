// pnpm exec vitest run packages/testing/src/windows-engine.test.ts
// The entry of the Windows engine: the manifest the target declares (describeEngine of the same
// engine the server serves) and the options it checks before it connects. The engine's parts
// are tested beside them, in ./windows/.
import { describe, expect, test } from 'vitest';
import { describeEngine } from '@e2e-dev/core/engine';
import { bakeWindowsHost, windowsEngine } from './windows-engine.ts';

describe('the manifest', () => {
  const manifest = describeEngine(bakeWindowsHost({ exe: 'a.exe' }));

  test('one worker on the windows platform', () => {
    expect(manifest).toMatchObject({ name: 'bake-windows-engine', platform: 'windows', workers: 1 });
  });

  test('it launches fresh or with a link, reads, acts, types and captures', () => {
    expect([...manifest.methods].sort()).toEqual(
      [
        'artifacts/screenshot',
        'engine/locate',
        'engine/observe',
        'engine/perform',
        'engine/performAt',
        'keyboard/press',
        'keyboard/type',
        'lifecycle/dispose',
        'lifecycle/doctor',
        'lifecycle/endAttempt',
        'lifecycle/init',
        'lifecycle/startAttempt',
        'session/openLink',
        'session/restart',
      ].sort(),
    );
  });

  test('it declares the actions the host takes, and the long press it refuses with what to do instead', () => {
    expect(manifest.actions).toEqual([
      'tap',
      'doubleTap',
      'secondaryTap',
      'longPress',
      'hover',
      'fill',
      'clear',
      'press',
      'check',
      'uncheck',
      'focus',
      'selectOption',
      'scrollIntoView',
      'swipe',
      'dragTo',
    ]);
    expect(manifest.pointerActions).toEqual([
      'tap',
      'doubleTap',
      'secondaryTap',
      'longPress',
      'hover',
      'dragTo',
      'swipe',
      'swipeTo',
    ]);
  });

  test('the target declares the manifest of the engine its server serves', () => {
    const handle = windowsEngine({ exe: 'a.exe', ready: 'window', args: ['--font', 'inter.ttf'] });
    expect(describeEngine(handle as any)).toEqual(manifest);
  });

  test("the platform label is the option's, at the target as at the server", () => {
    const options = { exe: 'a.exe', platform: 'windows-parity5' } as const;
    const served = describeEngine(bakeWindowsHost(options));
    expect(served).toEqual({ ...manifest, platform: 'windows-parity5' });
    expect(describeEngine(windowsEngine(options) as any)).toEqual(served);
  });
});

test('a test gets `desktop` from the target', () => {
  expect(Object.keys((windowsEngine({ exe: 'a.exe' }) as any).fixtures)).toEqual(['desktop']);
});

describe('the options', () => {
  test('a wrong or unknown option fails closed at the target as at the server, before anything starts', () => {
    expect(() => bakeWindowsHost({ exe: 'a.exe', tree: 'uia' } as any)).toThrow(/unknown option tree/);
    expect(() => windowsEngine({ exe: 'a.exe', input: 'post' } as any)).toThrow(/unknown option input/);
    expect(() => windowsEngine({ exe: 'a.exe', ready: { file: 'ready' } } as any)).toThrow(/ready must be one of/);
    expect(() => windowsEngine({ exe: 'a.exe', platform: 'ios' } as any)).toThrow(/platform must be windows/);
    expect(() => windowsEngine(undefined as any)).toThrow(TypeError);
  });
});
