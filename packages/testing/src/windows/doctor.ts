// `e2e doctor`: is the host built, is the probe built, and can this session read and drive a window.
import { existsSync } from 'node:fs';
import { BUILD } from './errors.ts';
import { startProbe } from './probe.ts';

export interface DoctorCheck {
  id: string;
  status: 'pass' | 'warn' | 'fail';
  message: string;
}

/** Whether a file the engine runs is there. */
export function fileCheck(id: string, path: string, exists: boolean): DoctorCheck {
  return exists
    ? { id, status: 'pass', message: path }
    : { id, status: 'fail', message: `${path} is missing: ${BUILD}` };
}

/** The probe's `session` reply as a check: input and captures need the logged-on user's desktop. */
export function sessionCheck(s: any): DoctorCheck {
  const id = 'interactive-session';
  const where = `session ${s.session} (console ${s.consoleSession}), ${s.windowStation || '?'}\\${s.desktop || '?'}`;
  if (!s.interactive)
    return {
      id,
      status: 'fail',
      message: `${where}: run in the logged-on user's session on WinSta0, not as a service or over ssh`,
    };
  if (!s.shown)
    return {
      id,
      status: 'warn',
      message: `${where}: the desktop is not the one on screen (locked?), so captures may be black`,
    };
  return { id, status: 'pass', message: where };
}

/** The checks of one target: `plan` is what a launch would run. */
export async function doctor(plan: { exe: string; probe: string }): Promise<DoctorCheck[]> {
  const checks = [fileCheck('app-exe', plan.exe, existsSync(plan.exe))];
  const hasProbe = existsSync(plan.probe);
  checks.push(fileCheck('probe', plan.probe, hasProbe));
  if (!hasProbe) return checks;
  const probe = startProbe(plan.probe);
  try {
    checks.push(sessionCheck(await probe.call('session')));
  } finally {
    probe.close();
  }
  return checks;
}
