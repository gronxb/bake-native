// The OS version of the leased device, for a test whose expected behaviour changes with it (an
// API that a release added). A farm or a cloud provider hands out whatever device it has, so the
// test asks the device and asserts what that release documents. It never guesses: a device that
// reports no version fails the test.

/** What `device.unstable_raw` gives: the client of the session, which describes its own device. */
export interface OsVersionSource {
  readonly client: {
    devices: { capabilities(): Promise<{ device?: { osVersion?: string } }> };
  };
}

/** The major release of a version string (`'18.1'` is 18). Throws on anything else. */
export function majorVersion(version: string | undefined): number {
  const major = /^(\d+)(?:\.\d+)*$/.exec(version?.trim() ?? '')?.[1];
  if (major === undefined) throw new Error(`Expected an OS version like "26.1", got ${JSON.stringify(version)}`);
  return Number(major);
}

/** The major OS release of the device the session behind `source` drives. */
export async function osMajor(source: OsVersionSource): Promise<number> {
  const { device } = await source.client.devices.capabilities();
  if (!device) throw new Error('The session reported no device, so its OS version is unknown');
  return majorVersion(device.osVersion);
}
