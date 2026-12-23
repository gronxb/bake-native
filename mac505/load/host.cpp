// Stands in for libbakenative.so: static Hermes and JSI, BakeNative's own bake_intl.h, second library opened on first use.
// Prints: <first call, us> <second call, us> <peak memory, kB> <result>
#include <dlfcn.h>
#include <hermes/hermes.h>
#include <sys/resource.h>
#include <time.h>
#include <cstdio>
#include "bake_intl.h"
namespace jsi = facebook::jsi;
static const char *library;
static double now() { timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e6 + t.tv_nsec / 1e3; }
static void install(jsi::Runtime &rt, const std::string &version, jsi::Array &tags, jsi::Array &apis) {
  static void *lib = dlopen(library, RTLD_NOW | RTLD_LOCAL);
  if (!lib) throw jsi::JSError(rt, std::string("dlopen: ") + dlerror());
  static auto run = reinterpret_cast<bake::intl::Install>(dlsym(lib, "bake_app_install_intl"));
  if (!run) throw jsi::JSError(rt, "no bake_app_install_intl");
  run(rt, version, tags, apis);
}
extern "C" __attribute__((visibility("default"))) int host_run(const char *second, const char *prepare) {
  library = second;
  auto runtime = facebook::hermes::makeHermesRuntime();
  jsi::Runtime &rt = *runtime;
  try {
    bake::intl::bind(rt, install);
    rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::string(prepare) +
        "\nfunction call() { return new Intl.PluralRules('ko').select(1) + '/' + new Intl.PluralRules(last).select(2); }"), "prepare");
    auto call = rt.global().getPropertyAsFunction(rt, "call");
    double a = now();
    auto got = call.call(rt).asString(rt).utf8(rt);
    double b = now();
    call.call(rt);
    double c = now();
    rusage u; getrusage(RUSAGE_SELF, &u);
    std::printf("%.1f %.1f %ld %s\n", b - a, c - b, u.ru_maxrss, got.c_str());
    return 0;
  } catch (const std::exception &e) { return std::printf("FAILED %s\n", e.what()), 1; }
}
