# What one number costs in calls and objects, `main` against `97667d187` (25 December 2026)

`format()`, `ko-KR`, a warm process, after the first number. Counts, no times.

| Row | Java objects, API 28 | Bytes, API 28 | Java objects, API 37 (`apksim`) | Bytes, API 37 | JNI requests | Our calls that format in ICU |
|---|---|---|---|---|---|---|
| `unit` | 40 -> 33 | 1,966 -> 1,835 | 507 -> 22 | 15,990 -> 1,474 | 1 -> 1 | 1 -> 1 |
| `KRW` | 482 -> 27 | 15,187 -> 1,532 | 480 -> 20 | 15,007 -> 1,294 | 1 -> 1 | 1 -> 1 |
| `KRW name` | 509 -> 35 | 16,138 -> 2,064 | 505 -> 22 | 15,777 -> 1,507 | 1 -> 1 | 1 -> 1 |
| `sign always` | 390 -> 57 | 12,369 -> 2,375 | 457 -> 20 | 14,155 -> 1,212 | 1 -> 1 | 1 -> 1 |

First use of a formatter in a warm process, bytes, API 28: `unit` 15,956 -> 15,711, `KRW` 19,283 -> 9,730, `KRW name` 25,755 -> 15,219, `sign always` 13,434 -> 7,372. API 37: `unit` 23,920 -> 13,271, `KRW` 14,581 -> 4,834, `KRW name` 17,448 -> 7,045, `sign always` 13,680 -> 4,341. Objects of the first number were not counted.

- API 28, objects and bytes: medians of 24 processes on the device (`../../pr2/warm/lines.txt`, m and b); `sign always`, both sides, from `../ad/void-d-control-1518/d-counts.txt`, one process each: only the counts of that run were read, its times are void and stay closed. The other three rows of that file give the same objects as here, and bytes within 1 %, first use of a formatter within 1.1 %. API 37: `sim-old*.log`, `sim-new*.log`, one process each.
- **`apksim` is API 37, where another formatter of ICU runs than on API 28.** So its counts do not explain a time on API 28.
- JNI requests and ICU calls are read in the code, not counted: one request per `format()` on both sides, through a Rust file without a change. The new request is 8 bytes longer.
- All calls inside ICU were counted for `unit` only, in a trace on API 28 (`../../pr2/trace/d/table.txt`): 172.5 -> 165.5 per number, ICU objects 8.3 -> 8.3, system calls 693 -> 622, **calls of our own Kotlin 5 -> 16**.

**What the counts say about `unit` (+0.0026 ms for each number in a new process):** it makes fewer objects and bytes, asks the host as often and formats in ICU as often. So the loss is none of these. Our own Kotlin makes 16 calls where `main` makes 5, and Android has not compiled them yet; compiled, the difference is -0.0007 ms. `sign always` still makes the most objects of the four (57), because it is put together from pieces, but 333 fewer than on `main`.
