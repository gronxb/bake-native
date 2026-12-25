import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildPairingLink, parsePairingLink } from '../src/state/pairing-link.ts';

test('reads a pasted link and leaves typed text alone', () => {
  assert.deepEqual(parsePairingLink(' http://192.168.0.10:3773/pair#token=AB12 '), {
    address: 'http://192.168.0.10:3773',
    code: 'AB12',
  });
  assert.deepEqual(parsePairingLink('https://desk.example/pair?token=X'), {
    address: 'https://desk.example',
    code: 'X',
  });
  assert.deepEqual(parsePairingLink('desk.example'), { address: 'desk.example', code: '' });
  assert.deepEqual(parsePairingLink('http://'), { address: 'http://', code: '' });
});

test('builds a link; numbers and localhost use http, names use https', () => {
  assert.equal(buildPairingLink('192.168.0.10:3773', ' AB12 '), 'http://192.168.0.10:3773/#token=AB12');
  assert.equal(buildPairingLink('localhost:3773', 'a'), 'http://localhost:3773/#token=a');
  assert.equal(buildPairingLink('[::1]:3773', 'a'), 'http://[::1]:3773/#token=a');
  assert.equal(buildPairingLink('desk.example', 'a&b'), 'https://desk.example/#token=a%26b');
  assert.equal(buildPairingLink('http://desk.example/?host=other', 'a'), 'http://desk.example/#token=a');
});
