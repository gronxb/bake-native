// Stands in for libbakenative.so: Hermes, JSI and libc++ linked statically; only the names in
// exports.map are visible. Like the runtime, it opens the second library with RTLD_LOCAL.
#include <dlfcn.h>
#include <cstdio>
#include <fstream>
#include <hermes/hermes.h>
#include <jsi/jsi.h>
#include <sstream>
namespace jsi = facebook::jsi;
using Install = void (*)(jsi::Runtime &);
using Direct = void (*)(jsi::Runtime &);
using Live = int (*)();

extern "C" __attribute__((visibility("default"))) int host_run(const char *second, const char *bytecode) {
  void *lib = dlopen(second, RTLD_NOW | RTLD_LOCAL);
  if (!lib) return std::printf("SETUP FAILED dlopen: %s\n", dlerror()), 2;
  auto install = reinterpret_cast<Install>(dlsym(lib, "second_install"));
  auto direct = reinterpret_cast<Direct>(dlsym(lib, "second_throw_direct"));
  auto live = reinterpret_cast<Live>(dlsym(lib, "second_live_guards"));
  if (!install || !direct || !live) return std::printf("SETUP FAILED dlsym: %s\n", dlerror()), 2;
  int failed = 0;
  auto check = [&](const char *name, bool ok, const std::string &got) {
    std::printf("%s %s: %s\n", ok ? "PASS" : "FAIL", name, got.c_str());
    failed += !ok;
  };
  auto runtime = facebook::hermes::makeHermesRuntime();
  jsi::Runtime &rt = *runtime;

  // C++ in this library catches what the second library throws, with no Hermes frame in between.
  try {
    direct(rt);
    check("cpp-direct", false, "nothing thrown");
  } catch (const jsi::JSError &e) {
    check("cpp-direct", e.getMessage() == "direct" && e.value().isObject(), "jsi::JSError " + e.getMessage());
  } catch (const std::exception &e) {
    check("cpp-direct", false, std::string("only std::exception: ") + e.what());
  } catch (...) {
    check("cpp-direct", false, "only catch (...)");
  }

  try {
    install(rt);
    // The script calls report(name, ok, text) once for each case.
    int reports = 0;
    rt.global().setProperty(rt, "report", jsi::Function::createFromHostFunction(
        rt, jsi::PropNameID::forAscii(rt, "report"), 3,
        [&](jsi::Runtime &rt, const jsi::Value &, const jsi::Value *a, size_t) -> jsi::Value {
          ++reports;
          check(a[0].asString(rt).utf8(rt).c_str(), a[1].getBool(), a[2].asString(rt).utf8(rt));
          return jsi::Value::undefined();
        }));
    std::ifstream in(bytecode, std::ios::binary);
    std::stringstream bytes;
    bytes << in.rdbuf();
    rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(bytes.str()), "cases.js");
    check("all-cases-ran", reports == 6, std::to_string(reports) + " of 6");
  } catch (const std::exception &e) {
    check("script", false, e.what());
  } catch (...) {
    check("script", false, "unknown exception");
  }
  // Unwinding through the second library's frames must run its destructors.
  check("guards-destroyed", live() == 0, std::to_string(live()) + " left");
  std::printf("RESULT %s (%d failed)\n", failed ? "FAIL" : "PASS", failed);
  return failed != 0;
}
