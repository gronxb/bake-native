// pnpm exec vitest run packages/testing/src/windows/doctor.test.ts
import { describe, expect, test } from 'vitest';
import { doctor, fileCheck, sessionCheck } from './doctor.ts';

describe('doctor', () => {
  test('a file the engine runs is there, or missing with how to build it', () => {
    expect(fileCheck('app-exe', 'C:/out/app.exe', true)).toEqual({
      id: 'app-exe',
      status: 'pass',
      message: 'C:/out/app.exe',
    });
    expect(fileCheck('probe', 'C:/out/probe.exe', false)).toEqual({
      id: 'probe',
      status: 'fail',
      message:
        'C:/out/probe.exe is missing: build it with node tests/e2e/prepare.ts windows (the desktop host) or ' +
        'node tests/e2e/parity5/build.ts --targets web,windows (the parity5 host)',
    });
  });

  test("input and captures need the logged-on user's desktop", () => {
    const session = { session: 1, consoleSession: 1, windowStation: 'WinSta0', desktop: 'Default' };
    expect(sessionCheck({ ...session, interactive: true, shown: true })).toEqual({
      id: 'interactive-session',
      status: 'pass',
      message: 'session 1 (console 1), WinSta0\\Default',
    });
    expect(sessionCheck({ ...session, interactive: true, shown: false })).toMatchObject({
      status: 'warn',
      message: expect.stringContaining('captures may be black'),
    });
    expect(
      sessionCheck({ session: 0, consoleSession: 1, windowStation: '', desktop: '', interactive: false }),
    ).toMatchObject({
      status: 'fail',
      message: expect.stringMatching(/^session 0 \(console 1\), \?\\\?: run in the logged-on user's session/),
    });
  });

  test('with no probe built the session is not asked', async () => {
    expect(await doctor({ exe: 'C:/nowhere/app.exe', probe: 'C:/nowhere/probe.exe' })).toEqual([
      { id: 'app-exe', status: 'fail', message: expect.stringContaining('C:/nowhere/app.exe is missing') },
      { id: 'probe', status: 'fail', message: expect.stringContaining('C:/nowhere/probe.exe is missing') },
    ]);
  });
});
