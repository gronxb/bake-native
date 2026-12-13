import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { androidRuntime } from './android-runtime.ts';
import { APPLE_RUNTIME_DIR, assertAppleRuntime, installedAppleRuntime } from './apple-runtime.ts';
import { androidSdk, androidTool } from './mobile-android.ts';
import { readProject } from './mobile-ios-build.ts';
import type { MobileTarget } from './mobile-selection.ts';
import { defaultHermesc } from './toolchain.ts';
import { reporter } from './terminal.ts';
import { execTool } from './tool-run.ts';

type Check = { name: string; status: 'ok' | 'warning' | 'error'; detail: string };

export function checkMobileTools(root: string, target?: MobileTarget, run = execTool) {
  const checks: Check[] = [];
  function check(name: string, probe: () => string, optional = false) {
    try {
      const detail = probe().trim().split('\n')[0];
      if (!detail) throw new Error('No result.');
      checks.push({ name, status: 'ok', detail });
    } catch (error) {
      checks.push({
        name,
        status: optional ? 'warning' : 'error',
        detail: String(error instanceof Error ? error.message : error).split('\n')[0],
      });
    }
  }
  function file(path: string) {
    if (!existsSync(path)) throw new Error(`Missing ${path}`);
    return path;
  }
  const tool = (name: string, ...args: string[]) => run(name, args, { timeoutSec: 20 });
  check('Hermes compiler', () => {
    const compiler = defaultHermesc();
    if (!compiler) throw new Error('Install the BakeNative toolchain or set BAKE_HERMESC.');
    return tool(compiler, '-version');
  });
  if (target === 'ios' || (!target && process.platform === 'darwin')) {
    check('Xcode', () => tool('xcodebuild', '-version'));
    check('XcodeGen', () => tool('xcodegen', '--version'));
    check('iOS SDK', () => tool('xcrun', '--sdk', 'iphoneos', '--show-sdk-version'));
    check('Simulator SDK', () => tool('xcrun', '--sdk', 'iphonesimulator', '--show-sdk-version'), true);
    check(
      'Signing',
      () => {
        const ids = tool('security', 'find-identity', '-v', '-p', 'codesigning');
        const count = ids.match(/"Apple Development:/g)?.length ?? 0;
        if (!count) throw new Error('No Apple Development identity. Add an account in Xcode to sign device builds.');
        return `${count} Apple Development identities`;
      },
      true,
    );
    check(
      'SwiftPM runtime',
      () => {
        const { runtime } = readProject(join(root, 'ios'));
        if (runtime !== join(root, APPLE_RUNTIME_DIR)) return file(join(runtime, 'Package.swift'));
        const installed = installedAppleRuntime();
        assertAppleRuntime(installed);
        return installed.dir;
      },
      !existsSync(join(root, 'ios')),
    );
  }
  if (target !== 'ios') {
    check('Java compiler', () =>
      tool(process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin/javac') : 'javac', '-version'),
    );
    check('Android SDK', () =>
      file(
        ['android-37', 'android-37.0']
          .map((s) => join(androidSdk(), 'platforms', s, 'android.jar'))
          .find((path) => existsSync(path)) ?? join(androidSdk(), 'platforms/android-37/android.jar'),
      ),
    );
    check('ADB', () => tool(androidTool('adb'), 'version'));
    check('Emulator', () => tool(androidTool('emulator'), '-version'), true);
    const host = join(root, 'android');
    check('Gradle wrapper', () => file(join(host, 'gradle/wrapper/gradle-wrapper.jar')), !existsSync(host));
    check(
      'Android runtime',
      () => {
        const { repository, checkout } = androidRuntime(host, process.env);
        if (repository !== undefined)
          return /^https:\/\//.test(repository) ? 'HTTPS Maven repository configured' : file(resolve(repository));
        check('cargo-ndk', () => tool('cargo', 'ndk', '--version'));
        check('Android NDK', () =>
          file(process.env.ANDROID_NDK_ROOT || process.env.ANDROID_NDK_HOME || join(androidSdk(), 'ndk')),
        );
        return checkout;
      },
      !existsSync(host),
    );
  }
  return { ok: checks.every((c) => c.status !== 'error'), checks };
}

export function doctorCommand(root: string, target: MobileTarget | undefined, json: boolean) {
  const ui = reporter(json);
  ui.title('BakeNative doctor', target);
  const result = checkMobileTools(root, target);
  if (json) console.log(JSON.stringify(result));
  else
    for (const { name, status, detail } of result.checks) {
      const level = status === 'ok' ? 'success' : status === 'warning' ? 'warn' : 'error';
      ui.line(level, `${name} · ${detail}`, `[${status}] ${name}  ${detail}`);
    }
  ui.end(result.ok ? 'Required tools available' : 'Missing required tools', result.ok);
  if (!result.ok) process.exitCode = 1;
}
