// Third-party libraries in app packages (src/third-party.ts, src/aar-check.ts, `bake package check`
// and `bake package host-check`): declarations, version ranges, the host integration check and the
// AAR check. The AAR tests use AARs written here; with BAKE_ANDROID_E2E=1 they also run on AARs AGP
// builds with the Android SDK and NDK (tests/package-third-party/run.ts; no emulator).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'vitest';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';
import {
  ANDROID_RUNTIME,
  androidIdentity,
  checkAar,
  formatRange,
  integrateThirdParty,
  intersectRanges,
  ndkVersion,
  parseRange,
  rangeAccepts,
  readElf,
  thirdPartyDeclarations,
  valuesResources,
} from '../dist/internal.js';

const bake = fileURLToPath(new URL('../dist/bake.js', import.meta.url));
const repo = fileURLToPath(new URL('../../..', import.meta.url));

// ---------------------------------------------------------------- writers for test AARs

/** A zip (stored + deflated entries) from { name: Buffer | string }. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const deflate = raw.length > 64;
    const data = deflate ? deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20);
    c.writeUInt32LE(raw.length, 24);
    c.writeUInt16LE(nameBuf.length, 28);
    c.writeUInt32LE(offset, 42);
    central.push(c, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A minimal ELF64 shared object: SONAME, NEEDED, exported symbols and an NDK note. */
function elf({ soname, needed = [], exports = [], ndk = null }) {
  const strs = ['', soname, ...needed, ...exports];
  const off = new Map();
  let dynstr = Buffer.alloc(0);
  for (const s of strs) {
    if (off.has(s)) continue;
    off.set(s, dynstr.length);
    dynstr = Buffer.concat([dynstr, Buffer.from(s + '\0')]);
  }
  const dyn = Buffer.alloc(16 * (needed.length + 2));
  let o = 0;
  for (const n of needed) {
    dyn.writeBigUInt64LE(1n, o);
    dyn.writeBigUInt64LE(BigInt(off.get(n)), o + 8);
    o += 16;
  }
  dyn.writeBigUInt64LE(14n, o);
  dyn.writeBigUInt64LE(BigInt(off.get(soname)), o + 8);
  const sym = Buffer.alloc(24 * (exports.length + 1));
  exports.forEach((s, i) => {
    const at = 24 * (i + 1);
    sym.writeUInt32LE(off.get(s), at);
    sym[at + 4] = (1 << 4) | 2; // GLOBAL FUNC
    sym.writeUInt16LE(5, at + 6); // defined in some section
  });
  let note = Buffer.alloc(0);
  if (ndk) {
    const desc = Buffer.alloc(132);
    desc.writeUInt32LE(29, 0);
    desc.write(ndk, 4, 'latin1');
    desc.write('12345678', 68, 'latin1');
    const head = Buffer.alloc(12);
    head.writeUInt32LE(8, 0);
    head.writeUInt32LE(132, 4);
    head.writeUInt32LE(1, 8);
    note = Buffer.concat([head, Buffer.from('Android\0'), desc]);
  }
  const blobs = [dynstr, dyn, note, sym];
  const types = [3, 6, 7, 11];
  let at = 64;
  const offsets = blobs.map((b) => {
    const start = at;
    at += b.length;
    return start;
  });
  const shoff = at;
  const header = Buffer.alloc(64);
  header.writeUInt32BE(0x7f454c46, 0);
  header[4] = 2;
  header[5] = 1;
  header[6] = 1;
  header.writeUInt16LE(3, 16); // ET_DYN
  header.writeUInt16LE(183, 18); // aarch64
  header.writeBigUInt64LE(BigInt(shoff), 0x28);
  header.writeUInt16LE(64, 0x3a);
  header.writeUInt16LE(blobs.length + 1, 0x3c);
  const sh = Buffer.alloc(64 * (blobs.length + 1));
  blobs.forEach((b, i) => {
    const s = 64 * (i + 1);
    sh.writeUInt32LE(types[i], s + 4);
    sh.writeBigUInt64LE(BigInt(offsets[i]), s + 0x18);
    sh.writeBigUInt64LE(BigInt(b.length), s + 0x20);
    sh.writeUInt32LE(types[i] === 6 || types[i] === 11 ? 1 : 0, s + 0x28);
    sh.writeBigUInt64LE(types[i] === 11 ? 24n : 0n, s + 0x38);
  });
  return Buffer.concat([header, ...blobs, sh]);
}

const MANIFEST = (body = '', attrs = '') =>
  `<?xml version="1.0" encoding="utf-8"?>\n<manifest xmlns:android="http://schemas.android.com/apk/res/android" xmlns:tools="http://schemas.android.com/tools" package="com.bakenative.example.norrow"${attrs}>\n  <uses-sdk android:minSdkVersion="28" />\n${body}\n</manifest>\n`;

function aar(extra = {}, { classes = ['com/bakenative/example/norrow/Norrow.class'], jarFiles = {} } = {}) {
  const jar = zip(
    Object.fromEntries([
      ...classes.map((c) => [c, Buffer.from([0xca, 0xfe, 0xba, 0xbe])]),
      ...Object.entries(jarFiles),
    ]),
  );
  return zip({
    'AndroidManifest.xml': MANIFEST(),
    'classes.jar': jar,
    'R.txt': '',
    'res/values/values.xml': '<resources><string name="norrow_title">Norrow</string></resources>',
    'assets/bakenative/com.bakenative.example.norrow/BakeNativePackage.json': '{}',
    ...extra,
  });
}

function pkg(thirdParty = []) {
  const name = 'Norrow';
  const id = 'com.bakenative.example.norrow';
  return {
    name,
    id,
    android: androidIdentity(undefined, { name, id }),
    thirdParty: thirdPartyDeclarations(thirdParty, name),
  };
}

const LOTTIE = { name: 'lottie', version: '^6.4.0', mode: 'shared', android: { packages: ['com.airbnb.lottie'] } };
const codes = (r) => r.errors.map((e) => e.code).sort();

// ---------------------------------------------------------------- ranges

test('version ranges: comparators, caret, tilde, x-ranges and ||', () => {
  assert.equal(formatRange(parseRange('^6.4.0')), '>=6.4.0 <7.0.0');
  assert.equal(formatRange(parseRange('^0.4.1')), '>=0.4.1 <0.5.0');
  assert.equal(formatRange(parseRange('~1.2.3')), '>=1.2.3 <1.3.0');
  assert.equal(formatRange(parseRange('1.2.x')), '>=1.2.0 <1.3.0');
  assert.equal(formatRange(parseRange('>= 1.0.0 < 2.0.0')), '>=1.0.0 <2.0.0');
  assert.equal(formatRange(parseRange('3.45.1')), '3.45.1');
  assert.ok(rangeAccepts('^6.4.0 || ^7.1.0', '7.2.0'));
  assert.ok(!rangeAccepts('^6.4.0 || ^7.1.0', '7.0.5'));
  assert.equal(formatRange(intersectRanges([parseRange('>=1.2.0 <2.0.0'), parseRange('^1.4.0')])), '>=1.4.0 <2.0.0');
  assert.deepEqual(intersectRanges([parseRange('>=1.2.0 <2.0.0'), parseRange('^2.1.0')]), []);
  assert.deepEqual(intersectRanges([parseRange('<2.0.0'), parseRange('>=2.0.0')]), []);
  assert.equal(formatRange(intersectRanges([parseRange('<=2.0.0'), parseRange('>=2.0.0')])), '2.0.0');
  assert.throws(() => parseRange('latest'), /cannot read "latest"/);
});

test('NDK versions from the .note.android.ident release string', () => {
  assert.equal(ndkVersion('r28b'), '28.1.0');
  assert.equal(ndkVersion('r27-beta1'), '27.0.0');
  assert.equal(ndkVersion('r26'), '26.0.0');
  assert.ok(rangeAccepts(ANDROID_RUNTIME.ndk, ndkVersion('r28c')));
  assert.ok(!rangeAccepts(ANDROID_RUNTIME.ndk, ndkVersion('r27c')));
});

test('the runtime NDK range is the NDK the runtime Hermes is built with', async () => {
  const { readFileSync } = await import('node:fs');
  const script = readFileSync(join(repo, 'tools/build-hermes/android.sh'), 'utf8');
  assert.match(script, new RegExp(`ndk/${ANDROID_RUNTIME.ndkPinned.replace(/\./g, '\\.')}`));
  assert.ok(rangeAccepts(ANDROID_RUNTIME.ndk, ANDROID_RUNTIME.ndkPinned.split('.').slice(0, 2).join('.') + '.0'));
});

// ---------------------------------------------------------------- declarations

test('declarations: shared by default; platforms from the identity blocks', () => {
  const [d] = thirdPartyDeclarations(
    [{ name: 'lottie', version: '^6.4.0', android: { packages: ['com.airbnb.lottie'] } }],
    'App',
  );
  assert.equal(d.mode, 'shared');
  assert.deepEqual(d.platforms, ['android']);
});

test('isolated: Java/Kotlin, .so and C can be isolated; Swift modules and ObjC classes cannot', () => {
  assert.doesNotThrow(() =>
    thirdPartyDeclarations(
      [
        { name: 'okio', version: '^3.9.0', mode: 'isolated', android: { packages: ['okio'] } },
        {
          name: 'sqlite',
          version: '3.45.1',
          mode: 'isolated',
          android: { so: ['libsqlite3.so'] },
          ios: { language: 'c', symbols: ['sqlite3_'] },
        },
      ],
      'App',
    ),
  );
  assert.throws(
    () =>
      thirdPartyDeclarations(
        [{ name: 'lottie', version: '^4.5.0', mode: 'isolated', ios: { language: 'swift', modules: ['Lottie'] } }],
        'App',
      ),
    /cannot be "isolated": Swift modules \(Lottie\) cannot be renamed/,
  );
  assert.throws(
    () =>
      thirdPartyDeclarations(
        [{ name: 'sdweb', version: '^5.0.0', mode: 'isolated', ios: { language: 'objc', classes: ['SD'] } }],
        'App',
      ),
    /ObjC classes \(SD\*\) cannot be renamed/,
  );
});

test('declarations that the checks cannot use are errors', () => {
  const bad = (entry, re) => assert.throws(() => thirdPartyDeclarations([entry], 'App'), re);
  bad(
    { name: 'x', version: '^1.0.0', mode: 'bundled', android: { so: ['libx.so'] } },
    /mode must be "shared" or "isolated"/,
  );
  bad({ name: 'x', version: 'newest', android: { so: ['libx.so'] } }, /cannot read "newest"/);
  bad({ name: 'x', version: '^1.0.0', android: {} }, /android needs packages/);
  bad({ name: 'x', version: '^1.0.0', platforms: ['ios'] }, /platform ios needs an "ios" block/);
  bad({ name: 'x', version: '^1.0.0', ios: { language: 'swift' } }, /ios.modules/);
  bad({ name: 'x', version: '^1.0.0', android: { so: ['x.so'] } }, /not a lib<name>.so/);
  assert.throws(() => thirdPartyDeclarations([LOTTIE, LOTTIE], 'App'), /lottie is declared twice for android/);
});

// ---------------------------------------------------------------- host integration

const ip = (name, thirdParty, android) => {
  const id = `com.bakenative.example.${name.toLowerCase()}`;
  return {
    name,
    id,
    source: name,
    thirdParty: thirdPartyDeclarations(thirdParty, name),
    android: androidIdentity(android, { name, id }),
  };
};

test('host integration: overlapping shared ranges give the one version range the host links', () => {
  const r = integrateThirdParty([
    ip('Alpha', [{ ...LOTTIE, version: '>=6.2.0 <7.0.0' }]),
    ip('Beta', [{ ...LOTTIE, version: '^6.4.0' }]),
  ]);
  assert.ok(r.ok, r.errors.join('\n'));
  assert.deepEqual(
    r.libraries.map((l) => [l.platform, l.name, l.range]),
    [['android', 'lottie', '>=6.4.0 <7.0.0']],
  );
  const pinned = integrateThirdParty([ip('Alpha', [LOTTIE])], { provide: { lottie: '7.0.0' } });
  assert.ok(!pinned.ok);
  assert.match(pinned.errors[0], /the host provides 7.0.0, outside >=6.4.0 <7.0.0 \(what Alpha accepts\)/);
});

test('host integration: shared ranges that do not overlap fail, with the isolated way out when there is one', () => {
  const r = integrateThirdParty([ip('Alpha', [{ ...LOTTIE, version: '^5.0.0' }]), ip('Beta', [LOTTIE])]);
  assert.ok(!r.ok);
  assert.match(r.errors[0], /android lottie: the shared version ranges do not overlap/);
  assert.match(r.errors[0], /Alpha: \^5.0.0/);
  assert.match(r.errors[0], /make all but one of them "mode": "isolated"/);
  // One package moves to isolated: the host links Beta's range, Alpha carries its own copy.
  const fixed = integrateThirdParty([
    ip('Alpha', [{ ...LOTTIE, version: '^5.0.0', mode: 'isolated' }]),
    ip('Beta', [LOTTIE]),
  ]);
  assert.ok(fixed.ok, fixed.errors.join('\n'));
  assert.equal(fixed.libraries[0].range, '>=6.4.0 <7.0.0');
});

test('host integration: a Swift library with no common range is an error with no isolated advice', () => {
  const lottie = (v) => ({
    name: 'lottie',
    version: v,
    ios: { language: 'swift', modules: ['Lottie'] },
    android: { packages: ['com.airbnb.lottie'] },
  });
  const r = integrateThirdParty([ip('Alpha', [lottie('^3.5.0')]), ip('Beta', [lottie('^4.4.0')])], {
    platforms: ['ios'],
  });
  assert.ok(!r.ok);
  assert.match(r.errors[0], /ios lottie: the shared version ranges do not overlap/);
  assert.match(r.errors[0], /Swift modules \(Lottie\) cannot be renamed.*so "isolated" is not possible here/);
  // The same pair on Android can be isolated.
  const android = integrateThirdParty([ip('Alpha', [lottie('^3.5.0')]), ip('Beta', [lottie('^4.4.0')])], {
    platforms: ['android'],
  });
  assert.match(
    android.errors[0],
    /make all but one of them "mode": "isolated".*split the entry and set "platforms": \["android"\]/,
  );
  // Split by platform: isolated on Android, shared on iOS (the iOS ranges still have to meet).
  const split = (v, iosV) => [
    { name: 'lottie', version: v, mode: 'isolated', android: { packages: ['com.airbnb.lottie'] } },
    { name: 'lottie', version: iosV, ios: { language: 'swift', modules: ['Lottie'] } },
  ];
  const ok = integrateThirdParty([ip('Alpha', split('^3.5.0', '^4.0.0')), ip('Beta', [{ ...lottie('^4.4.0') }])]);
  assert.ok(ok.ok, ok.errors.join('\n'));
  assert.deepEqual(
    ok.libraries.map((l) => [l.platform, l.range]),
    [
      ['android', '>=4.4.0 <5.0.0'],
      ['ios', '>=4.4.0 <5.0.0'],
    ],
  );
});

test('host integration: package identities that collide are errors', () => {
  const r = integrateThirdParty([
    ip('Alpha', [], { package: 'com.bakenative.example.shop', resourcePrefix: 'shop_' }),
    ip('Beta', [], { package: 'com.bakenative.example.shop.beta', resourcePrefix: 'shop_' }),
  ]);
  assert.ok(!r.ok);
  assert.ok(r.errors.some((e) => /Java packages overlap/.test(e)));
  assert.ok(r.errors.some((e) => /share the resource prefix "shop_"/.test(e)));
  const twoNames = integrateThirdParty([ip('Alpha', [LOTTIE]), ip('Beta', [{ ...LOTTIE, name: 'lottie-android' }])]);
  assert.ok(twoNames.errors.some((e) => /declared as library "lottie" and as "lottie-android"/.test(e)));
});

// ---------------------------------------------------------------- the AAR check

test("AAR: only the package's own code passes", () => {
  const r = checkAar(aar(), pkg());
  assert.deepEqual(r.errors, []);
  assert.equal(r.contents.ownClasses, 1);
});

test('AAR: undeclared third-party classes are an error naming the package and the fix', () => {
  const r = checkAar(
    aar(
      {},
      {
        classes: [
          'com/bakenative/example/norrow/Norrow.class',
          'com/airbnb/lottie/LottieAnimationView.class',
          'com/airbnb/lottie/model/Font.class',
        ],
      },
    ),
    pkg(),
  );
  assert.deepEqual(codes(r), ['undeclared-classes']);
  assert.match(r.errors[0].message, /com\.airbnb\.lottie\.\* \(2 files/);
  assert.match(r.errors[0].fix, /"packages": \["com.airbnb.lottie"\]/);
  assert.match(r.errors[0].fix, /shared: drop its classes.*isolated: rename it/);
});

test('AAR: a declared shared library must not be inside; a declared isolated one must be renamed', () => {
  const classes = ['com/bakenative/example/norrow/Norrow.class', 'com/airbnb/lottie/L.class'];
  assert.deepEqual(codes(checkAar(aar({}, { classes }), pkg([LOTTIE]))), ['shared-bundled']);
  assert.deepEqual(codes(checkAar(aar({}, { classes }), pkg([{ ...LOTTIE, mode: 'isolated' }]))), [
    'isolated-not-renamed',
  ]);
  const relocated = [
    'com/bakenative/example/norrow/Norrow.class',
    'com/bakenative/example/norrow/isolated/com/airbnb/lottie/L.class',
  ];
  assert.deepEqual(codes(checkAar(aar({}, { classes: relocated }), pkg([{ ...LOTTIE, mode: 'isolated' }]))), []);
  // A jar packed into the AAR (libs/) is checked like classes.jar.
  const libs = checkAar(aar({ 'libs/lottie.jar': zip({ 'com/airbnb/lottie/L.class': 'x' }) }), pkg([LOTTIE]));
  assert.deepEqual(codes(libs), ['shared-bundled']);
  assert.ok(libs.warnings.some((w) => w.code === 'bundled-jar'));
});

test('AAR: runtime classes and runtime .so files belong to the runtime AAR', () => {
  const r = checkAar(
    aar(
      { 'jni/arm64-v8a/libbakenative.so': elf({ soname: 'libbakenative.so' }) },
      { classes: ['com/bakenative/example/norrow/N.class', 'com/bakenative/BakeNativeView.class'] },
    ),
    pkg(),
  );
  assert.deepEqual(codes(r), ['runtime-bundled', 'runtime-bundled']);
});

test('AAR: .so files: own prefix and SONAME, declared isolated renamed, undeclared needs', () => {
  const sqlite = { name: 'sqlite', version: '3.45.1', mode: 'isolated', android: { so: ['libsqlite3.so'] } };
  const ok = checkAar(
    aar({
      'jni/arm64-v8a/libnorrow.so': elf({
        soname: 'libnorrow.so',
        needed: ['libnorrow_sqlite3.so', 'liblog.so', 'libc++_shared.so'],
        exports: ['JNI_OnLoad'],
      }),
      'jni/arm64-v8a/libnorrow_sqlite3.so': elf({ soname: 'libnorrow_sqlite3.so', exports: ['sqlite3_open'] }),
      'jni/arm64-v8a/libc++_shared.so': elf({ soname: 'libc++_shared.so', ndk: 'r28b' }),
    }),
    pkg([sqlite]),
  );
  assert.deepEqual(ok.errors, []);
  assert.deepEqual(ok.warnings, [], 'a renamed copy another own .so links against may export its API');
  const bad = checkAar(
    aar({
      'jni/arm64-v8a/libnorrow.so': elf({
        soname: 'libnorrow2.so',
        needed: ['libsqlite3.so', 'libfoo.so'],
        exports: ['JNI_OnLoad', 'png_read'],
      }),
      'jni/arm64-v8a/libsqlite3.so': elf({ soname: 'libsqlite3.so' }),
    }),
    pkg([sqlite]),
  );
  assert.deepEqual(codes(bad), ['isolated-not-renamed', 'soname', 'undeclared-so']);
  assert.match(bad.errors.find((e) => e.code === 'isolated-not-renamed').fix, /rename it to libnorrow_sqlite3\.so/);
  assert.match(bad.errors.find((e) => e.code === 'undeclared-so').message, /needs libfoo\.so/);
  assert.ok(bad.warnings.some((w) => w.code === 'exports' && /png_read/.test(w.message)));
});

test("AAR: a feature's Intl library has its two exports and its own C++ runtime", () => {
  const exports = ['bake_app_install_intl', 'bake_app_intl_jsi'];
  const file = 'libnorrow_intl.so';
  const check = (so) => checkAar(aar({ [`jni/arm64-v8a/${file}`]: elf({ soname: file, ...so }) }), pkg());
  const ok = check({ exports, needed: ['libc.so', 'libdl.so', 'libm.so'] });
  assert.deepEqual([codes(ok), ok.warnings], [[], []]);
  // The runtime AAR has no libc++_shared.so. That another library of the package brings one changes nothing.
  assert.deepEqual(codes(check({ exports, needed: ['libc++_shared.so'] })), ['intl-library-cxx']);
  const other = check({ exports: exports.slice(0, 1) });
  assert.deepEqual(codes(other), ['intl-library-exports']);
  assert.match(other.errors[0].message, /bake_app_intl_jsi/);
  const leaks = check({ exports: [...exports, 'facebook_jsi'] });
  assert.match(leaks.warnings[0].message, /1 symbols besides JNI \(facebook_jsi\)/);
});

test("AAR: libc++_shared.so must come from the runtime's NDK series", () => {
  const withCxx = (ndk) => aar({ 'jni/arm64-v8a/libc++_shared.so': elf({ soname: 'libc++_shared.so', ndk }) });
  assert.deepEqual(codes(checkAar(withCxx('r28c'), pkg())), []);
  const old = checkAar(withCxx('r27c'), pkg());
  assert.deepEqual(codes(old), ['cxx-shared-ndk']);
  assert.match(old.errors[0].message, /NDK r27c \(27\.2\.0\); the shared runtime fixes NDK >=28\.0\.0 <29\.0\.0/);
  assert.deepEqual(codes(checkAar(withCxx(null), pkg())), ['cxx-shared-ndk']);
  assert.deepEqual(codes(checkAar(withCxx('r27c'), pkg(), { ...ANDROID_RUNTIME, ndk: '>=27.0.0 <28.0.0' })), []);
});

test('AAR: resources carry the package prefix (files, values, styleable attrs)', () => {
  assert.deepEqual(
    valuesResources(
      '<resources><string name="a">x</string><style name="Norrow.Theme"><item name="android:x">1</item></style><declare-styleable name="norrow_View"><attr name="android:text"/><attr name="tint" format="color"/></declare-styleable><item type="id" name="norrow_id"/></resources>',
    ),
    [
      { type: 'string', name: 'a' },
      { type: 'style', name: 'Norrow.Theme' },
      { type: 'declare-styleable', name: 'norrow_View' },
      { type: 'attr', name: 'tint' },
      { type: 'id', name: 'norrow_id' },
    ],
  );
  const r = checkAar(
    aar({
      'res/values/values.xml':
        '<resources><string name="norrow_title">x</string><style name="Norrow.Theme"/><color name="primary">#f00</color></resources>',
      'res/drawable-hdpi/ic_logo.9.png': 'x',
      'res/layout/norrow_main.xml': '<x/>',
    }),
    pkg(),
  );
  assert.deepEqual(codes(r), ['resource-prefix']);
  assert.match(
    r.errors[0].message,
    /2 resources do not start with "norrow_" \(color\/primary, drawable\/ic_logo\)|2 resources do not start with "norrow_" \(drawable\/ic_logo, color\/primary\)/,
  );
});

test('AAR: manifest entries that break the host merge', () => {
  const r = checkAar(
    aar({
      'AndroidManifest.xml': MANIFEST(
        `  <uses-sdk android:minSdkVersion="31" />
  <permission android:name="com.acme.READ" />
  <application android:theme="@style/X" android:allowBackup="false" tools:replace="android:allowBackup">
    <activity android:name=".Main" />
    <activity android:name="com.acme.Other" />
    <provider android:name=".Files" android:authorities="\${applicationId}.files" />
    <provider android:name=".Mine" android:authorities="\${applicationId}.com.bakenative.example.norrow.files" />
    <meta-data android:name="com.google.android.geo.API_KEY" android:value="x" />
  </application>`,
      ),
    }),
    pkg(),
  );
  assert.deepEqual(codes(r), [
    'manifest-application',
    'manifest-component',
    'manifest-override',
    'manifest-permission',
    'provider-authority',
  ]);
  assert.ok(r.warnings.some((w) => w.code === 'manifest-meta-data'));
  assert.deepEqual(r.contents.authorities, [
    '${applicationId}.files',
    '${applicationId}.com.bakenative.example.norrow.files',
  ]);
});

test('AAR: the lowest Android version is reported, and compared only with an app that is known', () => {
  const needs = (api: number) =>
    checkAar(aar({ 'AndroidManifest.xml': MANIFEST(`<uses-sdk android:minSdkVersion="${api}" />`) }), pkg());
  // MANIFEST has a <uses-sdk> of its own; the highest one counts.
  assert.deepEqual(codes(needs(31)), []);
  assert.equal(needs(31).contents.minSdk, 31);
  const alpha = {
    ...ip('Alpha', []),
    aar: { so: [], authorities: [], namespace: null, kotlinModules: [], minSdk: 29 },
  };
  const unknown = integrateThirdParty([alpha]);
  assert.deepEqual([unknown.ok, unknown.notes], [true, ['Alpha needs a host app with minSdk 29 or higher']]);
  assert.equal(integrateThirdParty([alpha], { minSdk: 29 }).ok, true);
  assert.equal(integrateThirdParty([alpha], { minSdk: 28, platforms: ['ios'] }).ok, true);
  const refused = integrateThirdParty([alpha], { minSdk: 28 });
  assert.deepEqual(refused.errors, [
    "Alpha needs Android API 29, but the host app's minSdk is 28: Android's manifest merger refuses it. Raise the host's minSdk or build Alpha with minSdk 28",
  ]);
});

test('AAR: Kotlin module names, stray assets and global ProGuard options', () => {
  const r = checkAar(
    aar(
      {
        'assets/fonts/a.ttf': 'x',
        'proguard.txt': '-keep class com.bakenative.example.norrow.** { *; }\n-dontobfuscate\n',
      },
      { jarFiles: { 'META-INF/app_release.kotlin_module': 'x' } },
    ),
    pkg(),
  );
  assert.deepEqual(codes(r), ['asset-path', 'kotlin-module', 'proguard-global']);
  assert.deepEqual(codes(checkAar(aar({}, { jarFiles: { 'META-INF/norrow_release.kotlin_module': 'x' } }), pkg())), []);
});

test('readElf reads SONAME, NEEDED, exports and the NDK note', () => {
  const e = readElf(elf({ soname: 'liba.so', needed: ['liblog.so'], exports: ['f'], ndk: 'r28b' }));
  assert.equal(e.soname, 'liba.so');
  assert.deepEqual(e.needed, ['liblog.so']);
  assert.deepEqual(e.exports, ['f']);
  assert.equal(e.android.ndk, 'r28b');
  assert.equal(e.android.api, 29);
});

// ---------------------------------------------------------------- CLI

test('bake package check / host-check on written AARs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bake-tp-'));
  try {
    const embed = (name, id, thirdParty, extra = {}, classes) =>
      zip({
        'AndroidManifest.xml': MANIFEST().replace('com.bakenative.example.norrow', id),
        'classes.jar': zip(Object.fromEntries((classes ?? [`${id.replace(/\./g, '/')}/A.class`]).map((c) => [c, 'x']))),
        [`assets/bakenative/${id}/BakeNativePackage.json`]: JSON.stringify({ name, id, thirdParty }),
        ...extra,
      });
    writeFileSync(join(dir, 'a.aar'), embed('Alpha', 'com.bakenative.example.alpha', [LOTTIE]));
    writeFileSync(join(dir, 'b.aar'), embed('Beta', 'com.bakenative.example.beta', [{ ...LOTTIE, version: '^5.0.0' }]));
    writeFileSync(
      join(dir, 'sneaky.aar'),
      embed('Sneaky', 'com.bakenative.example.sneaky', [], {}, [
        'com/bakenative/example/sneaky/S.class',
        'okio/Buffer.class',
      ]),
    );
    const run = (...args) => spawnSync('node', [bake, 'package', ...args], { encoding: 'utf8' });
    const ok = run('check', join(dir, 'a.aar'));
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    const sneaky = run('check', join(dir, 'sneaky.aar'), '--json');
    assert.equal(sneaky.status, 1);
    assert.deepEqual(codes(JSON.parse(sneaky.stdout)), ['undeclared-classes']);
    const host = run('host-check', join(dir, 'a.aar'), join(dir, 'b.aar'));
    assert.equal(host.status, 1);
    assert.match(host.stdout, /android lottie: the shared version ranges do not overlap/);
    const json = JSON.parse(run('host-check', join(dir, 'a.aar'), '--json', '--provide', 'lottie=6.5.0').stdout);
    assert.equal(json.ok, true);
    assert.equal(json.libraries[0].range, '>=6.4.0 <7.0.0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- AARs built by AGP (Android SDK + NDK)

test(
  'AGP-built AARs (BAKE_ANDROID_E2E=1): sneaky fails, shared and isolated pass, ranges conflict',
  { skip: process.env.BAKE_ANDROID_E2E !== '1' && 'set BAKE_ANDROID_E2E=1 (needs the Android SDK, NDK and Gradle)' },
  async () => {
    const { buildFixtures } = await import(pathToFileURL(join(repo, 'tests/package-third-party/run.ts')).href);
    const aars = buildFixtures();
    const check = (m) => {
      const r = spawnSync('node', [bake, 'package', 'check', aars[m], '--json'], { encoding: 'utf8' });
      return { status: r.status, report: JSON.parse(r.stdout) };
    };
    const alpha = check('alpha');
    assert.equal(alpha.status, 0, JSON.stringify(alpha.report.errors));
    const beta = check('beta');
    assert.equal(beta.status, 0, JSON.stringify(beta.report.errors));
    assert.deepEqual(beta.report.contents.so.map((s) => s.name).sort(), ['libbeta.so', 'libbeta_vendorc.so']);
    const delta = check('delta');
    assert.equal(delta.status, 1);
    assert.deepEqual(codes(delta.report), ['isolated-not-renamed', 'isolated-not-renamed']);
    const sneaky = check('sneaky');
    assert.equal(sneaky.status, 1);
    assert.deepEqual(codes(sneaky.report), [
      'cxx-shared-ndk',
      'manifest-application',
      'provider-authority',
      'resource-prefix',
      'undeclared-classes',
      'undeclared-so',
    ]);
    assert.match(
      sneaky.report.errors.find((e) => e.code === 'undeclared-so').message,
      /libvendorc\.so is not Sneaky's/,
    );
    // The real NDK libc++_shared.so passes against a runtime of its own series.
    const { readFileSync } = await import('node:fs');
    const real = checkAar(
      readFileSync(aars.sneaky),
      {
        ...pkg(),
        name: 'Sneaky',
        id: 'com.bakenative.example.sneaky',
        android: androidIdentity(undefined, { name: 'Sneaky', id: 'com.bakenative.example.sneaky' }),
      },
      {
        ...ANDROID_RUNTIME,
        ndk: `>=${sneaky.report.contents.so.find((s) => s.name === 'libc++_shared.so').ndk.match(/\d+/)[0]}.0.0`,
      },
    );
    assert.ok(!codes(real).includes('cxx-shared-ndk'));

    const host = (...args) =>
      spawnSync('node', [bake, 'package', 'host-check', ...args, '--json'], { encoding: 'utf8' });
    const together = JSON.parse(host(aars.alpha, aars.beta).stdout);
    assert.equal(together.ok, true, together.errors.join('\n'));
    assert.equal(together.libraries.find((l) => l.name === 'vendor').range, '>=1.2.0 <2.0.0');
    const conflict = host(aars.alpha, aars.gamma);
    assert.equal(conflict.status, 1);
    assert.match(
      JSON.parse(conflict.stdout).errors[0],
      /android vendor: the shared version ranges do not overlap[\s\S]*Alpha: >=1\.2\.0 <2\.0\.0[\s\S]*Gamma: \^2\.1\.0/,
    );
    const withSneaky = JSON.parse(host(aars.alpha, aars.sneaky).stdout);
    assert.equal(withSneaky.ok, false);
  },
);
