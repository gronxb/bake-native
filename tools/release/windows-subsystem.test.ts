// The Windows subsystem check build-toolchain.ts runs on the desktop apps it ships.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { WINDOWS_CONSOLE, WINDOWS_GUI, assertWindowsGuiApp, peSubsystem } from './windows-subsystem.ts';

/** A minimal PE32+ image header: MZ, e_lfanew, "PE\0\0", COFF header, optional header. */
function image(subsystem: number, { lfanew = 0x80, magic = 0x20b } = {}) {
  const bytes = new Uint8Array(lfanew + 4 + 20 + 240);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, 0x5a4d, true);
  view.setUint32(0x3c, lfanew, true);
  view.setUint32(lfanew, 0x00004550, true);
  view.setUint16(lfanew + 24, magic, true);
  view.setUint16(lfanew + 24 + 68, subsystem, true);
  return bytes;
}

test('reads the subsystem of PE32 and PE32+ images', () => {
  assert.equal(peSubsystem(image(WINDOWS_GUI)), WINDOWS_GUI);
  assert.equal(peSubsystem(image(WINDOWS_CONSOLE, { lfanew: 0xf8 })), WINDOWS_CONSOLE);
  assert.equal(peSubsystem(image(WINDOWS_GUI, { magic: 0x10b })), WINDOWS_GUI);
});

test('rejects bytes that are not a PE image', () => {
  assert.throws(() => peSubsystem(new Uint8Array(16)), /no MZ header/);
  const noSignature = image(WINDOWS_GUI);
  noSignature[0x80] = 0;
  assert.throws(() => peSubsystem(noSignature), /no PE signature/);
  assert.throws(() => peSubsystem(image(WINDOWS_GUI).subarray(0, 0x90)), /truncated/);
  assert.throws(() => peSubsystem(image(WINDOWS_GUI, { magic: 0x107 })), /optional header magic/);
});

test('a desktop app built for the console subsystem is refused', () => {
  assertWindowsGuiApp('bakenative-app', image(WINDOWS_GUI));
  assert.throws(
    () => assertWindowsGuiApp('bakenative-app', image(WINDOWS_CONSOLE)),
    /bakenative-app is built for Windows subsystem 3, not 2 \(GUI\): it would open a console window/,
  );
});
