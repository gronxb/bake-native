// The Windows subsystem a PE executable asks for: 2 opens no console window (a GUI app), 3 makes
// Windows open one beside it when the exe starts outside a terminal (a console app).
// build-toolchain.ts refuses to ship a desktop app built for the console subsystem.

export const WINDOWS_GUI = 2;
export const WINDOWS_CONSOLE = 3;

/** The `Subsystem` field of a PE image's optional header. */
export function peSubsystem(image: Uint8Array): number {
  const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
  const fail = (why: string): never => {
    throw new Error(`not a PE executable: ${why}`);
  };
  if (image.byteLength < 0x40 || view.getUint16(0, true) !== 0x5a4d) fail('no MZ header');
  const pe = view.getUint32(0x3c, true);
  // "PE\0\0", the 20-byte COFF header, then the optional header with Subsystem at offset 68.
  const subsystem = pe + 4 + 20 + 68;
  if (subsystem + 2 > image.byteLength) fail('truncated headers');
  if (view.getUint32(pe, true) !== 0x00004550) fail('no PE signature');
  const magic = view.getUint16(pe + 24, true);
  if (magic !== 0x10b && magic !== 0x20b) fail(`unknown optional header magic 0x${magic.toString(16)}`);
  return view.getUint16(subsystem, true);
}

/** Throws unless the desktop app `name` opens without a console window. */
export function assertWindowsGuiApp(name: string, image: Uint8Array) {
  const subsystem = peSubsystem(image);
  if (subsystem !== WINDOWS_GUI)
    throw new Error(
      `${name} is built for Windows subsystem ${subsystem}, not ${WINDOWS_GUI} (GUI): it would open a console window beside the app. ` +
        'Its crate root needs #![cfg_attr(not(debug_assertions), windows_subsystem = "windows")].',
    );
}
