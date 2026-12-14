import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { mergeNativeSchemas, nativeDeclarations, type NativeSchema } from '../src/declarations.ts';

describe('nativeDeclarations and mergeNativeSchemas', () => {
  test('emits module declarations for constants, events, sync and async methods', () => {
    const schema: NativeSchema = {
      version: 2,
      views: [{ name: 'Video', signature: 'abcd1234', only: ['ios'] }],
      modules: [
        {
          name: 'Demo',
          members: [
            { name: 'version', kind: 'constant', returns: 'string' },
            { name: 'onTick', kind: 'event', returns: 'number' },
            { name: 'onReady', kind: 'event', returns: 'void' },
            {
              name: 'compute',
              kind: 'function',
              parameters: [
                { name: 'a', type: 'number', optional: true },
                { name: 'b', type: 'string', optional: false },
                { name: 'c', type: 'boolean | null', optional: true },
              ],
              returns: 'string',
            },
            {
              name: 'fetch',
              kind: 'asyncFunction',
              parameters: [{ type: 'string' }],
              returns: 'number',
              only: ['android'],
            },
          ],
        },
      ],
    };
    const dts = nativeDeclarations(schema, 'test.json');
    assert.match(dts, /\/\/ {3}Video abcd1234 \(only in ios\)/);
    assert.match(dts, /readonly version: string;/);
    assert.match(dts, /onTick\(listener: \(value: number\) => void\): \(\) => void;/);
    assert.match(dts, /onReady\(listener: \(\) => void\): \(\) => void;/);
    assert.match(dts, /compute\(a: number \| null \| undefined, b: string, c\?: boolean \| null\): string;/);
    assert.match(dts, /\/\*\* Only in android\. \*\/\n {6}fetch\(arg0: string\): Promise<number>;/);
  });

  test('mergeNativeSchemas merges compatible schemas and rejects conflicting signatures', () => {
    const ios: NativeSchema = {
      version: 2,
      views: [{ name: 'Map', signature: '1111' }],
      modules: [
        {
          name: 'Auth',
          members: [
            { name: 'login', kind: 'asyncFunction', parameters: [{ type: 'string' }], returns: 'boolean' },
            { name: 'faceId', kind: 'function', parameters: [], returns: 'boolean' },
          ],
        },
      ],
    };
    const android: NativeSchema = {
      version: 2,
      views: [{ name: 'Map', signature: '1111' }],
      modules: [
        {
          name: 'Auth',
          members: [
            { name: 'login', kind: 'asyncFunction', parameters: [{ name: 'token', type: 'string' }], returns: 'boolean' },
          ],
        },
      ],
    };
    const merged = mergeNativeSchemas([
      { label: 'ios', schema: ios },
      { label: 'android', schema: android },
    ]);
    assert.equal(merged.version, 2);
    const login = merged.modules![0]!.members!.find((m) => m.name === 'login')!;
    assert.equal(login.only, undefined);
    assert.equal(login.parameters![0]!.name, 'token');
    const faceId = merged.modules![0]!.members!.find((m) => m.name === 'faceId')!;
    assert.deepEqual(faceId.only, ['ios']);

    assert.throws(
      () =>
        mergeNativeSchemas([
          { label: 'ios', schema: ios },
          {
            label: 'android',
            schema: {
              modules: [
                {
                  name: 'Auth',
                  members: [{ name: 'login', kind: 'asyncFunction', parameters: [], returns: 'string' }],
                },
              ],
            },
          },
        ]),
      /native\.Auth\.login differs between ios .* and android/,
    );

    assert.throws(
      () =>
        mergeNativeSchemas([
          { label: 'ios', schema: ios },
          { label: 'android', schema: { views: [{ name: 'Map', signature: '2222' }], modules: [] } },
        ]),
      /native view Map differs between ios/,
    );
  });
});
