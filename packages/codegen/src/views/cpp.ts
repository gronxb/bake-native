import {
  abiArg,
  cppType,
  rsCase,
  typeText,
  upperFirst,
  viewBanner,
  viewSnake,
  type ViewEnumType,
  type ViewSpec,
  type ViewValueType,
} from './types.ts';

const cppArg = (t: ViewValueType, i: number): string => {
  if (t.kind === 'string')
    return `args[${i + 1}].isString() ? std::optional<std::string>(args[${i + 1}].getString(rt).utf8(rt)) : std::nullopt`;
  if (t.kind === 'number')
    return `args[${i + 1}].isNumber() ? std::optional<double>(args[${i + 1}].getNumber()) : std::nullopt`;
  if (t.kind === 'boolean')
    return `args[${i + 1}].isBool() ? std::optional<bool>(args[${i + 1}].getBool()) : std::nullopt`;
  return `args[${i + 1}].isNumber() ? ${t.name}FromIndex(args[${i + 1}].getNumber()) : std::nullopt`;
};

export function cppView(v: ViewSpec, source: string): string {
  const ns = viewSnake(v.name);
  const L = [viewBanner('//', v, source)];
  L.push(`// native.$views.${v.name}.<command>(node, ...args) -> Promise: one JSI host function per command.`);
  L.push(`// Each converts its JSI arguments to C++ types here (no JSON, no lookup by name) and calls the`);
  L.push(`// platform's generated entry point: Swift (C++ interop: ${v.name}ViewSpec.call<Command>), Kotlin`);
  L.push(`// (kolibri: ${v.name}ViewSpec.call<Command>) or Rust (extern "C" bake_view_${ns}_<command>).`);
  L.push(`// The platform side hops to main once, resolves the node to its view (queued until attach;`);
  L.push(`// E_DETACHED after removal) and settles the promise on the JS thread through bake::views::Promise.`);
  L.push(`#pragma once`);
  L.push(`#include <jsi/jsi.h>`);
  L.push(`#include <cstdint>`);
  L.push(`#include <memory>`);
  L.push(`#include <optional>`);
  L.push(`#include <string>`);
  L.push(`#include "BakeNativeViews.h"  // bake::views::Promise, bake::views::define (runtime support)`);
  L.push('');
  L.push(`namespace bake::views::${ns} {`);
  L.push('');
  for (const t of v.types.filter((t): t is ViewEnumType => t.kind === 'enum')) {
    L.push(`enum class ${t.name} : int32_t { ${t.cases.map((c, i) => `${rsCase(c)} = ${i}`).join(', ')} };`);
    L.push(`inline std::optional<${t.name}> ${t.name}FromIndex(double i) {`);
    L.push(
      `  return i >= 0 && i < ${t.cases.length} && i == static_cast<int32_t>(i) ? std::optional<${t.name}>(static_cast<${t.name}>(static_cast<int32_t>(i))) : std::nullopt;`,
    );
    L.push(`}`);
  }
  L.push('');
  L.push(`/// The platform's command entry points (generated per platform; main-thread hop inside).`);
  L.push(`struct Commands {`);
  L.push(`  virtual ~Commands() = default;`);
  for (const c of v.commands) {
    L.push(
      `  virtual void ${c.name}(int64_t node${c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('')}, Promise promise) = 0;`,
    );
  }
  L.push(`};`);
  L.push('');
  L.push(
    `/// Installs native.$views.${v.name}.{${v.commands.map((c) => c.name).join(', ')}} on \`rt\` (the JS thread, before the bundle runs).`,
  );
  L.push(`inline void install(facebook::jsi::Runtime &rt, std::shared_ptr<Commands> impl) {`);
  L.push(`  using namespace facebook;`);
  for (const c of v.commands) {
    const n = c.parameters.length;
    L.push(
      `  define(rt, "${v.name}", "${c.name}", ${n + 1}, [impl](jsi::Runtime &rt, const jsi::Value *args, size_t count, Promise promise) {`,
    );
    L.push(
      `    if (count < ${n + 1} || !args[0].isNumber()) return promise.reject("E_INVALID", "${v.name}.${c.name}: expected (node${c.parameters.map((p) => `, ${p.name}: ${typeText(p.type)}`).join('')})");`,
    );
    c.parameters.forEach((p, i) => {
      L.push(`    auto ${p.name} = ${cppArg(p.type, i)};`);
      L.push(
        `    if (!${p.name}) return promise.reject("E_INVALID", "${v.name}.${c.name}: ${p.name} must be ${typeText(p.type).replace(/'/g, "\\'")}");`,
      );
    });
    L.push(
      `    impl->${c.name}(static_cast<int64_t>(args[0].getNumber())${c.parameters.map((p) => `, *${p.name}`).join('')}, std::move(promise));`,
    );
    L.push(`  });`);
  }
  L.push(`}`);
  L.push('');
  L.push(`#if defined(BAKE_VIEWS_RUST_HOST)`);
  L.push(`// Rust hosts (Windows): the commands go to the \`extern "C"\` entry points of ${ns}_view_spec.rs, which`);
  L.push(`// post them to the host's main thread. Define BAKE_VIEWS_RUST_HOST in exactly one translation unit`);
  L.push(`// (it defines bake_view_${ns}_install).`);
  L.push(`extern "C" {`);
  for (const c of v.commands)
    L.push(
      `void bake_view_${ns}_${viewSnake(c.name)}(const void *host, int64_t node${c.parameters.map((p) => `, ${abiArg(p).cpp}`).join('')}, bake_js_promise *promise);`,
    );
  L.push(`}`);
  L.push('');
  L.push(`struct RustCommands final : Commands {`);
  L.push(`  RustCommands(const void *host, void (*release)(const void *)) : host(host), release(release) {}`);
  L.push(`  ~RustCommands() override { if (release) release(host); }`);
  for (const c of v.commands) {
    L.push(
      `  void ${c.name}(int64_t node${c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('')}, Promise promise) override {`,
    );
    L.push(
      `    bake_view_${ns}_${viewSnake(c.name)}(host, node${c.parameters.map((p) => `, ${abiArg(p).call}`).join('')}, promise.release());`,
    );
    L.push(`  }`);
  }
  L.push(`  const void *host;`);
  L.push(`  void (*release)(const void *);`);
  L.push(`};`);
  L.push('');
  L.push(`}  // namespace bake::views::${ns}`);
  L.push('');
  L.push(
    `/// Installs the commands on \`engine\`'s runtime (JS thread); \`release(host)\` runs when the runtime drops them.`,
  );
  L.push(`extern "C" bool bake_view_${ns}_install(void *engine, const void *host, void (*release)(const void *)) {`);
  L.push(`  auto impl = std::make_shared<bake::views::${ns}::RustCommands>(host, release);`);
  L.push(`  auto rt = static_cast<facebook::jsi::Runtime *>(bake_engine_jsi(static_cast<bake_engine *>(engine)));`);
  L.push(`  if (!rt) return false;`);
  L.push(`  try {`);
  L.push(`    bake::views::${ns}::install(*rt, impl);`);
  L.push(`    return true;`);
  L.push(`  } catch (...) {`);
  L.push(`    return false;`);
  L.push(`  }`);
  L.push(`}`);
  L.push(`#else`);
  L.push(`}  // namespace bake::views::${ns}`);
  L.push(`#endif`);
  return L.join('\n') + '\n';
}

// --- Android: the kolibri bridge from the JSI host functions to the Kotlin entry points

const jniType = (t: ViewValueType): string =>
  t.kind === 'string' ? 'jstring' : t.kind === 'number' ? 'jdouble' : t.kind === 'boolean' ? 'jboolean' : 'jint';

const jniArg = (t: ViewValueType, x: string): string =>
  t.kind === 'string'
    ? `str_${x}.get()`
    : t.kind === 'number'
      ? x
      : t.kind === 'boolean'
        ? `${x} ? JNI_TRUE : JNI_FALSE`
        : `static_cast<jint>(${x})`;

export function cppAndroidView(v: ViewSpec, source: string): string {
  const ns = viewSnake(v.name);
  const L = [viewBanner('//', v, source)];
  L.push(`// Android: ${v.name}ViewJSI.h's Commands, implemented by calling the Kotlin entry points`);
  L.push(`// ${v.name}ViewSpec.call<Command>(node, ..., promise) through kolibri (no fbjni, no Java_ functions,`);
  L.push(`// no lookup by name per call: the class and method ids are resolved once). The JS thread makes the`);
  L.push(`// call; Kotlin hops to main once. The app's generated view library (bake native link) installs it`);
  L.push(`// with the engine hook and warms the classes in JNI_OnLoad (a native thread cannot find app classes).`);
  L.push(`#pragma once`);
  L.push(`#include "${v.name}ViewJSI.h"`);
  L.push(
    `#include "BakeNativeViewsAndroid.h"  // kolibri, Bindings, PromisePeer (native/android/bakenative/src/main/cpp)`,
  );
  L.push('');
  L.push(`namespace bake::views::${ns}::android {`);
  L.push('');
  L.push(`using bake::views::android::JBakeNativePromise;`);
  L.push(`using bake::views::android::PromisePeer;`);
  L.push(`namespace kb = expo::kolibri;`);
  L.push('');
  L.push(
    `/// \`com.bakenative.views.generated.${v.name}ViewSpec\` (@CalledFromNative: R8 keeps it and these methods).`,
  );
  L.push(`struct JSpec : kb::JavaClass<JSpec> {`);
  L.push(`  static constexpr std::string_view descriptor = "com/bakenative/views/generated/${v.name}ViewSpec";`);
  for (const c of v.commands) {
    L.push(
      `  static constexpr Method<"call${upperFirst(c.name)}", void(jlong${c.parameters.map((p) => `, ${jniType(p.type)}`).join('')}, kb::UnownedRef<JBakeNativePromise>)> call${upperFirst(c.name)}{};`,
    );
  }
  L.push(`};`);
  L.push('');
  L.push(`class Bridge final : public Commands {`);
  L.push(` public:`);
  L.push(`  Bridge(bake_engine *engine, size_t index) : engine_(engine), index_(index) {}`);
  for (const c of v.commands) {
    const params = c.parameters.map((p) => `, ${cppType(p.type)} ${p.name}`).join('');
    const caps = c.parameters.map((p) => `, ${p.name} = std::move(${p.name})`).join('');
    L.push(`  void ${c.name}(int64_t node${params}, Promise promise) override {`);
    L.push(
      `    bake::views::android::Bindings::shared().call(engine_, index_, promise, [node, promise${caps}](JNIEnv *env, jobject view) {`,
    );
    for (const p of c.parameters.filter((p) => p.type.kind === 'string'))
      L.push(`      auto str_${p.name} = kb::Ref<jstring>::adopt(env, env->NewStringUTF(${p.name}.c_str()));`);
    L.push(`      auto peer = PromisePeer::make(env, promise);`);
    L.push(
      `      JSpec::call${upperFirst(c.name)}(env, view, static_cast<jlong>(node)${c.parameters.map((p) => `, ${jniArg(p.type, p.name)}`).join('')}, kb::UnownedRef<JBakeNativePromise>(peer.get()));`,
    );
    L.push(`    });`);
    L.push(`  }`);
  }
  L.push(``);
  L.push(` private:`);
  L.push(`  bake_engine *engine_;`);
  L.push(`  size_t index_;`);
  L.push(`};`);
  L.push('');
  L.push(`/// JNI_OnLoad (a Java thread): resolves the class and the entry points once.`);
  L.push(`inline void warm(JNIEnv *env) {`);
  L.push(`  JSpec::javaClass(env);`);
  for (const c of v.commands) L.push(`  JSpec::call${upperFirst(c.name)}.id(env);`);
  L.push(`}`);
  L.push('');
  L.push(`/// The engine hook (JS thread, before the bundle runs): native.$views.${v.name}.* for \`engine\`, whose`);
  L.push(`/// root serves the view at \`index\` of the app's views.`);
  L.push(`inline void install(facebook::jsi::Runtime &rt, bake_engine *engine, size_t index) {`);
  L.push(`  ${ns}::install(rt, std::make_shared<Bridge>(engine, index));`);
  L.push(`}`);
  L.push('');
  L.push(`}  // namespace bake::views::${ns}::android`);
  return L.join('\n') + '\n';
}
