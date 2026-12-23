#include <dlfcn.h>
#include <cstdio>
int main(int argc, char **argv) {
  if (argc != 4) return std::printf("usage: main <libhost.so> <library> <script>\n"), 2;
  void *host = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
  if (!host) return std::printf("FAILED %s\n", dlerror()), 2;
  return reinterpret_cast<int (*)(const char *, const char *)>(dlsym(host, "host_run"))(argv[2], argv[3]);
}
