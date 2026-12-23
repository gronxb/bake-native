# Plan of the four cases (#547), written before the first run

One app on API 28. Four cases after 20 closed screens and 20 seconds without work: nothing, a Hermes collection,
`mallopt(M_PURGE)`, and both. 5 runs of each case, each a new process, in 5 blocks with a changing order.

- **Measure:** `TOTAL` memory (PSS, the pages the app occupies) after the step, minus the same after one closed screen.
- **Gives memory back:** the median is at least 10 MB below the case "nothing", and no run overlaps with it.
  Less than 5 MB is no effect. Anything between is reported as unclear.
- **The runs count** only when the medians of the four cases lie within 5 MB of each other before the step.
- **Also written down:** the time of the collection and of the purge on the JavaScript thread, with their spread.
- **Limit of the 20 seconds:** the report prints the allocated memory just before the step. Memory that the app
  has not freed by then cannot be purged, so the purge would look weaker than after a longer rest.
