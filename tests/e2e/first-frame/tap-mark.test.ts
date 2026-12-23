// The Android tap mark, without a device: the setting comes back, whatever happens.
import { expect, test } from 'vitest';
import { withTapMark } from './tap-mark.ts';

function device(value: string) {
  const log: string[] = [];
  const shell = async (command: string) => {
    log.push(command);
    return command.startsWith('settings get') ? `${value}\n` : '';
  };
  return { log, shell };
}

test.each([
  ['null', 'settings delete system pointer_location'],
  ['0', 'settings put system pointer_location 0'],
  ['1', 'settings put system pointer_location 1'],
])('a device with %s gets it back', async (value, restore) => {
  const adb = device(value);
  const result = await withTapMark(adb, async () => {
    adb.log.push('record');
    return 7;
  });
  expect(result).toBe(7);
  expect(adb.log).toEqual([
    'settings get system pointer_location',
    'settings put system pointer_location 0',
    'settings put system pointer_location 1',
    'record',
    restore,
  ]);
});

test('a failed recording gives the setting back too', async () => {
  const adb = device('null');
  const failed = withTapMark(adb, async () => {
    throw new Error('no recording');
  });
  await expect(failed).rejects.toThrow('no recording');
  expect(adb.log.at(-1)).toBe('settings delete system pointer_location');
});
