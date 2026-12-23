# #505 experiment, part 1: a JSError across the library boundary

Not compiled and not run yet.

`exc-main` opens `libhost.so` (static Hermes, JSI and libc++, like `libbakenative.so`). It opens `libsecond.so`, which is built separately and links only the JSI names that `libhost.so` exports.

| Case | Passes when |
|---|---|
| `cpp-direct` | C++ in the host catches the library's error as `jsi::JSError` |
| `range-error` | JavaScript gets a `RangeError` with the library's message |
| `same-value` | JavaScript gets the very object the library threw |
| `catch-from-hermes` | the library catches a JavaScript error as `jsi::JSError` |
| `pass-through` | a JavaScript error passes through the library unchanged |
| `repeat-10000` | 10,000 throws all arrive |
| `guards-destroyed` | unwinding ran every destructor in the library |

A thrown `std::runtime_error` is recorded, not judged.

**Control:** `libcontrol.so` is the same code with its own copy of JSI. It should fail. If it passes too, the exports are not needed.

**Verdict:** part 1 passes when `libsecond.so` prints `RESULT PASS` on both ABIs.

Build in the slot with `build.ps1`, run on the phone with `run.ps1`.

**Missing input:** the static Hermes archive for `armeabi-v7a`. This PC has it for `arm64-v8a` only.
