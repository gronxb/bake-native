// Test the generated installer against a desktop Hermes runtime with the same JSI ABI.
#include <hermes/hermes.h>
#include <fstream>
#include <iostream>
#include "../../../native/jsi/bake_intl.h"

#include "install.cpp"

int main(int argc, char **argv) {
  if (argc != 2) return 2;
  auto runtime = facebook::hermes::makeHermesRuntime();
  auto &rt = *runtime;
  try {
    // A preloaded registry would hide missing pack registration. Check it in isolation.
    if (std::string(argv[1]) == "empty") {
      formatjs::installPluralRules(rt);
    } else {
      bake::intl::bind(rt, [](jsi::Runtime &, const std::string &) -> bake::intl::Install {
        return [](jsi::Runtime &rt, const std::string &version, jsi::Array &tags, jsi::Array &apis) {
          auto trace = rt.global().getProperty(rt, "traceInstall");
          if (trace.isObject()) trace.asObject(rt).asFunction(rt).call(rt, apis);
          bake_app_install_intl(rt, version, tags, apis);
        };
      });
    }
    std::ifstream input("probe.hbc", std::ios::binary);
    if (!input) return 2;
    std::string bytes{std::istreambuf_iterator<char>(input), {}};
    auto value = rt.evaluateJavaScript(std::make_shared<jsi::StringBuffer>(std::move(bytes)), "probe.hbc");
    std::cout << value.asString(rt).utf8(rt) << std::endl;
  } catch (const std::exception &e) {
    std::cerr << e.what() << std::endl;
    return 1;
  }
}
