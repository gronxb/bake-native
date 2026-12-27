import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'vitest';
import { maskSwift, readSwiftModules } from './swift-modules.ts';

const read = (text: string, specs = ['Greeter']) => readSwiftModules([{ file: 'Greeter.swift', text }], specs);
const greeter = (body = '', head = 'public final class GreeterModule: GreeterSpec') => `${head} {\n${body}\n}\n`;
const REGISTERED = [{ module: 'Greeter', className: 'GreeterModule' }];

test('a mask keeps every offset and hides comments and strings', () => {
  const text = 'a /* { /* ( */ */ b // {\nlet s = "{ \\(f("}")) }" + #"\\("# + """\n  " {\n""" }';
  const masked = maskSwift(text);
  assert.equal(masked.length, text.length);
  assert.equal(masked.replace(/\s+/g, ' '), 'a b let s = + + }');
});

test.each([
  ['no init', greeter()],
  ['an empty init', greeter('  public init() {}')],
  [
    'an init whose parameters have defaults',
    greeter('  init(a: [String: Int] = [:], b: @escaping (Int, Int) -> Bool = { _, _ in a == b }) {}'),
  ],
  [
    'an empty init beside one with arguments',
    greeter('  init(client: Client) {}\n  public convenience init() { self.init(client: .live) }'),
  ],
  [
    'the init of a type inside it',
    greeter('  struct Client { init(url: URL) {} }\n  let client = Client.init(url: home)'),
  ],
  [
    'an init in an extension',
    greeter('  init(client: Client) {}') +
      'extension GreeterModule { convenience init() { self.init(client: .live) } }',
  ],
  [
    'more protocols',
    greeter(
      '',
      '@MainActor\npublic final class GreeterModule: NSObject, BakeNativeKit.GreeterSpec, @unchecked Sendable',
    ),
  ],
  [
    'an iOS branch',
    `#if os(macOS)\n${greeter('init(a: Int) {}')}#elseif canImport(UIKit) && !os(macOS)\n${greeter()}#endif`,
  ],
  ['a commented one beside it', greeter() + '// final class Other: GreeterSpec {}\n'],
  ['its own name', greeter('  static let name = "Greeter"', 'final class GreeterModule: BakeNativeModule')],
  [
    'a definition',
    greeter(
      '  func definition() -> ModuleDefinition {\n    // Name("Old")\n    Name("Greeter")\n  }',
      'final class GreeterModule: NativeModule',
    ),
  ],
])('registers a class with %s', (_, text) => {
  assert.deepEqual(read(text), { registered: REGISTERED, unclear: [] });
});

test.each([
  ['arguments', greeter('  init(client: Client) {}'), /no `init` of it works without arguments/],
  ['one argument without a default', greeter('  init(a: Map<Int, Int> = .init(), b: Int) {}'), /without arguments/],
  ['a private init', greeter('  private init() {}'), /without arguments/],
  ['a failable init', greeter('  init?() {}'), /without arguments/],
  ['a throwing init', greeter('  init() throws {}'), /without arguments/],
  ['an async init', greeter('  init() async {}'), /without arguments/],
  ['an init for some systems', greeter('  @available(iOS 18, *)\n  init() {}'), /without arguments/],
  ['two inits with defaults', greeter('  init(a: Int = 1) {}\n  init(b: Int = 1) {}'), /more than one `init`/],
  [
    'an unknown superclass',
    greeter('', 'final class GreeterModule: Base, GreeterSpec'),
    /inherits its `init` from Base/,
  ],
  ['an init in an open #if', greeter('#if DEBUG\n  init(a: Int) {}\n#else\n  init() {}\n#endif'), /`#if`/],
  ['an open #if around it', `#if DEBUG\n${greeter()}#endif`, /`#if`/],
  ['a private class', greeter('', 'private final class GreeterModule: GreeterSpec'), /private to its file/],
  ['a class for some systems', '@available(iOS 18, *)\n' + greeter(), /@available/],
  ['a class inside a type', `enum Shop {\n${greeter()}}`, /inside another declaration/],
  ['a generic class', greeter('', 'final class GreeterModule<T>: GreeterSpec'), /generic/],
  [
    'the contract in an extension',
    'final class GreeterModule {}\nextension GreeterModule: GreeterSpec {}',
    /extension/,
  ],
  ['no class', 'let greeter: any GreeterSpec = makeGreeter()', /no class there implements GreeterSpec/],
  ['two classes', greeter() + greeter('', 'final class OtherModule: GreeterSpec'), /GreeterModule and OtherModule/],
  [
    'a computed name',
    greeter('  static let name = prefix', 'final class GreeterModule: BakeNativeModule'),
    /JavaScript name/,
  ],
])('does not register a class with %s', (_, text, reason) => {
  const { registered, unclear } = read(text);
  assert.deepEqual(registered, []);
  assert.match(unclear[0]!.reason, reason);
});

test('every iOS module of the registry is one that `<Class>()` creates', () => {
  const dir = join(import.meta.dirname, '../../../registry/modules');
  const refused: string[] = [];
  let count = 0;
  for (const name of readdirSync(dir)) {
    const files = readdirSync(join(dir, name)).filter((file) => /\.swift$/.test(file) && !/Tests\.swift$/.test(file));
    const spec = readdirSync(join(dir, name))
      .find((file) => file.endsWith('.native.ts'))
      ?.slice(0, -'.native.ts'.length);
    if (!files.length || !spec || JSON.parse(readFileSync(join(dir, name, 'module.json'), 'utf8')).kind === 'view')
      continue;
    const sources = files.map((file) => ({ file, text: readFileSync(join(dir, name, file), 'utf8') }));
    const { registered, unclear } = readSwiftModules(sources, [spec]);
    count++;
    if (registered.length !== 1 || unclear.length) refused.push(`${spec}: ${JSON.stringify([registered, unclear])}`);
  }
  assert.deepEqual(refused, []);
  assert.ok(count > 15, `${count} modules`);
});

test('an `#elseif` after an open `#if` stays open, and nothing after a true branch counts', () => {
  const open = read(`#if DEBUG\n#elseif os(iOS)\n${greeter()}#endif`);
  assert.match(open.unclear[0]!.reason, /`#if`/);
  const other = greeter('  init(a: Int) {}');
  assert.deepEqual(
    read(`#if os(iOS)\n${greeter()}#elseif DEBUG\n${other}#else\n${other}#endif`).registered,
    REGISTERED,
  );
  assert.deepEqual(read(`#if os(macOS)\n${other}#else\n${greeter()}#endif`).registered, REGISTERED);
});
