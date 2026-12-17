import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { buildAndroidAmStartArgs, isValidAndroidPackageName, stripAndroidRuntimePrefix } from './android-runner.ts';

describe('isValidAndroidPackageName', () => {
  test('accepts standard package names and rejects shell metacharacters or spaces', () => {
    assert.equal(isValidAndroidPackageName('com.bakenative.example'), true);
    assert.equal(isValidAndroidPackageName('org.my_app.v2'), true);
    assert.equal(isValidAndroidPackageName(''), false);
    assert.equal(isValidAndroidPackageName('com.example; rm -rf /'), false);
    assert.equal(isValidAndroidPackageName('com/example/app'), false);
  });
});

describe('stripAndroidRuntimePrefix', () => {
  test('strips E/AndroidRuntime prefix and returns null for unrelated lines', () => {
    assert.equal(stripAndroidRuntimePrefix('E/AndroidRuntime( 1234): FATAL EXCEPTION: main'), 'FATAL EXCEPTION: main');
    assert.equal(
      stripAndroidRuntimePrefix('E/AndroidRuntime(42):java.lang.RuntimeException'),
      'java.lang.RuntimeException',
    );
    assert.equal(stripAndroidRuntimePrefix('I/BakeNativeDev( 12): shown hydrated 10 /dir'), null);
  });
});

describe('buildAndroidAmStartArgs', () => {
  test('builds am start args with and without dev server address', () => {
    assert.deepEqual(
      buildAndroidAmStartArgs('com.example/.MainActivity', '/data/user/0/com.example/files/bake-dev/1', undefined, '1'),
      [
        'shell',
        'am',
        'start',
        '-S',
        '-n',
        'com.example/.MainActivity',
        '--es',
        'bake_bundle',
        '/data/user/0/com.example/files/bake-dev/1',
      ],
    );

    assert.deepEqual(
      buildAndroidAmStartArgs(
        'com.example/.MainActivity',
        '/data/user/0/com.example/files/bake-dev/2',
        '127.0.0.1:4567',
        '2',
      ),
      [
        'shell',
        'am',
        'start',
        '-S',
        '-n',
        'com.example/.MainActivity',
        '--es',
        'bake_bundle',
        '/data/user/0/com.example/files/bake-dev/2',
        '--es',
        'bake_dev_server',
        '127.0.0.1:4567',
        '--ei',
        'bake_dev_build',
        '2',
      ],
    );
  });
});
