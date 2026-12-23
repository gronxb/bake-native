# #505 experiment, steps 2 and 3: loading time and size

Question: how long does the first `new Intl.PluralRules('ko').select(1)` take when the language data comes from a file, compared with data compiled into the library? Not run yet.

- `gen.ts` writes the C++ (no compiler). `c1`, `c10`: BakeNative's own generator, data compiled in. `file`: the same installer, data read with `mmap`.
- `build.ps1` compiles and links (slot only, no cargo). It also prints the size of one library with all APIs and of one library per API.
- `run.ps1` runs on the phone, only while the coordinator has handed it over. 30 pairs per case, new process each time, order alternates.
- The timed part contains `dlopen`, the installer, loading the data and the first call. The files are in the page cache for both sides. This is not a cold start from storage.
