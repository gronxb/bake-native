---
'@bake-native/toolchain-win32-x64': patch
'create-bake-app': patch
---

A packaged Windows app no longer opens an empty console window beside it. The desktop host (`bakenative-app`, which `bake package` copies as your app's exe) is now built as a Windows GUI app. It still writes console logs and uncaught errors to stderr:

- `cmd /c "MyApp.exe 2> crash.txt"`, Git Bash redirection and pipes capture them as before, so `bake symbolicate --target windows` keeps working.
- Started from a terminal without redirection, the app prints them in that terminal.
- Windows PowerShell does not wait for a windowed app, so `& .\MyApp.exe 2> crash.txt` captures nothing there. Run it through `cmd /c` as above.

The release toolchain build now refuses a console-subsystem `bakenative-app`. Apps made from the Windows template print to the terminal they are started from in the same way.
