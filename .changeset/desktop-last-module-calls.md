---
'@bake-native/core': patch
---

Desktop: a native module call that is still running when the app ends now gets the time to finish. Until now, closing the last window on Windows, quitting, or signing out stopped the process at once, so a file or database write started just before was lost. The window closes at once as before, and the process ends as soon as the last call is done, after at most 5 seconds. A call that is not done by then is named in the log.
