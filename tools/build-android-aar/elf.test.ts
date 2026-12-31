import assert from 'node:assert/strict';
import { test } from 'vitest';
import { definedSymbols, identity, identityProblems, neededLibraries, problems } from './elf.ts';

const DYN_SYMS = `
Symbol table '.dynsym' contains 6 entries:
   Num:    Value          Size Type    Bind   Vis       Ndx Name
     0: 0000000000000000     0 NOTYPE  LOCAL  DEFAULT   UND
     1: 0000000000000000     0 FUNC    GLOBAL DEFAULT   UND __android_log_print@LIBLOG
     2: 0000000000000000     0 FUNC    GLOBAL DEFAULT   UND memcpy@LIBC
     3: 00000000004a1230   412 FUNC    GLOBAL DEFAULT    12 JNI_OnLoad
`;
const DYNAMIC = `
Dynamic section at offset 0x2f0000 contains 30 entries:
  Tag                Type         Name/Value
  0x0000000000000001 (NEEDED)     Shared library: [liblog.so]
  0x0000000000000001 (NEEDED)     Shared library: [libm.so]
  0x0000000000000001 (NEEDED)     Shared library: [libc.so]
  0x000000000000000e (SONAME)     Library soname: [libbakenative.so]
`;

test('defined symbols and needed libraries are read from llvm-readelf output', () => {
  assert.deepEqual(definedSymbols(DYN_SYMS), ['JNI_OnLoad']);
  assert.deepEqual(neededLibraries(DYNAMIC), ['liblog.so', 'libm.so', 'libc.so']);
  assert.deepEqual(problems({ dynSyms: DYN_SYMS, dynamic: DYNAMIC }), []);
});

const HEADER = `
ELF Header:
  Class:                             ELF32
  Machine:                           ARM
Displaying notes found in: .note.android.ident
  Owner                Data size \tDescription
  Android              0x00000084\tNT_ANDROID_TYPE_IDENT (NT_VERSION)
   description data: 1c 00 00 00 72 32 38 63 00
`;

test('the CPU and the API level must be those of the ABI', () => {
  assert.deepEqual(identity(HEADER), { class: 'ELF32', machine: 'ARM', api: 28 });
  assert.deepEqual(identityProblems(HEADER, 'armeabi-v7a'), []);
  assert.match(identityProblems(HEADER, 'arm64-v8a').join(), /is ELF32 ARM, but arm64-v8a needs ELF64 AArch64/);
  assert.match(identityProblems(HEADER.replace('data: 1c', 'data: 1d'), 'armeabi-v7a').join(), /API 29, not 28/);
  assert.match(identityProblems(HEADER.replace(/data: .*/, ''), 'armeabi-v7a').join(), /API undefined/);
});

test('an extra export, a missing JNI_OnLoad or a non-system library fails', () => {
  const leaky = `${DYN_SYMS}     4: 0000000000500000    80 FUNC    WEAK   DEFAULT    12 _ZN8facebook3jsi5ValueD2Ev\n     5: 0000000000500100    80 FUNC    GLOBAL DEFAULT    12 bake_root_open\n`;
  assert.match(
    problems({ dynSyms: leaky, dynamic: DYNAMIC }).join('\n'),
    /exports 2 symbol\(s\).*_ZN8facebook3jsi5ValueD2Ev, bake_root_open/,
  );
  const none = DYN_SYMS.replace(/.*JNI_OnLoad\n/, '');
  assert.match(problems({ dynSyms: none, dynamic: DYNAMIC }).join('\n'), /does not export JNI_OnLoad/);
  const shared = `${DYNAMIC}  0x0000000000000001 (NEEDED)     Shared library: [libc++_shared.so]\n`;
  assert.match(
    problems({ dynSyms: DYN_SYMS, dynamic: shared }).join('\n'),
    /non-system libraries: libc\+\+_shared\.so/,
  );
});
