// Opens libhost.so the way System.loadLibrary does: at run time, with RTLD_LOCAL.
#include <dlfcn.h>
#include <cstdio>
int main(int argc, char **argv) {
  if (argc != 4) return std::printf("usage: main <libhost.so> <second.so> <cases.hbc>\n"), 2;
  void *host = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!host) return std::printf("SETUP FAILED %s\n", dlerror()), 2;
  auto run = reinterpret_cast<int (*)(const char *, const char *)>(dlsym(host, "host_run"));
  if (!run) return std::printf("SETUP FAILED %s\n", dlerror()), 2;
  std::printf("%d-bit process\n", int(sizeof(void *) * 8));
  return run(argv[2], argv[3]);
}
