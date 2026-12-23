# Plan of the four cases (#547), written before the first run

One app, one run each on API 28, in this order: none, collect, purge, both. Each run is a new process.

- **Measure:** `TOTAL PSS` at `acted` minus `TOTAL PSS` at `again`, which is the memory after one closed screen.
- **Reading:** a case gives memory back when that number is at least 10 MB lower than in `none`. Two cases are
  the same when they are less than 5 MB apart. Between 5 and 10 MB a second run decides.
- **The run counts** only when the four numbers for `idle` minus `again` lie within 5 MB of each other: until
  then all four runs did the same.
- **Also written down:** milliseconds of the collection and of the purge, on the JavaScript thread.
